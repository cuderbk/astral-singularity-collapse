import * as THREE from "three/webgpu";
import {
  Fn,
  abs,
  clamp,
  color,
  dot,
  exp,
  float,
  length,
  max,
  mix,
  normalView,
  normalize,
  oneMinus,
  positionLocal,
  positionViewDirection,
  pow,
  saturate,
  smoothstep,
  uniform,
  vec3,
} from "three/tsl";
import type { TimelineState } from "../timeline";
import { fbm3D, noise3D } from "./tslNoise";

export interface ShockwaveHandle {
  group: THREE.Group;
  update: (state: TimelineState) => void;
  dispose: () => void;
}

const GROUND_RING_Y = 0.15;
const CREST_NORM_R = 0.88;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Creates the dual-layer detonation shockwave system:
 * 1. 3D Expanding Fresnel Energy Dome centered at `center` (radius 1.0 -> 34.0)
 *    with double-sided |N·V| Fresnel rim, fbm3D noise-eroded trailing edge, and
 *    HDR cyan-white -> golden-violet spectral transition.
 * 2. Ground Plasma Shockwave Ring at y = 0.15 (radius 2.0 -> 32.0)
 *    with sharp leading plasma wave crest, seam-free turbulent radial streak tail,
 *    and clean alpha fade to 0 by shockwaveProgress = 1.0.
 */
export function createShockwaveSystem(center: THREE.Vector3): ShockwaveHandle {
  const group = new THREE.Group();
  group.name = "DetonationShockwaveGroup";
  group.visible = false;

  const uProgress = uniform(0);
  const uFade = uniform(0);

  // ---------------------------------------------------------------------------
  // 1. 3D Expanding Fresnel Energy Dome
  // ---------------------------------------------------------------------------
  const domeGeometry = new THREE.SphereGeometry(1, 64, 48);

  const evalDomeField = Fn(() => {
    const dir = normalize(positionLocal);
    const ndotv = abs(dot(normalize(normalView), normalize(positionViewDirection)));
    const fresnel = oneMinus(saturate(ndotv));

    // Seam-free 3D FBM plasma turbulence across the expanding shell
    const flowCoord = dir.mul(3.4).add(vec3(0.0, uProgress.mul(-2.2), uProgress.mul(1.3)));
    const plasmaFbm = fbm3D(flowCoord);
    const fineRipple = noise3D(dir.mul(8.5).add(vec3(2.7, uProgress.mul(-4.5), 5.1)));

    // Trailing inner shell erodes progressively with fbm3D as the wave expands
    const erodeThreshold = smoothstep(float(0.12), float(0.92), uProgress).mul(0.58);
    const erodedNoise = smoothstep(
      erodeThreshold.sub(0.18),
      erodeThreshold.add(0.28),
      plasmaFbm.mul(0.75).add(fineRipple.mul(0.25)),
    );

    // Sharp outer Fresnel energy shell + noise-eroded trailing inner edge
    const outerRim = pow(fresnel, float(3.2));
    const hotEdge = pow(fresnel, float(7.5));
    const trailingShell = pow(fresnel, float(1.45)).mul(erodedNoise);

    const shellIntensity = outerRim
      .mul(1.25)
      .add(hotEdge.mul(1.45))
      .add(trailingShell.mul(0.72));

    const shellAlpha = clamp(
      outerRim.mul(0.85).add(trailingShell.mul(0.55)),
      float(0.0),
      float(1.0),
    );

    return vec3(shellIntensity, shellAlpha, plasmaFbm);
  });

  const domeColorFn = Fn(() => {
    const field = evalDomeField();
    const shellIntensity = field.x;
    const plasmaFbm = field.z;

    // HDR cyan-white -> golden -> violet spectral progression across shockwaveProgress
    const cyanWhiteHDR = vec3(2.25, 2.75, 3.25);
    const goldHDR = vec3(2.35, 1.55, 0.45);
    const violetHDR = vec3(1.15, 0.42, 2.25);

    const toGold = smoothstep(float(0.08), float(0.45), uProgress);
    const toViolet = smoothstep(float(0.42), float(0.92), uProgress);

    let spectralCol = mix(cyanWhiteHDR, goldHDR, toGold);
    spectralCol = mix(spectralCol, violetHDR, toViolet);

    // Subtle iridescent hot-core highlight inside turbulent wisps
    const hotAccent = color(0xe0f2fe).mul(1.5);
    const finalCol = mix(spectralCol, hotAccent, plasmaFbm.mul(float(1.0).sub(toGold)).mul(0.5));

    return finalCol.mul(shellIntensity).mul(uFade);
  });

  const domeOpacityFn = Fn(() => {
    const field = evalDomeField();
    const shellAlpha = field.y;
    return shellAlpha.mul(uFade);
  });

  const domeMaterial = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
  });
  domeMaterial.colorNode = domeColorFn();
  domeMaterial.opacityNode = domeOpacityFn();

  const domeMesh = new THREE.Mesh(domeGeometry, domeMaterial);
  domeMesh.name = "DetonationFresnelDome";
  domeMesh.position.copy(center);
  domeMesh.renderOrder = 5;
  group.add(domeMesh);

  // ---------------------------------------------------------------------------
  // 2. Ground Plasma Shockwave Ring (y = 0.15)
  // ---------------------------------------------------------------------------
  const groundGeometry = new THREE.PlaneGeometry(2, 2, 1, 1);
  groundGeometry.rotateX(-Math.PI / 2);

  const evalGroundWave = Fn(() => {
    const pXZ = positionLocal.xz;
    const rNorm = length(pXZ);
    const safeR = max(rNorm, float(0.0001));
    const dirXZ = pXZ.div(safeR);

    // Prevent any square plane-corner visibility outside unit circle
    const outerClip = smoothstep(float(0.995), float(0.915), rNorm);

    // Seam-free turbulent radial streaks evaluated on unit direction + radial offset
    const radialFlow = rNorm.mul(5.8).sub(uProgress.mul(4.2));
    const streakFbm = fbm3D(vec3(dirXZ.x.mul(7.5), dirXZ.y.mul(7.5), radialFlow));
    const fineStreaks = noise3D(
      vec3(dirXZ.x.mul(22.0), dirXZ.y.mul(22.0), rNorm.mul(2.4).sub(uProgress.mul(2.1))),
    );

    // Sharp leading plasma wave crest at rNorm = CREST_NORM_R
    const crestDist = abs(rNorm.sub(CREST_NORM_R));
    const crestSharp = smoothstep(float(0.036), float(0.004), crestDist);
    const crestGlow = exp(crestDist.mul(-34.0)).mul(0.85);
    const leadingCrest = crestSharp.add(crestGlow);

    // Turbulent radial streak tail strictly trailing inside the leading crest
    const behindCrest = max(float(CREST_NORM_R).sub(rNorm), float(0.0));
    const behindMask = smoothstep(float(CREST_NORM_R + 0.025), float(CREST_NORM_R - 0.03), rNorm);
    const innerCutout = smoothstep(float(0.18), float(0.45), rNorm);
    const tailDecay = exp(behindCrest.mul(-5.6));

    const streakPattern = float(0.32)
      .add(streakFbm.mul(0.88))
      .mul(float(0.48).add(fineStreaks.mul(0.82)));
    const plasmaTail = behindMask.mul(innerCutout).mul(tailDecay).mul(streakPattern);

    const waveIntensity = leadingCrest.mul(1.35).add(plasmaTail.mul(1.05)).mul(outerClip);
    const waveAlpha = clamp(
      leadingCrest.mul(0.9).add(plasmaTail.mul(0.75)),
      float(0.0),
      float(1.0),
    ).mul(outerClip);

    return vec3(waveIntensity, waveAlpha, leadingCrest);
  });

  const groundColorFn = Fn(() => {
    const wave = evalGroundWave();
    const waveIntensity = wave.x;
    const leadingCrest = wave.z;

    const cyanWhiteHDR = vec3(2.2, 2.75, 3.2);
    const goldHDR = vec3(2.45, 1.62, 0.48);
    const violetHDR = vec3(1.18, 0.44, 2.28);

    const toGold = smoothstep(float(0.06), float(0.42), uProgress);
    const toViolet = smoothstep(float(0.38), float(0.9), uProgress);

    let tailCol = mix(cyanWhiteHDR, goldHDR, toGold);
    tailCol = mix(tailCol, violetHDR, toViolet);

    // Leading crest stays slightly hotter/brighter than the trailing wake
    const crestHot = mix(cyanWhiteHDR, goldHDR, toGold.mul(0.72));
    const finalCol = mix(tailCol, crestHot, clamp(leadingCrest, float(0.0), float(1.0)));

    return finalCol.mul(waveIntensity).mul(uFade);
  });

  const groundOpacityFn = Fn(() => {
    const wave = evalGroundWave();
    const waveAlpha = wave.y;
    return waveAlpha.mul(uFade);
  });

  const groundMaterial = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
  });
  groundMaterial.colorNode = groundColorFn();
  groundMaterial.opacityNode = groundOpacityFn();

  const groundMesh = new THREE.Mesh(groundGeometry, groundMaterial);
  groundMesh.name = "GroundPlasmaShockwaveRing";
  groundMesh.position.set(center.x, GROUND_RING_Y, center.z);
  groundMesh.renderOrder = 4;
  group.add(groundMesh);

  const update = (state: TimelineState): void => {
    const p = state.shockwaveProgress;
    uProgress.value = p;

    if (p <= 0.0001 || p >= 0.999) {
      group.visible = false;
      uFade.value = 0;
      return;
    }

    group.visible = true;

    // Fast detonation attack + smooth dissipation to exact 0 at p = 1.0
    const attack = smoothstepJS(0.0, 0.035, p);
    const decay = Math.pow(1 - smoothstepJS(0.24, 1.0, p), 1.35);
    uFade.value = attack * decay;

    // 3D Fresnel dome expands from radius 1.0 to 34.0
    const domeRadius = 1.0 + 33.0 * p;
    domeMesh.scale.setScalar(domeRadius);

    // Ground plasma ring crest sweeps from radius 2.0 to 32.0
    const ringCrestRadius = 2.0 + 30.0 * p;
    const planeScale = ringCrestRadius / CREST_NORM_R;
    groundMesh.scale.set(planeScale, 1, planeScale);
  };

  const dispose = (): void => {
    domeGeometry.dispose();
    domeMaterial.dispose();
    groundGeometry.dispose();
    groundMaterial.dispose();
  };

  return { group, update, dispose };
}
