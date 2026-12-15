import * as THREE from "three/webgpu";
import {
  Fn,
  clamp,
  color,
  cos,
  dot,
  float,
  length,
  max,
  mix,
  positionLocal,
  pow,
  sin,
  smoothstep,
  time,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import type { TimelineState } from "../timeline";
import { fbm3D, noise3D } from "./tslNoise";

export interface AccretionDiskHandle {
  group: THREE.Group;
  update: (state: TimelineState, camera: THREE.Camera) => void;
  dispose: () => void;
}

const INNER_RADIUS = 3.2;
const OUTER_RADIUS = 13.5;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Creates a Doppler-beamed swirling plasma accretion disk around `center`:
 * - Tilted ~10 deg on X and -6 deg on Z for dramatic 3D depth across camera angles
 * - High-segment annular ring (inner 3.2, outer 13.5) lying in local XZ plane
 * - Seam-free polar swirling plasma streaks sampled via rotated (cos(theta), sin(theta)) coordinates (zero atan2 seam)
 * - Relativistic Doppler beaming via local tangential velocity dotted with normalized horizontal camera direction
 * - Phase-driven radius expansion, collapse pinch contraction, and crisp detonation fade-out
 */
export function createAccretionDisk(center: THREE.Vector3): AccretionDiskHandle {
  const group = new THREE.Group();
  group.name = "AccretionDiskGroup";
  group.position.copy(center);
  // Tilted -14 deg on X (front edge dipping toward low-angle camera) and -8 deg on Z
  // so the swirling plasma ellipse & Doppler asymmetry read dramatically across all phases
  group.rotation.set(THREE.MathUtils.degToRad(-14), 0, THREE.MathUtils.degToRad(-8));

  // Annular ring rotated into local XZ plane so positionLocal.xz gives direct disk coordinates
  const geometry = new THREE.RingGeometry(INNER_RADIUS, OUTER_RADIUS, 160, 40);
  geometry.rotateX(-Math.PI / 2);

  // Uniforms updated every frame
  const uCamDirXZ = uniform(new THREE.Vector2(0, 1));
  const uSpinPhase = uniform(0);
  const uEnergy = uniform(0);
  const uCollapsePinch = uniform(0);
  const uVacuumDip = uniform(0);
  const uDetonationFade = uniform(1);

  const diskColorFn = Fn(() => {
    const pXZ = positionLocal.xz;
    const r = length(pXZ);
    const safeR = max(r, float(0.0001));

    // Normalized radial coordinate [0, 1] across the ring
    const rNorm = clamp(
      r.sub(INNER_RADIUS).div(OUTER_RADIUS - INNER_RADIUS),
      float(0.0),
      float(1.0),
    );

    // Continuous unit polar vector (cos(theta), sin(theta)) — strictly zero atan2 seam
    const dirXZ = pXZ.div(safeR);

    // Differential Keplerian orbital angle + trailing logarithmic spiral winding
    // Subtracting uSpinPhase * orbitalSpeed from spiralWind evaluates noise at theta + spiralWind - omega*t,
    // aligning visual plasma swirl, trailing spiral arms, and Doppler approaching shift with +tangentXZ.
    const orbitalSpeed = mix(float(2.8), float(0.65), pow(rNorm, float(0.62)));
    const spiralWind = rNorm.mul(5.6).add(uCollapsePinch.mul(2.4).mul(float(1.0).sub(rNorm)));
    const spinAngle = spiralWind.sub(uSpinPhase.mul(orbitalSpeed));

    const cosA = cos(spinAngle);
    const sinA = sin(spinAngle);
    const rotDir = vec2(
      dirXZ.x.mul(cosA).sub(dirXZ.y.mul(sinA)),
      dirXZ.x.mul(sinA).add(dirXZ.y.mul(cosA)),
    );

    // Multi-scale seam-free 3D plasma streaks
    const radialDrift = rNorm.mul(5.2).sub(time.mul(0.32));
    const swirlPrimary = fbm3D(vec3(rotDir.x.mul(2.35), radialDrift, rotDir.y.mul(2.35)));
    const swirlFine = noise3D(
      vec3(
        rotDir.x.mul(5.8).add(swirlPrimary.mul(0.9)),
        rNorm.mul(11.5).sub(time.mul(0.65)),
        rotDir.y.mul(5.8).sub(swirlPrimary.mul(0.9)),
      ),
    );

    // Concentric sheared plasma bands + turbulent filament contrast
    const bandWave = sin(rNorm.mul(28.0).sub(uSpinPhase.mul(1.4)).add(swirlPrimary.mul(5.5)))
      .mul(0.5)
      .add(0.5);
    const streakDensity = mix(swirlPrimary, swirlFine, float(0.45))
      .mul(float(0.55).add(bandWave.mul(0.65)));

    // Radial intensity profile: sharp hot inner ISCO edge, soft wispy outer feather
    const innerEdge = smoothstep(float(0.0), float(0.075), rNorm);
    const outerEdge = pow(float(1.0).sub(rNorm), float(1.85));
    const innerHeat = pow(float(1.0).sub(rNorm), float(3.4));
    const radialEnvelope = innerEdge.mul(outerEdge);

    // Relativistic Doppler beaming:
    // Tangential orbital velocity vector in local XZ plane is (-dirXZ.y, dirXZ.x)
    const tangentXZ = vec2(dirXZ.y.negate(), dirXZ.x);
    const doppler = clamp(dot(tangentXZ, uCamDirXZ), float(-1.0), float(1.0));
    const dopplerT = doppler.mul(0.5).add(0.5); // 0 = receding, 1 = approaching

    // Luminance boost: ~0.62x on receding warm gold-violet side -> ~2.55x on approaching cyan-white side
    const dopplerLuminance = mix(float(0.62), float(2.55), pow(dopplerT, float(1.3)));

    // Spectral Doppler shift:
    // Receding: deep violet (#7c3aed) -> molten astral gold (#f59e0b)
    // Approaching: electric sky-cyan (#7dd3fc) -> HDR white (#ffffff)
    const recedingColor = mix(
      color(0x7c3aed),
      color(0xf59e0b),
      smoothstep(float(0.12), float(0.68), streakDensity.add(innerHeat.mul(0.65))),
    );
    const approachingColor = mix(
      color(0x7dd3fc),
      vec3(1.65, 1.8, 2.05),
      smoothstep(float(0.28), float(0.88), streakDensity.add(innerHeat.mul(0.8))),
    );

    const spectralColor = mix(
      recedingColor,
      approachingColor,
      smoothstep(float(0.24), float(0.78), dopplerT),
    );

    // Hot white-cyan core rim right along the innermost stable circular orbit
    const iscoRim = mix(color(0xfbbf24), color(0xe0f2fe), dopplerT).mul(
      innerHeat.mul(1.45).mul(dopplerLuminance),
    );

    const plasmaLuminance = radialEnvelope
      .mul(float(0.45).add(streakDensity.mul(1.55)))
      .mul(dopplerLuminance);

    const energyScale = uEnergy
      .mul(float(1.0).sub(uVacuumDip.mul(0.78)))
      .mul(uDetonationFade);

    return spectralColor.mul(plasmaLuminance).add(iscoRim.mul(innerEdge)).mul(energyScale);
  });

  const diskOpacityFn = Fn(() => {
    const r = length(positionLocal.xz);
    const rNorm = clamp(
      r.sub(INNER_RADIUS).div(OUTER_RADIUS - INNER_RADIUS),
      float(0.0),
      float(1.0),
    );
    const innerEdge = smoothstep(float(0.0), float(0.07), rNorm);
    const outerEdge = pow(float(1.0).sub(rNorm), float(1.65));
    const energyAlpha = clamp(uEnergy.mul(0.9), float(0.0), float(1.0));
    return innerEdge.mul(outerEdge).mul(energyAlpha).mul(uDetonationFade);
  });

  const material = new THREE.MeshBasicNodeMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  material.colorNode = diskColorFn();
  material.opacityNode = diskOpacityFn();

  const diskMesh = new THREE.Mesh(geometry, material);
  diskMesh.name = "AccretionDiskMesh";
  diskMesh.renderOrder = 3;
  group.add(diskMesh);

  // Reusable scratch objects for zero-allocation per-frame updates
  const localCamDir = new THREE.Vector3();
  const invGroupQuat = new THREE.Quaternion();

  const update = (state: TimelineState, camera: THREE.Camera): void => {
    // Compute normalized horizontal camera direction in the disk's local XZ plane for Doppler beaming
    invGroupQuat.copy(group.quaternion).invert();
    localCamDir.copy(camera.position).sub(group.position).applyQuaternion(invGroupQuat);
    const horizLen = Math.hypot(localCamDir.x, localCamDir.z);
    if (horizLen > 1e-5) {
      uCamDirXZ.value.set(localCamDir.x / horizLen, localCamDir.z / horizLen);
    } else {
      uCamDirXZ.value.set(0, 1);
    }

    // Deterministic orbital phase tied to timeline progress + collapse acceleration
    uSpinPhase.value = state.u * 22.0 + state.collapsePinch * 7.5;
    uEnergy.value = state.accretionEnergy;
    uCollapsePinch.value = state.collapsePinch;
    uVacuumDip.value = state.vacuumDip;

    // Crisp fade-out on detonation (u = 0.76 -> 0.788)
    const detonationFade = state.u < 0.76 ? 1.0 : 1.0 - smoothstepJS(0.76, 0.788, state.u);
    uDetonationFade.value = detonationFade;

    // Phase-driven radius expansion + collapse pinch contraction
    const phaseExpand = 0.36 + 0.72 * smoothstepJS(0.08, 0.64, state.u);
    const pinchContract = 1.0 - 0.68 * state.collapsePinch;
    const blastDisperse = state.u >= 0.76 ? 1.0 + 0.35 * smoothstepJS(0.76, 0.79, state.u) : 1.0;
    const diskScale = Math.max(0.05, phaseExpand * pinchContract * blastDisperse);

    diskMesh.scale.set(diskScale, 1, diskScale);
    diskMesh.visible = detonationFade > 0.005 && state.accretionEnergy > 0.005;
  };

  const dispose = (): void => {
    geometry.dispose();
    material.dispose();
  };

  return { group, update, dispose };
}
