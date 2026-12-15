import * as THREE from "three/webgpu";
import {
  Fn,
  abs,
  color,
  exp,
  float,
  floor,
  fract,
  length,
  mix,
  normalize,
  positionLocal,
  pow,
  sin,
  smoothstep,
  time,
  uniform,
  vec3,
} from "three/tsl";
import type { TimelineState } from "../timeline";
import { fbm3D, hash31 } from "./tslNoise";

export interface SkyDomeHandle {
  mesh: THREE.Mesh;
  update: (state: TimelineState) => void;
  dispose: () => void;
}

/**
 * Creates a procedural cosmic sky dome (inverted sphere, radius 220) with:
 * - Indigo-violet vertical gradient (#050714 zenith -> #0d1326 mid-horizon) for crisp #000000 event horizon separation
 * - Domain-warped FBM nebula bands in violet, indigo, and deep cyan
 * - Multi-scale procedural starfield with subtle twinkle
 * - Void fog darkening below y = 0
 * - Subtle vacuum-dip dimming and faint golden detonation horizon glow
 */
export function createCosmicSkyDome(): SkyDomeHandle {
  const geometry = new THREE.SphereGeometry(220, 48, 32);

  const uVacuumDip = uniform(0);
  const uDetonationGlow = uniform(0);
  const uAccretionEnergy = uniform(0);

  const skyColorFn = Fn(() => {
    const dir = normalize(positionLocal);
    const y = dir.y;

    // Base indigo-violet vertical gradient for strong contrast against #000000 core
    const zenithColor = color(0x050714);
    const horizonColor = color(0x0d1326);
    const elevationGlowColor = color(0x131936);
    const voidFloorColor = color(0x020309);

    const zenithT = smoothstep(float(-0.02), float(0.74), y);
    let col = mix(horizonColor, zenithColor, zenithT);

    // Gentle indigo band around singularity sightline (y ~ 0.12..0.48) to frame silhouette cleanly
    const sightlineBand = exp(abs(y.sub(0.24)).mul(-4.5));
    col = col.add(elevationGlowColor.mul(sightlineBand.mul(0.32)));

    // Domain-warped FBM nebula wisps
    const drift = vec3(time.mul(0.006), float(0.0), time.mul(-0.004));
    const baseCoord = dir.mul(2.45).add(drift);
    const warp = fbm3D(baseCoord.add(vec3(3.1, 1.7, 5.3)));
    const warpVec = vec3(warp, warp.mul(0.72), warp.mul(-0.55)).mul(0.85);
    const nebPrimary = fbm3D(baseCoord.add(warpVec));
    const nebDetail = fbm3D(baseCoord.mul(2.15).sub(warpVec.mul(0.6)));

    // Tilted galactic ribbon mask
    const bandCoord = abs(y.mul(0.84).add(dir.x.mul(0.34)).sub(0.16));
    const galacticMask = smoothstep(float(0.62), float(0.04), bandCoord);
    const aboveHorizon = smoothstep(float(-0.08), float(0.14), y);

    const nebMask = smoothstep(float(0.38), float(0.82), nebPrimary)
      .mul(galacticMask)
      .mul(aboveHorizon);
    const wispMask = smoothstep(float(0.52), float(0.86), nebDetail)
      .mul(galacticMask)
      .mul(aboveHorizon);

    const nebulaViolet = color(0x3b1f6e);
    const nebulaIndigo = color(0x1c2559);
    const nebulaCyan = color(0x164e63);

    const nebBlend = mix(nebulaIndigo, nebulaViolet, smoothstep(float(0.35), float(0.75), nebDetail));
    const energyPulse = float(1.0).add(uAccretionEnergy.mul(0.22));
    col = col.add(nebBlend.mul(nebMask.mul(0.36).mul(energyPulse)));
    col = col.add(nebulaCyan.mul(wispMask.mul(0.24).mul(energyPulse)));

    // Multi-scale procedural starfield (cell-hashed on unit sphere direction)
    const fineGrid = dir.mul(175.0);
    const fineCell = floor(fineGrid);
    const fineLocal = fract(fineGrid).sub(0.5);
    const fineHash = hash31(fineCell);
    const fineStarProb = smoothstep(float(0.985), float(0.998), fineHash);
    const fineDot = smoothstep(float(0.42), float(0.05), length(fineLocal));
    const fineTwinkle = sin(time.mul(1.9).add(fineHash.mul(62.83))).mul(0.22).add(0.78);
    const fineStar = fineStarProb.mul(fineDot).mul(fineTwinkle);

    const brightGrid = dir.mul(72.0);
    const brightCell = floor(brightGrid);
    const brightLocal = fract(brightGrid).sub(0.5);
    const brightHash = hash31(brightCell.add(vec3(41.7, 19.3, 73.1)));
    const brightStarProb = smoothstep(float(0.991), float(0.9994), brightHash);
    const brightDot = pow(smoothstep(float(0.4), float(0.02), length(brightLocal)), float(1.6));
    const brightTwinkle = sin(time.mul(1.35).add(brightHash.mul(47.1))).mul(0.18).add(0.82);
    const brightStar = brightStarProb.mul(brightDot).mul(brightTwinkle);

    const starTint = mix(color(0xcfe8ff), color(0xeadcff), fract(fineHash.mul(13.7)));
    const brightTint = mix(color(0xffffff), color(0xfef3c7), fract(brightHash.mul(19.3)));
    const starHorizonMask = smoothstep(float(-0.02), float(0.16), y);

    col = col.add(starTint.mul(fineStar.mul(0.85).mul(starHorizonMask)));
    col = col.add(brightTint.mul(brightStar.mul(1.35).mul(starHorizonMask)));

    // Void fog darkening below y = 0
    const voidMask = smoothstep(float(-0.32), float(0.04), y);
    col = mix(voidFloorColor, col, voidMask);

    // Subtle dimming during vacuumDip while preserving #000000 event horizon contrast
    const vacuumScale = mix(float(1.0), float(0.58), uVacuumDip);
    col = col.mul(vacuumScale);

    // Faint golden horizon glow during detonation
    const horizonBand = exp(abs(y.sub(0.04)).mul(-7.2)).mul(smoothstep(float(-0.12), float(0.02), y));
    const detColor = mix(color(0xd97706), color(0xfde68a), horizonBand);
    col = col.add(detColor.mul(horizonBand.mul(uDetonationGlow).mul(0.32)));

    return col;
  });

  const material = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  material.colorNode = skyColorFn();

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "CosmicSkyDome";
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;

  const update = (state: TimelineState): void => {
    uVacuumDip.value = state.vacuumDip;
    uAccretionEnergy.value = state.accretionEnergy;

    if (state.u >= 0.76) {
      const blastRatio = Math.min(1, state.singularityLightIntensity / 2200);
      const decay = 1 - state.shockwaveProgress * 0.65;
      uDetonationGlow.value = Math.max(0, blastRatio * decay);
    } else {
      uDetonationGlow.value = 0;
    }
  };

  const dispose = (): void => {
    geometry.dispose();
    material.dispose();
  };

  return { mesh, update, dispose };
}
