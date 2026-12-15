import * as THREE from "three/webgpu";
import type { Node } from "three/webgpu";
import {
  Fn,
  abs,
  atan,
  clamp,
  color,
  cos,
  exp,
  float,
  length,
  max,
  min,
  mix,
  positionLocal,
  sin,
  smoothstep,
  time,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import type { TimelineState } from "../timeline";
import { fbm3D, noise3D } from "./tslNoise";

export interface ArcaneRuneHandle {
  mesh: THREE.Mesh;
  update: (state: TimelineState) => void;
  dispose: () => void;
}

const RUNE_RADIUS = 13.5;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates a crisp glowing concentric ring (sharp core line + soft additive bloom).
 */
const ringGlow = Fn(
  ([r, targetR, halfWidth, glowDecay]: [
    Node<"float">,
    Node<"float">,
    Node<"float">,
    Node<"float">,
  ]) => {
    const dist = abs(r.sub(targetR));
    const core = smoothstep(halfWidth, halfWidth.mul(0.22), dist);
    const halo = exp(dist.mul(glowDecay.negate())).mul(0.42);
    return core.add(halo);
  },
);

/**
 * Evaluates an 8-point sacred geometry octagram (two nested 45-degree rotated squares)
 * in normalized coordinates, returning [outlineGlow, innerFillHint].
 */
const octagramGlow = Fn(
  ([p, halfExtent, lineWidth]: [
    Node<"vec2">,
    Node<"float">,
    Node<"float">,
  ]) => {
    const dBoxA = abs(max(abs(p.x), abs(p.y)).sub(halfExtent));
    const invSqrt2 = float(0.70710678);
    const p45 = vec2(p.x.sub(p.y), p.x.add(p.y)).mul(invSqrt2);
    const dBoxB = abs(max(abs(p45.x), abs(p45.y)).sub(halfExtent));

    const dMin = min(dBoxA, dBoxB);
    const crisp = smoothstep(lineWidth, lineWidth.mul(0.2), dMin);
    const bloom = exp(dMin.mul(-95.0)).mul(0.35);
    return crisp.add(bloom);
  },
);

/**
 * Creates the sanctuary arcane floor rune circle hovering at y = 0.04:
 * - Procedural polar astrolabe geometry: 3 concentric glowing rings (0.25, 0.58, 0.90),
 *   radial tick marks, counter-rotating segmented arcane glyph arcs, and an 8-point sacred octagram overlay
 * - Radial organic dissolve-in driven by `state.runeReveal` with an emissive burn frontier
 * - Pulsing golden-to-violet HDR energy across Phase 2-3, Vacuum Dip attenuation, and smooth detonation fade
 */
export function createArcaneRuneCircle(): ArcaneRuneHandle {
  const geometry = new THREE.PlaneGeometry(RUNE_RADIUS * 2, RUNE_RADIUS * 2, 1, 1);
  geometry.rotateX(-Math.PI / 2);

  const uReveal = uniform(0);
  const uBurnActive = uniform(0);
  const uSpinOuter = uniform(0);
  const uSpinInner = uniform(0);
  const uStarSpin = uniform(0);
  const uColorShift = uniform(0);
  const uEnergy = uniform(0);
  const uVacuumDip = uniform(0);
  const uDetonationFlash = uniform(0);
  const uDetonationFade = uniform(1);

  const evalRunePattern = Fn(() => {
    const pXZ = positionLocal.xz;
    const pNorm = pXZ.div(RUNE_RADIUS);
    const r = length(pNorm);
    const safeR = max(r, float(0.0001));

    // Continuous unit polar vector + safe atan2 angle for integer-harmonic radial ticks
    const dir = pNorm.div(safeR);
    const safeDirX = dir.x.add(smoothstep(float(0.0005), float(0.0), r).mul(0.001));
    const theta = atan(dir.y, safeDirX);

    // Outer circular boundary clip so PlaneGeometry corners never show
    const discMask = smoothstep(float(0.995), float(0.945), r);

    // -------------------------------------------------------------------------
    // 1. Three primary concentric astrolabe rings + fine companion trim lines
    // -------------------------------------------------------------------------
    const innerRing = ringGlow(r, float(0.25), float(0.0065), float(105.0))
      .add(ringGlow(r, float(0.222), float(0.003), float(145.0)).mul(0.55));

    const midRing = ringGlow(r, float(0.58), float(0.0075), float(95.0))
      .add(ringGlow(r, float(0.548), float(0.003), float(140.0)).mul(0.5))
      .add(ringGlow(r, float(0.612), float(0.003), float(140.0)).mul(0.5));

    const outerRing = ringGlow(r, float(0.9), float(0.0085), float(88.0))
      .add(ringGlow(r, float(0.935), float(0.0038), float(130.0)).mul(0.65));

    const concentricRings = innerRing.add(midRing).add(outerRing);

    // -------------------------------------------------------------------------
    // 2. Radial degree & cardinal tick marks (integer harmonics -> zero seam)
    // -------------------------------------------------------------------------
    const outerFineTicks = smoothstep(
      float(0.84),
      float(0.96),
      cos(theta.add(uSpinOuter.mul(0.25)).mul(72.0)),
    ).mul(smoothstep(float(0.865), float(0.875), r).mul(smoothstep(float(0.902), float(0.892), r)));

    const outerMajorTicks = smoothstep(
      float(0.92),
      float(0.985),
      cos(theta.add(uStarSpin).mul(12.0)),
    ).mul(smoothstep(float(0.835), float(0.848), r).mul(smoothstep(float(0.938), float(0.925), r)));

    const midTicks = smoothstep(
      float(0.86),
      float(0.96),
      cos(theta.sub(uSpinInner.mul(0.4)).mul(48.0)),
    ).mul(smoothstep(float(0.548), float(0.558), r).mul(smoothstep(float(0.582), float(0.572), r)));

    const innerTicks = smoothstep(
      float(0.88),
      float(0.97),
      cos(theta.add(uStarSpin.mul(0.8)).mul(24.0)),
    ).mul(smoothstep(float(0.222), float(0.232), r).mul(smoothstep(float(0.252), float(0.242), r)));

    const tickMarks = outerFineTicks
      .mul(0.75)
      .add(outerMajorTicks.mul(1.1))
      .add(midTicks.mul(0.8))
      .add(innerTicks.mul(0.85));

    // -------------------------------------------------------------------------
    // 3. Counter-rotating segmented arcane glyph arcs (seam-free rotated coords)
    // -------------------------------------------------------------------------
    const cosOut = cos(uSpinOuter);
    const sinOut = sin(uSpinOuter);
    const dirOuter = vec2(
      dir.x.mul(cosOut).sub(dir.y.mul(sinOut)),
      dir.x.mul(sinOut).add(dir.y.mul(cosOut)),
    );
    const thetaOuter = theta.add(uSpinOuter);

    const outerBandMask = smoothstep(float(0.69), float(0.715), r).mul(
      smoothstep(float(0.825), float(0.8), r),
    );
    const outerArcSegments = smoothstep(
      float(-0.08),
      float(0.18),
      sin(thetaOuter.mul(6.0)).mul(0.62).add(sin(thetaOuter.mul(18.0).add(1.2)).mul(0.38)),
    );
    const outerGlyphStrokes = smoothstep(
      float(0.46),
      float(0.64),
      noise3D(vec3(dirOuter.x.mul(11.5), dirOuter.y.mul(11.5), r.mul(24.0))),
    ).mul(float(0.45).add(smoothstep(float(0.35), float(0.75), cos(thetaOuter.mul(36.0))).mul(0.75)));
    const outerArcRails = ringGlow(r, float(0.705), float(0.0028), float(150.0))
      .add(ringGlow(r, float(0.81), float(0.0028), float(150.0)))
      .mul(outerArcSegments.mul(0.75));
    const outerGlyphBand = outerGlyphStrokes
      .mul(outerBandMask)
      .mul(outerArcSegments)
      .mul(1.15)
      .add(outerArcRails);

    // Inner counter-rotating band
    const cosIn = cos(uSpinInner);
    const sinIn = sin(uSpinInner);
    const dirInner = vec2(
      dir.x.mul(cosIn).add(dir.y.mul(sinIn)),
      dir.y.mul(cosIn).sub(dir.x.mul(sinIn)),
    );
    const thetaInner = theta.sub(uSpinInner);

    const innerBandMask = smoothstep(float(0.35), float(0.375), r).mul(
      smoothstep(float(0.475), float(0.45), r),
    );
    const innerArcSegments = smoothstep(
      float(-0.12),
      float(0.16),
      cos(thetaInner.mul(8.0)).mul(0.55).add(sin(thetaInner.mul(16.0).sub(0.7)).mul(0.45)),
    );
    const innerGlyphStrokes = smoothstep(
      float(0.44),
      float(0.62),
      noise3D(vec3(dirInner.x.mul(8.5), dirInner.y.mul(8.5), r.mul(20.0).add(5.3))),
    ).mul(float(0.5).add(smoothstep(float(0.3), float(0.72), cos(thetaInner.mul(24.0))).mul(0.65)));
    const innerArcRails = ringGlow(r, float(0.365), float(0.0025), float(150.0))
      .add(ringGlow(r, float(0.46), float(0.0025), float(150.0)))
      .mul(innerArcSegments.mul(0.7));
    const innerGlyphBand = innerGlyphStrokes
      .mul(innerBandMask)
      .mul(innerArcSegments)
      .mul(1.1)
      .add(innerArcRails);

    // -------------------------------------------------------------------------
    // 4. 8-Point Sacred Geometry Star / Diamond Overlay
    // -------------------------------------------------------------------------
    const cosStar = cos(uStarSpin);
    const sinStar = sin(uStarSpin);
    const pStar = vec2(
      pNorm.x.mul(cosStar).sub(pNorm.y.mul(sinStar)),
      pNorm.x.mul(sinStar).add(pNorm.y.mul(cosStar)),
    );

    const starWindow = smoothstep(float(0.245), float(0.27), r).mul(
      smoothstep(float(0.905), float(0.885), r),
    );

    // Outer octagram (halfExtent 0.625 -> corners touch ~0.884 inside outer 0.90 ring)
    const outerStar = octagramGlow(pStar, float(0.625), float(0.0052));

    // Inner octagram rotated 22.5 deg (halfExtent 0.41 -> corners touch 0.58 mid ring)
    const angle22 = float(0.3926991);
    const c22 = cos(angle22);
    const s22 = sin(angle22);
    const pStarInner = vec2(
      pStar.x.mul(c22).sub(pStar.y.mul(s22)),
      pStar.x.mul(s22).add(pStar.y.mul(c22)),
    );
    const innerStar = octagramGlow(pStarInner, float(0.41), float(0.0042)).mul(0.85);

    // 8 radial sacred axis spokes connecting inner ring (0.25) to outer ring (0.90)
    const pStar45 = vec2(pStar.x.sub(pStar.y), pStar.x.add(pStar.y)).mul(0.70710678);
    const spokeDist = min(min(abs(pStar.x), abs(pStar.y)), min(abs(pStar45.x), abs(pStar45.y)));
    const spokes = smoothstep(float(0.004), float(0.0008), spokeDist).mul(0.55);

    // Subtle central seal ring inside r < 0.25
    const centerSeal = octagramGlow(pStar, float(0.14), float(0.0038))
      .mul(smoothstep(float(0.245), float(0.20), r))
      .mul(0.7);

    const sacredOverlay = outerStar.add(innerStar).add(spokes).mul(starWindow).add(centerSeal);

    // -------------------------------------------------------------------------
    // 5. Radial Organic Dissolve-In + Burn Frontier
    // -------------------------------------------------------------------------
    const dissolveNoise = fbm3D(vec3(pNorm.x.mul(5.2), pNorm.y.mul(5.2), float(1.7)));
    const noisyR = r.add(dissolveNoise.sub(0.5).mul(0.14));
    const revealRadius = uReveal.mul(1.14);
    const revealMask = smoothstep(revealRadius.add(0.03), revealRadius.sub(0.05), noisyR);

    // Emissive burn frontier sweeping outward during Phase 1 reveal
    const burnRing = exp(abs(noisyR.sub(revealRadius)).mul(-32.0))
      .mul(uBurnActive)
      .mul(smoothstep(float(0.01), float(0.08), uReveal))
      .mul(smoothstep(float(1.0), float(0.88), uReveal));

    const patternIntensity = concentricRings
      .add(tickMarks)
      .add(outerGlyphBand)
      .add(innerGlyphBand)
      .add(sacredOverlay)
      .mul(discMask);

    return vec3(patternIntensity, revealMask, burnRing);
  });

  const runeColorFn = Fn(() => {
    const evalRes = evalRunePattern();
    const patternIntensity = evalRes.x;
    const revealMask = evalRes.y;
    const burnRing = evalRes.z;

    const pNorm = positionLocal.xz.div(RUNE_RADIUS);
    const r = length(pNorm);

    // Golden-to-violet pulsing HDR energy across Phase 2-3
    const pulseWave = sin(time.mul(3.4).sub(r.mul(10.0))).mul(0.5).add(0.5);
    const harmonicPulse = sin(time.mul(1.85).add(r.mul(6.0))).mul(0.5).add(0.5);

    const goldHDR = vec3(2.25, 1.48, 0.42);
    const violetHDR = vec3(1.18, 0.46, 2.35);
    const cyanAccent = color(0x38bdf8).mul(1.65);
    const burnHDR = vec3(2.6, 1.9, 0.85);
    const blastGold = vec3(2.8, 2.15, 0.95);

    // Shift smoothly between golden astrolabe radiance and astral violet plasma
    const phaseMix = clamp(
      uColorShift.mul(0.65).add(pulseWave.mul(0.45)),
      float(0.0),
      float(1.0),
    );
    let baseCol = mix(goldHDR, violetHDR, phaseMix);
    baseCol = mix(baseCol, cyanAccent, harmonicPulse.mul(uColorShift).mul(0.35));
    baseCol = mix(baseCol, blastGold, uDetonationFlash);

    // Sharp attenuation during Vacuum Dip (u = 0.74-0.76) + smooth detonation fade
    const energyGain = uEnergy
      .mul(float(1.0).sub(uVacuumDip.mul(0.88)))
      .mul(uDetonationFade);

    const runeGlow = baseCol.mul(patternIntensity.mul(revealMask).mul(energyGain));

    // Emissive burn frontier accentuates both the engraved pattern and a soft sweeping ring
    const burnGlow = burnHDR
      .mul(burnRing)
      .mul(float(0.45).add(patternIntensity.mul(1.4)))
      .mul(float(1.0).sub(uVacuumDip.mul(0.8)))
      .mul(uDetonationFade);

    return runeGlow.add(burnGlow);
  });

  const runeOpacityFn = Fn(() => {
    const evalRes = evalRunePattern();
    const patternIntensity = evalRes.x;
    const revealMask = evalRes.y;
    const burnRing = evalRes.z;

    const visAlpha = clamp(
      patternIntensity.mul(revealMask).add(burnRing.mul(0.65)),
      float(0.0),
      float(1.0),
    );

    const energyAlpha = clamp(uEnergy.mul(0.9), float(0.0), float(1.0))
      .mul(float(1.0).sub(uVacuumDip.mul(0.85)))
      .mul(uDetonationFade);

    return visAlpha.mul(energyAlpha);
  });

  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
  });
  material.colorNode = runeColorFn();
  material.opacityNode = runeOpacityFn();

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "ArcaneFloorRuneCircle";
  mesh.position.set(0, 0.04, 0);
  mesh.renderOrder = 1;
  mesh.visible = false;

  const update = (state: TimelineState): void => {
    if (state.runeReveal <= 0.001) {
      mesh.visible = false;
      uReveal.value = 0;
      uBurnActive.value = 0;
      uEnergy.value = 0;
      return;
    }

    // Once Phase 1 reveal completes (u >= 0.35), keep full radial geometry revealed
    // and drive detonation attenuation via uDetonationFade instead of re-clipping radially
    const revealFront = state.u < 0.35 ? state.runeReveal : 1.0;
    const burnActive = state.u < 0.36 ? 1.0 : 0.0;

    uReveal.value = revealFront;
    uBurnActive.value = burnActive;

    // Counter-rotating angular phases linked deterministically to timeline progress
    const spinAccum = state.u * 4.8 + state.collapsePinch * 1.8;
    uSpinOuter.value = spinAccum * 0.65;
    uSpinInner.value = spinAccum * 0.95;
    uStarSpin.value = state.u * 1.15;

    // Golden-to-violet HDR shift across Phase 2-3
    uColorShift.value = smoothstepJS(0.18, 0.68, state.u);
    uVacuumDip.value = state.vacuumDip;

    // Detonation flash & smooth recovery fade-out
    const detFlash =
      state.u >= 0.76
        ? smoothstepJS(0.76, 0.768, state.u) * (1 - smoothstepJS(0.78, 0.88, state.u))
        : 0;
    const detFade =
      state.u < 0.76
        ? 1.0
        : (1 - smoothstepJS(0.77, 0.985, state.u)) * clamp01(state.runeReveal * 1.15);

    uDetonationFlash.value = detFlash;
    uDetonationFade.value = detFade;

    // Energy envelope: smooth entrance -> HDR buildup -> detonation surge -> clean recovery
    const buildupBoost = 0.68 + 0.65 * smoothstepJS(0.2, 0.72, state.u);
    const collapseSurge = 1.0 + 0.35 * state.collapsePinch;
    uEnergy.value = state.runeReveal * buildupBoost * collapseSurge + detFlash * 0.85;

    mesh.visible = detFade > 0.002;
  };

  const dispose = (): void => {
    geometry.dispose();
    material.dispose();
  };

  return { mesh, update, dispose };
}
