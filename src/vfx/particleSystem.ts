import * as THREE from "three/webgpu";
import type { Node } from "three/webgpu";
import {
  Fn,
  If,
  cameraPosition,
  clamp,
  color,
  cos,
  dot,
  exp,
  float,
  hash,
  instanceIndex,
  instancedArray,
  length,
  max,
  mix,
  pow,
  sin,
  smoothstep,
  sqrt,
  uniform,
  uv,
  vec3,
  vec4,
} from "three/tsl";
import type { TimelineState } from "../timeline";
import { evaluateTimeline } from "../timeline";
import { curlNoise3D, hash31 } from "./tslNoise";

export type ParticleMode = "webgpu-compute" | "webgl2-analytical";

export interface ParticleSystemHandle {
  object: THREE.Object3D;
  count: number;
  mode: ParticleMode;
  seek: (state: TimelineState) => void;
  update: (state: TimelineState, dt: number) => void;
  dispose: () => void;
}

const WEBGPU_PARTICLE_COUNT = 60_000;
const WEBGL2_PARTICLE_COUNT = 25_000;
const MAX_STEP_DT = 0.033;
const SCRUB_JUMP_THRESHOLD = 0.04;
const TWO_PI = Math.PI * 2;
const FLOOR_Y = 0.12;

interface AnalyticalParticleSample {
  position: Node<"vec3">;
  velocity: Node<"vec3">;
  energy: Node<"float">;
  seed: Node<"float">;
}

/**
 * Shared pure-TSL closed-form 4-phase analytical trajectory for a single particle
 * identified by `instanceIndex`. Used by both the WebGPU `seekParticles` compute
 * kernel and the WebGL2 analytical fallback vertex shader so timeline scrubbing
 * and backend fallback stay 100% coherent.
 */
function buildAnalyticalTrajectory(
  uTimeline: Node<"float">,
  uVacuumDip: Node<"float">,
  uCenter: Node<"vec3">,
): AnalyticalParticleSample {
  const idx = float(instanceIndex);

  // Deterministic uncorrelated per-particle seeds in [0, 1]
  const seed = hash(instanceIndex);
  const s1 = hash31(vec3(idx.mul(0.0137), seed.mul(73.1), float(1.7)));
  const s2 = hash31(vec3(idx.mul(0.0293), seed.mul(41.7), float(5.3)));
  const s3 = hash31(vec3(idx.mul(0.0517), seed.mul(97.3), float(9.1)));

  const baseAngle = s3.mul(TWO_PI);

  // Unit 3D burst direction for Phase 4 detonation (equatorial disc + spherical halo)
  const cosTheta = s2.mul(2.0).sub(1.0);
  const sinTheta = sqrt(max(float(1.0).sub(cosTheta.mul(cosTheta)), float(0.0001)));
  const eqFlatten = mix(float(0.38), float(1.0), smoothstep(float(0.18), float(0.82), seed));
  const burstDir = vec3(
    sinTheta.mul(cos(baseAngle)),
    cosTheta.mul(eqFlatten),
    sinTheta.mul(sin(baseAngle)),
  );

  // ---------------------------------------------------------------------------
  // Phase 1 (0.00 - 0.22): Subtle golden-violet stardust rising from outer rune ring
  // Keeps hero mage & unfolding astrolabe crystal-clear in the center
  // ---------------------------------------------------------------------------
  const p1T = smoothstep(float(0.0), float(0.22), uTimeline);
  const r1 = mix(float(5.2), float(14.5), pow(s1, float(0.7)));
  const angle1 = baseAngle.add(p1T.mul(mix(float(0.55), float(1.45), seed)));
  const y1 = mix(float(0.18), float(2.4), pow(s2, float(1.4))).add(
    p1T.mul(mix(float(0.5), float(2.2), seed)),
  );
  const pos1 = vec3(
    uCenter.x.add(cos(angle1).mul(r1)),
    y1,
    uCenter.z.add(sin(angle1).mul(r1)),
  );
  const vel1 = vec3(
    sin(angle1).negate().mul(1.6),
    mix(float(0.6), float(1.6), seed),
    cos(angle1).mul(1.6),
  );
  const e1 = mix(float(0.12), float(0.55), pow(seed, float(1.3))).mul(mix(float(0.5), float(1.0), p1T));

  // ---------------------------------------------------------------------------
  // Phase 2 (0.22 - 0.62): Sleek tilted helical accretion vortex strictly outside
  // the #000000 event horizon (r = 4.4..19.0 m) + thin tapered disk profile
  // ---------------------------------------------------------------------------
  const p2T = smoothstep(float(0.2), float(0.62), uTimeline);
  const r2Start = mix(float(5.4), float(19.5), pow(s1, float(1.15)));
  const r2End = mix(float(4.4), float(15.5), pow(s1, float(1.35)));
  const r2 = mix(r2Start, r2End, p2T);

  const swirlSpeed2 = mix(float(14.0), float(4.0), s1);
  const angle2 = baseAngle.add(p2T.mul(swirlSpeed2)).add(float(1.1));
  const localX2 = cos(angle2).mul(r2);
  const localZ2 = sin(angle2).mul(r2);

  // Tapered disk thickness: razor-thin near ISCO, gentle flare outward + subtle spiral ripple
  const diskThick2 = mix(float(0.18), float(1.65), pow(s1, float(1.25))).mul(
    s2.mul(2.0).sub(1.0),
  );
  const spiralWave = sin(angle2.mul(2.0).add(seed.mul(TWO_PI))).mul(0.35).mul(s1);
  const localY2 = diskThick2.add(spiralWave);

  // Match the accretion disk tilt (-14 deg around X, -8 deg around Z) so vortex hugs the plasma disk
  const tiltY2 = localY2.mul(0.9703).add(localZ2.mul(0.2419)).sub(localX2.mul(0.1392));
  const tiltZ2 = localZ2.mul(0.9703).sub(localY2.mul(0.2419));
  const y2Target = uCenter.y.add(tiltY2);
  const y2 = mix(y1, y2Target, smoothstep(float(0.18), float(0.46), uTimeline));

  const pos2 = vec3(uCenter.x.add(localX2), y2, uCenter.z.add(tiltZ2));
  const tangSpeed2 = mix(float(10.5), float(4.5), s1);
  const vel2 = vec3(
    sin(angle2).negate().mul(tangSpeed2).sub(cos(angle2).mul(1.6)),
    uCenter.y.sub(y2).mul(0.55),
    cos(angle2).mul(tangSpeed2).sub(sin(angle2).mul(1.6)),
  );
  const e2 = mix(float(0.22), float(0.88), pow(s1.oneMinus(), float(1.15))).mul(
    mix(float(0.65), float(1.0), p2T),
  );

  // ---------------------------------------------------------------------------
  // Phase 3 (0.62 - 0.76): Spherical gravitational implosion shell + Vacuum Dip
  // Strictly spherical (sinTheta/cosTheta) — zero cubic/cylindrical silhouette
  // ---------------------------------------------------------------------------
  const p3T = smoothstep(float(0.62), float(0.755), uTimeline);
  const pinchCurve = pow(p3T, float(1.35));
  const r3Min = mix(float(1.65), float(4.6), pow(s1, float(1.45)));
  const r3 = mix(r2, r3Min, pinchCurve);
  const angle3 = angle2.add(p3T.mul(mix(float(9.5), float(3.8), s1)));

  const sphereDir3 = vec3(
    sinTheta.mul(cos(angle3)),
    cosTheta,
    sinTheta.mul(sin(angle3)),
  );
  const pos3Sphere = uCenter.add(sphereDir3.mul(r3));
  const pos3 = mix(pos2, pos3Sphere, pinchCurve);

  const toCenter3 = uCenter.sub(pos3);
  const vel3 = vec3(
    sin(angle3).negate().mul(11.0).add(toCenter3.x.mul(3.2)),
    toCenter3.y.mul(3.2),
    cos(angle3).mul(11.0).add(toCenter3.z.mul(3.2)),
  );
  const e3Peak = mix(e2, float(0.95), smoothstep(float(0.62), float(0.732), uTimeline));
  const e3 = e3Peak.mul(float(1.0).sub(uVacuumDip.mul(0.82)));

  // ---------------------------------------------------------------------------
  // Phase 4 (0.76 - 1.00): Radial starfield nebula detonation (radius -> 35+ m)
  // quadratic drag deceleration, cooling from white-gold to deep violet embers
  // ---------------------------------------------------------------------------
  const p4Raw = clamp(uTimeline.sub(0.76).div(0.24), float(0.0), float(1.0));
  const oneMinusP4 = float(1.0).sub(p4Raw);
  const expandCurve = float(1.0).sub(pow(oneMinusP4, float(2.45)));
  const blastMaxR = mix(float(14.0), float(42.0), pow(s1, float(0.68)));

  const driftAngle = p4Raw.mul(mix(float(0.25), float(0.9), seed));
  const cosD = cos(driftAngle);
  const sinD = sin(driftAngle);
  const rotatedDir = vec3(
    burstDir.x.mul(cosD).sub(burstDir.z.mul(sinD)),
    burstDir.y,
    burstDir.x.mul(sinD).add(burstDir.z.mul(cosD)),
  );

  const pos4Raw = pos3.add(rotatedDir.mul(blastMaxR.mul(expandCurve)));
  const pos4 = vec3(pos4Raw.x, max(pos4Raw.y, float(FLOOR_Y)), pos4Raw.z);

  const blastSpeedNow = blastMaxR.mul(0.85).mul(pow(oneMinusP4, float(1.45)));
  const vel4 = rotatedDir.mul(blastSpeedNow);
  const e4 = mix(
    float(1.0),
    mix(float(0.08), float(0.32), seed),
    pow(p4Raw, float(0.72)),
  );

  // Smooth phase blending (all ascending smoothsteps)
  const w12 = smoothstep(float(0.2), float(0.25), uTimeline);
  const w23 = smoothstep(float(0.6), float(0.64), uTimeline);
  const w34 = smoothstep(float(0.758), float(0.764), uTimeline);

  const pos12 = mix(pos1, pos2, w12);
  const pos123 = mix(pos12, pos3, w23);
  const position = mix(pos123, pos4, w34);

  const vel12 = mix(vel1, vel2, w12);
  const vel123 = mix(vel12, vel3, w23);
  const velocity = mix(vel123, vel4, w34);

  const e12 = mix(e1, e2, w12);
  const e123 = mix(e12, e3, w23);
  const energy = clamp(mix(e123, e4, w34), float(0.0), float(1.0));

  return { position, velocity, energy, seed };
}

/**
 * Shared crisp star/spark SpriteNodeMaterial for both WebGPU Compute and WebGL2 Analytical paths.
 * Uses pre-multiplied radial glow in `colorNode` with `opacityNode = float(1.0)` to avoid alpha squaring.
 */
function createParticleSpriteMaterial(
  positionNode: Node<"vec3">,
  energyVertexNode: Node<"float">,
  seedVertexNode: Node<"float">,
  uTimeline: Node<"float">,
  uVacuumDip: Node<"float">,
  brightnessScale: number,
): THREE.SpriteNodeMaterial {
  const material = new THREE.SpriteNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });

  material.positionNode = positionNode;

  // Fine cosmic pinpoint scale [0.025, 0.14] m + camera near-plane fade to eliminate lens bokeh blobs
  const camDist = length(positionNode.sub(cameraPosition));
  const camFade = smoothstep(float(3.0), float(8.5), camDist);

  const detFlash = smoothstep(float(0.758), float(0.768), uTimeline).mul(
    smoothstep(float(0.78), float(0.88), uTimeline).oneMinus(),
  );
  const baseScale = mix(float(0.026), float(0.095), pow(seedVertexNode, float(3.2)));
  const energyBoost = float(0.72).add(energyVertexNode.mul(0.55));
  const dipTighten = float(1.0).sub(uVacuumDip.mul(0.45));
  const rawScale = baseScale.mul(energyBoost).mul(dipTighten).add(detFlash.mul(0.035));
  material.scaleNode = clamp(rawScale, float(0.022), float(0.14)).mul(camFade);

  // Pass energy, seed & camera fade via varyings so fragment stage does zero redundant vertex/hash work
  const vEnergy = energyVertexNode.toVarying("vParticleEnergy");
  const vSeed = seedVertexNode.toVarying("vParticleSeed");
  const vCamFade = camFade.toVarying("vParticleCamFade");

  const colorFn = Fn(() => {
    const centered = uv().sub(0.5).mul(2.0);
    const r2 = dot(centered, centered);

    // Crisp star/spark pinpoint mask reaching exact 0 at quad edge (r2 = 1.0)
    const edgeFade = smoothstep(float(0.04), float(1.0), r2).oneMinus();
    const hotCore = exp(r2.mul(-13.5));
    const softHalo = exp(r2.mul(-3.8)).mul(0.14);
    const radialMask = hotCore.add(softHalo).mul(edgeFade);

    // HDR temperature ramp: deep violet -> astral gold -> electric cyan -> white-hot
    const temp = clamp(vEnergy, float(0.0), float(1.0));
    const colViolet = color(0x6d28d9);
    const colGold = color(0xf59e0b);
    const colCyan = color(0x38bdf8);
    const colWhite = color(0xffffff);

    const c1 = mix(colViolet, colGold, smoothstep(float(0.08), float(0.45), temp));
    const c2 = mix(c1, colCyan, smoothstep(float(0.42), float(0.78), temp));
    const c3 = mix(c2, colWhite, smoothstep(float(0.78), float(0.98), temp));

    // Phase-aware brightness envelope: subtle in Phase 1 & Vacuum Dip, lush in Phase 2 & 4
    const phase1Calm = mix(float(0.24), float(1.0), smoothstep(float(0.18), float(0.32), uTimeline));
    const phase4Control = mix(float(1.0), float(0.62), smoothstep(float(0.76), float(0.84), uTimeline));
    const dipDim = float(1.0).sub(uVacuumDip.mul(0.82));

    const sparkTwinkle = mix(float(0.65), float(1.35), vSeed);
    const hdrGain = mix(float(0.22), float(1.35), pow(temp, float(1.2)))
      .mul(sparkTwinkle)
      .mul(phase1Calm)
      .mul(phase4Control)
      .mul(dipDim)
      .mul(vCamFade)
      .mul(brightnessScale);

    return c3.mul(radialMask).mul(hdrGain);
  });

  material.colorNode = colorFn();
  material.opacityNode = float(1.0);

  return material;
}

/**
 * Creates the hybrid Astral Singularity particle system:
 * - WebGPU backend: 60,000 GPU-computed particles (`instancedArray` + `seekParticles` / `stepParticles`).
 * - WebGL2 backend: 25,000 pure-TSL analytical particles (zero `renderer.compute()` calls).
 */
export function createParticleSystem(
  renderer: THREE.WebGPURenderer,
  center: THREE.Vector3,
): ParticleSystemHandle {
  const isWebGPU =
    (renderer.backend as { isWebGPUBackend?: boolean } | undefined)?.isWebGPUBackend === true;

  const uTimeline = uniform(0);
  const uVacuumDip = uniform(0);
  const uCenter = uniform(center.clone());

  if (!isWebGPU) {
    // -------------------------------------------------------------------------
    // WebGL2 Analytical Fallback Path (25,000 particles, zero compute calls)
    // -------------------------------------------------------------------------
    const analytical = buildAnalyticalTrajectory(uTimeline, uVacuumDip, uCenter);
    const material = createParticleSpriteMaterial(
      analytical.position,
      analytical.energy,
      analytical.seed,
      uTimeline,
      uVacuumDip,
      0.85,
    );

    const particles = new THREE.Sprite(material as unknown as THREE.SpriteMaterial);
    particles.name = "AstralParticlesWebGL2";
    particles.count = WEBGL2_PARTICLE_COUNT;
    particles.frustumCulled = false;
    particles.renderOrder = 3;

    const syncUniforms = (state: TimelineState): void => {
      uTimeline.value = state.u;
      uVacuumDip.value = state.vacuumDip;
    };

    const seek = (state: TimelineState): void => {
      syncUniforms(state);
    };

    const update = (state: TimelineState, _dt: number): void => {
      syncUniforms(state);
    };

    const dispose = (): void => {
      particles.geometry.dispose();
      material.dispose();
    };

    return {
      object: particles,
      count: WEBGL2_PARTICLE_COUNT,
      mode: "webgl2-analytical",
      seek,
      update,
      dispose,
    };
  }

  // ---------------------------------------------------------------------------
  // WebGPU Compute Path (60,000 particles)
  // ---------------------------------------------------------------------------
  const uCollapsePinch = uniform(0);
  const uDt = uniform(0);
  const uBlastImpulse = uniform(0);

  const posLifeBuffer = instancedArray(WEBGPU_PARTICLE_COUNT, "vec4");
  const velSeedBuffer = instancedArray(WEBGPU_PARTICLE_COUNT, "vec4");

  const seekParticles = Fn(() => {
    const sample = buildAnalyticalTrajectory(uTimeline, uVacuumDip, uCenter);
    posLifeBuffer.element(instanceIndex).assign(vec4(sample.position, sample.energy));
    velSeedBuffer.element(instanceIndex).assign(vec4(sample.velocity, sample.seed));
  })().compute(WEBGPU_PARTICLE_COUNT);

  const stepParticles = Fn(() => {
    const posLifeElem = posLifeBuffer.element(instanceIndex);
    const velSeedElem = velSeedBuffer.element(instanceIndex);

    const pos = posLifeElem.xyz.toVar();
    const energy = posLifeElem.w.toVar();
    const vel = velSeedElem.xyz.toVar();
    const seed = velSeedElem.w;

    const toCenter = uCenter.sub(pos);
    const dist = length(toCenter);
    const safeDist = max(dist, float(0.35));
    const dirToCenter = toCenter.div(safeDist);

    const relXZ = vec3(pos.x.sub(uCenter.x), float(0.0), pos.z.sub(uCenter.z));
    const rXZ = max(length(relXZ), float(0.25));
    const tangent = vec3(relXZ.z.negate(), float(0.0), relXZ.x).div(rXZ);

    // Divergence-free 3D curl turbulence
    const curl = curlNoise3D(
      pos.mul(0.16).add(vec3(0.0, uTimeline.mul(1.8), 0.0)),
      float(0.08),
    );

    // Phase weights (strictly ascending smoothstep + .oneMinus() for falling ramps)
    const wPhase1 = smoothstep(float(0.18), float(0.26), uTimeline).oneMinus();
    const wPhase2 = smoothstep(float(0.18), float(0.26), uTimeline).mul(
      smoothstep(float(0.58), float(0.66), uTimeline).oneMinus(),
    );
    const wPhase3 = smoothstep(float(0.58), float(0.64), uTimeline).mul(
      smoothstep(float(0.755), float(0.762), uTimeline).oneMinus(),
    );
    const wPhase4 = smoothstep(float(0.758), float(0.765), uTimeline);

    // Phase 1: gentle rising stardust + slow orbital drift
    const force1 = vec3(float(0.0), mix(float(0.9), float(2.2), seed), float(0.0))
      .add(tangent.mul(2.1))
      .add(dirToCenter.mul(0.45))
      .add(curl.mul(1.1));

    // Phase 2: regularized Keplerian accretion vortex + vertical disk pull
    const swirlMag2 = float(12.5).div(float(0.65).add(rXZ.mul(0.14)));
    const vertPull2 = vec3(float(0.0), uCenter.y.sub(pos.y).mul(1.35), float(0.0));
    const force2 = tangent
      .mul(swirlMag2)
      .add(dirToCenter.mul(5.8))
      .add(vertPull2)
      .add(curl.mul(2.3));

    // Phase 3: violent gravitational implosion pinching toward center
    const implosionMag = float(24.0).add(uCollapsePinch.mul(36.0));
    const force3 = dirToCenter
      .mul(implosionMag)
      .add(tangent.mul(13.5))
      .add(curl.mul(1.4));

    // Phase 4: sustained early blast push + lingering nebula curl
    const earlyBlastWindow = smoothstep(float(0.76), float(0.81), uTimeline).oneMinus();
    const outDir = dirToCenter.negate();
    const force4 = outDir
      .mul(earlyBlastWindow.mul(mix(float(28.0), float(62.0), seed)))
      .add(curl.mul(1.8));

    const totalAccel = force1
      .mul(wPhase1)
      .add(force2.mul(wPhase2))
      .add(force3.mul(wPhase3))
      .add(force4.mul(wPhase4));

    vel.addAssign(totalAccel.mul(uDt));

    // Instantaneous radial detonation impulse on the frame u crosses 0.76
    If(uBlastImpulse.greaterThan(0.5), () => {
      const idx = float(instanceIndex);
      const s1 = hash31(vec3(idx.mul(0.0137), seed.mul(73.1), float(1.7)));
      const s2 = hash31(vec3(idx.mul(0.0293), seed.mul(41.7), float(5.3)));
      const s3 = hash31(vec3(idx.mul(0.0517), seed.mul(97.3), float(9.1)));

      const phi = s3.mul(TWO_PI);
      const cosT = s2.mul(2.0).sub(1.0);
      const sinT = sqrt(max(float(1.0).sub(cosT.mul(cosT)), float(0.0001)));
      const eqFlatten = mix(float(0.38), float(1.0), smoothstep(float(0.18), float(0.82), seed));
      const impulseDir = vec3(sinT.mul(cos(phi)), cosT.mul(eqFlatten), sinT.mul(sin(phi)));
      const blastSpeed = mix(float(16.0), float(46.0), pow(s1, float(0.7)));

      vel.assign(impulseDir.mul(blastSpeed));
      energy.assign(float(1.0));
    });

    // Unconditionally stable damping + Phase 4 quadratic drag deceleration
    const speed = length(vel);
    const linearDrag = mix(float(1.45), float(1.1), wPhase4);
    const quadDrag = wPhase4.mul(0.085);
    const dragDenom = float(1.0).add(uDt.mul(linearDrag.add(speed.mul(quadDrag))));
    vel.assign(vel.div(dragDenom));

    pos.addAssign(vel.mul(uDt));

    // Keep particles above sanctuary floor
    If(pos.y.lessThan(FLOOR_Y), () => {
      pos.y.assign(float(FLOOR_Y));
      vel.y.assign(max(vel.y.negate().mul(0.25), float(0.0)));
    });

    // Target energy per phase + Vacuum Dip darkening + Phase 4 cooling
    const p4Raw = clamp(uTimeline.sub(0.76).div(0.24), float(0.0), float(1.0));
    const targetE1 = mix(float(0.22), float(0.45), seed);
    const targetE2 = mix(float(0.48), float(0.82), smoothstep(float(2.0), float(18.0), dist).oneMinus());
    const targetE3 = float(1.0).mul(float(1.0).sub(uVacuumDip.mul(0.52)));
    const targetE4 = mix(float(1.0), mix(float(0.08), float(0.3), seed), pow(p4Raw, float(0.72)));

    const targetEnergy = targetE1
      .mul(wPhase1)
      .add(targetE2.mul(wPhase2))
      .add(targetE3.mul(wPhase3))
      .add(targetE4.mul(wPhase4));

    const energyLerp = clamp(uDt.mul(6.0), float(0.0), float(1.0));
    energy.assign(clamp(mix(energy, targetEnergy, energyLerp), float(0.0), float(1.0)));

    posLifeElem.assign(vec4(pos, energy));
    velSeedElem.assign(vec4(vel, seed));
  })().compute(WEBGPU_PARTICLE_COUNT);

  const posLifeAttr = posLifeBuffer.toAttribute();
  const velSeedAttr = velSeedBuffer.toAttribute();

  const material = createParticleSpriteMaterial(
    posLifeAttr.xyz,
    posLifeAttr.w,
    velSeedAttr.w,
    uTimeline,
    uVacuumDip,
    0.58,
  );

  const particles = new THREE.Sprite(material as unknown as THREE.SpriteMaterial);
  particles.name = "AstralParticlesWebGPU";
  particles.count = WEBGPU_PARTICLE_COUNT;
  particles.frustumCulled = false;
  particles.renderOrder = 3;

  let lastU = 0;

  const syncUniforms = (state: TimelineState): void => {
    uTimeline.value = state.u;
    uVacuumDip.value = state.vacuumDip;
    uCollapsePinch.value = state.collapsePinch;
  };

  const seek = (state: TimelineState): void => {
    syncUniforms(state);
    uDt.value = 0;
    uBlastImpulse.value = 0;
    lastU = state.u;
    renderer.compute(seekParticles);
  };

  const update = (state: TimelineState, dt: number): void => {
    if (Math.abs(state.u - lastU) > SCRUB_JUMP_THRESHOLD || state.u < lastU) {
      seek(state);
      return;
    }

    const clampedDt = Math.min(Math.max(dt, 0), MAX_STEP_DT);
    syncUniforms(state);
    uDt.value = clampedDt;
    uBlastImpulse.value = lastU < 0.76 && state.u >= 0.76 ? 1 : 0;
    lastU = state.u;

    if (clampedDt > 0) {
      renderer.compute(stepParticles);
    }
  };

  // Initialize GPU storage buffers deterministically at u = 0
  seek(evaluateTimeline(0));

  const dispose = (): void => {
    particles.geometry.dispose();
    material.dispose();
    posLifeBuffer.dispose();
    velSeedBuffer.dispose();
    seekParticles.dispose();
    stepParticles.dispose();
  };

  return {
    object: particles,
    count: WEBGPU_PARTICLE_COUNT,
    mode: "webgpu-compute",
    seek,
    update,
    dispose,
  };
}
