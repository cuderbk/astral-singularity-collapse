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
  time,
  uniform,
  uv,
  vec3,
} from "three/tsl";
import type { TimelineState } from "../timeline";
import { fbm3D, noise3D } from "./tslNoise";

export interface SingularityHandle {
  group: THREE.Group;
  update: (state: TimelineState, camera: THREE.Camera) => void;
  dispose: () => void;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Creates the true black hole assembly at `center`:
 * 1. Event Horizon Core Sphere: pitch-black #000000 center with razor-sharp view-dependent Fresnel photon ring
 * 2. View-Aligned Gravitational Lensing Halo: billboarded quad with Gargantua-style polar light-bending arcs
 * 3. Polar Relativistic Jets: twin soft Fresnel plasma cones extending above and below the poles
 */
export function createSingularityCore(center: THREE.Vector3): SingularityHandle {
  const group = new THREE.Group();
  group.name = "SingularityCoreGroup";
  group.position.copy(center);

  // Shared timeline uniforms
  const uIntensity = uniform(0);
  const uAccretionEnergy = uniform(0);
  const uCollapsePinch = uniform(0);
  const uVacuumDip = uniform(0);
  const uDetonationMix = uniform(0);
  const uJetStrength = uniform(0);

  // ---------------------------------------------------------------------------
  // 1. Event Horizon Core Sphere (strictly #000000 center + Fresnel photon ring)
  // ---------------------------------------------------------------------------
  const coreGeometry = new THREE.SphereGeometry(1, 64, 48);

  const coreColorFn = Fn(() => {
    const ndotv = abs(dot(normalize(normalView), normalize(positionViewDirection)));
    const fresnel = oneMinus(saturate(ndotv));

    // Strictly zero across the center disc so the event horizon is pure #000000
    const rimGate = smoothstep(float(0.56), float(0.95), fresnel);

    const outerRing = pow(fresnel, float(4.8)).mul(rimGate);
    const midRing = pow(fresnel, float(10.5)).mul(rimGate);
    const razorEdge = pow(fresnel, float(20.0)).mul(rimGate);

    const violet = color(0x8b5cf6);
    const cyan = color(0x38bdf8);
    const goldShift = color(0xfbbf24);
    const hdrWhite = vec3(2.8, 2.95, 3.2);

    const baseViolet = mix(violet, goldShift, uDetonationMix.mul(0.85));
    const baseCyan = mix(cyan, color(0xfef08a), uDetonationMix.mul(0.75));

    const energyBoost = float(0.45).add(uIntensity.mul(0.85)).mul(float(1.0).sub(uVacuumDip.mul(0.78)));

    const photonRing = baseViolet
      .mul(outerRing.mul(1.35))
      .add(baseCyan.mul(midRing.mul(1.95)))
      .add(hdrWhite.mul(razorEdge.mul(1.65)));

    return photonRing.mul(energyBoost);
  });

  const coreMaterial = new THREE.MeshBasicNodeMaterial({
    fog: false,
  });
  coreMaterial.colorNode = coreColorFn();

  const coreMesh = new THREE.Mesh(coreGeometry, coreMaterial);
  coreMesh.name = "EventHorizonCore";
  coreMesh.renderOrder = 2;
  group.add(coreMesh);

  // ---------------------------------------------------------------------------
  // 2. View-Aligned Gravitational Lensing Halo (Polar light-bending arcs)
  // ---------------------------------------------------------------------------
  const haloGeometry = new THREE.PlaneGeometry(1, 1);

  const haloColorFn = Fn(() => {
    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    const safeR = max(r, float(0.0005));

    // Polar emphasis: upper and lower Einstein arcs wrap cleanly over and under the poles
    const polarAxis = abs(p.y).div(safeR);
    const polarWeight = pow(polarAxis, float(1.35));

    // Inner shadow cutout aligned to event horizon silhouette (r ~= 0.275)
    const innerHorizonR = float(0.275);
    const outsideShadow = smoothstep(innerHorizonR.sub(0.02), innerHorizonR.add(0.045), r);
    const outerFade = smoothstep(float(0.98), float(0.46), r);

    // Domain-warped 3D noise on continuous (x, y, t) coords — zero atan2 seam
    const flowCoord = vec3(p.x.mul(3.4), p.y.mul(3.4), time.mul(0.48));
    const warp = fbm3D(flowCoord.add(vec3(2.3, 5.1, 1.7)));
    const filaments = fbm3D(
      vec3(
        p.x.mul(5.8).add(warp.sub(0.5).mul(1.4)),
        p.y.mul(5.8).sub(warp.sub(0.5).mul(1.1)),
        time.mul(0.85),
      ),
    );

    // Primary razor Einstein photon ring hugging the event horizon
    const primaryTargetR = innerHorizonR.add(0.032).add(uCollapsePinch.mul(-0.014));
    const primaryArc = exp(abs(r.sub(primaryTargetR)).mul(-34.0)).mul(float(0.45).add(polarWeight.mul(0.75)));

    // Secondary Gargantua-style curved upper/lower lensing arches
    const archTargetR = float(0.45).sub(polarWeight.mul(0.055)).sub(uCollapsePinch.mul(0.08));
    const archWidth = mix(float(14.5), float(7.5), polarWeight);
    const polarArch = exp(abs(r.sub(archTargetR)).mul(archWidth.negate()))
      .mul(smoothstep(float(0.16), float(0.88), polarWeight))
      .mul(float(0.65).add(filaments.mul(0.85)));

    // Soft outer gravitational corona
    const corona = exp(r.sub(innerHorizonR).mul(-5.6))
      .mul(float(0.28).add(polarWeight.mul(0.42)))
      .mul(float(0.65).add(filaments.mul(0.55)));

    const totalMask = primaryArc
      .mul(1.25)
      .add(polarArch.mul(1.55))
      .add(corona.mul(0.35))
      .mul(outsideShadow)
      .mul(outerFade);

    // Subtle Doppler tint across the lensing arches (warm gold-violet on one side, cyan-white on the other)
    const sideMix = smoothstep(float(-0.55), float(0.55), p.x);
    const colViolet = mix(color(0x7c3aed), color(0xf59e0b), sideMix.oneMinus().mul(0.65).add(uDetonationMix.mul(0.65)));
    const colCyan = mix(color(0x38bdf8), color(0xfde68a), uDetonationMix.mul(0.8));
    const colHot = vec3(2.1, 2.3, 2.65);

    const gradCol = mix(colViolet, colCyan, clamp(sideMix.mul(0.75).add(primaryArc.mul(0.4)), float(0.0), float(1.0)));
    const finalCol = mix(gradCol, colHot, smoothstep(float(0.55), float(1.25), primaryArc));

    const energyGain = uAccretionEnergy
      .mul(0.95)
      .add(uIntensity.mul(0.35))
      .mul(float(1.0).sub(uVacuumDip.mul(0.75)));

    return finalCol.mul(totalMask.mul(energyGain));
  });

  const haloOpacityFn = Fn(() => {
    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    const outsideShadow = smoothstep(float(0.255), float(0.31), r);
    const outerFade = smoothstep(float(0.98), float(0.48), r);
    const energyAlpha = clamp(uAccretionEnergy.mul(0.85).add(uIntensity.mul(0.25)), float(0.0), float(1.0));
    return outsideShadow.mul(outerFade).mul(energyAlpha).mul(float(1.0).sub(uVacuumDip.mul(0.7)));
  });

  const haloMaterial = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  haloMaterial.colorNode = haloColorFn();
  haloMaterial.opacityNode = haloOpacityFn();

  const haloMesh = new THREE.Mesh(haloGeometry, haloMaterial);
  haloMesh.name = "GravitationalLensingHalo";
  haloMesh.renderOrder = 3;
  group.add(haloMesh);

  // ---------------------------------------------------------------------------
  // 3. Polar Relativistic Jets (Twin soft Fresnel plasma cones)
  // ---------------------------------------------------------------------------
  // Open-ended flared cylinder: narrow collimated beam near pole (bottomRadius 0.26), flaring outward (topRadius 1.65)
  const jetGeometry = new THREE.CylinderGeometry(1.65, 0.26, 1.0, 32, 16, true);

  const jetColorFn = Fn(() => {
    const uvCoord = uv();
    const axial = uvCoord.y; // 0 at pole, 1 at far tip

    // Soft Fresnel view-angle fade so cylinder silhouette dissolves completely
    const ndotv = abs(dot(normalize(normalView), normalize(positionViewDirection)));
    const softEdge = pow(saturate(ndotv), float(1.85));

    // Smooth entry near pole & long energetic taper toward tip
    const poleFade = smoothstep(float(0.0), float(0.14), axial);
    const tipFade = pow(oneMinus(saturate(axial)), float(1.65));

    // Seamless 3D streaming plasma noise along local cylinder surface
    const streamCoord = vec3(
      positionLocal.x.mul(2.2),
      positionLocal.y.mul(5.5).sub(time.mul(4.2)),
      positionLocal.z.mul(2.2),
    );
    const streamFbm = fbm3D(streamCoord);
    const coreStreak = noise3D(streamCoord.mul(2.1).add(vec3(4.1, 0.0, 7.3)));

    const plasmaDensity = softEdge
      .mul(poleFade)
      .mul(tipFade)
      .mul(float(0.45).add(streamFbm.mul(0.75)))
      .mul(float(0.7).add(coreStreak.mul(0.5)));

    // Subtle violet-cyan relativistic plasma jets (accent, never overpowering the lensing halo)
    const innerBeam = pow(saturate(ndotv), float(5.5)).mul(poleFade).mul(tipFade);
    const sheathColor = mix(color(0x6d28d9), color(0x38bdf8), streamFbm);
    const coreColor = vec3(1.15, 1.45, 1.85);

    const col = sheathColor.mul(plasmaDensity.mul(0.62)).add(coreColor.mul(innerBeam.mul(0.38)));
    return col.mul(uJetStrength);
  });

  const jetOpacityFn = Fn(() => {
    const axial = uv().y;
    const ndotv = abs(dot(normalize(normalView), normalize(positionViewDirection)));
    const softEdge = pow(saturate(ndotv), float(1.7));
    const poleFade = smoothstep(float(0.0), float(0.12), axial);
    const tipFade = pow(oneMinus(saturate(axial)), float(1.5));
    return softEdge.mul(poleFade).mul(tipFade).mul(uJetStrength);
  });

  const jetMaterial = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
  });
  jetMaterial.colorNode = jetColorFn();
  jetMaterial.opacityNode = jetOpacityFn();

  const upperJet = new THREE.Mesh(jetGeometry, jetMaterial);
  upperJet.name = "UpperRelativisticJet";
  upperJet.renderOrder = 4;
  group.add(upperJet);

  const lowerJet = new THREE.Mesh(jetGeometry, jetMaterial);
  lowerJet.name = "LowerRelativisticJet";
  lowerJet.rotation.x = Math.PI;
  lowerJet.renderOrder = 4;
  group.add(lowerJet);

  const update = (state: TimelineState, camera: THREE.Camera): void => {
    uIntensity.value = state.singularityIntensity;
    uAccretionEnergy.value = state.accretionEnergy;
    uCollapsePinch.value = state.collapsePinch;
    uVacuumDip.value = state.vacuumDip;
    uDetonationMix.value = state.u >= 0.76 ? smoothstepJS(0.76, 0.785, state.u) : 0;

    // 1. Scale event horizon sphere (preserve a crisp compressed #000000 silhouette during Vacuum Dip u=0.75)
    const radius = Math.max(0, state.singularityRadius);
    const vacuumSilhouetteFloor =
      state.u < 0.76
        ? 1.15 * state.collapsePinch * (1 - smoothstepJS(0.754, 0.76, state.u))
        : 0;
    const visualRadius = radius > 0.005 ? Math.max(radius, vacuumSilhouetteFloor) : 0;
    coreMesh.visible = visualRadius > 0.005;
    if (coreMesh.visible) {
      coreMesh.scale.setScalar(visualRadius);
    }

    // 2. Billboard gravitational lensing halo toward camera & match inner shadow to event horizon radius
    haloMesh.quaternion.copy(camera.quaternion);
    const haloRadius = Math.max(visualRadius, 0.35 * state.accretionEnergy);
    const haloSpan = (haloRadius / 0.275) * 2.0 * (1 - 0.16 * state.collapsePinch);
    haloMesh.visible = haloSpan > 0.05 && (state.accretionEnergy > 0.01 || state.singularityIntensity > 0.01);
    if (haloMesh.visible) {
      haloMesh.scale.set(haloSpan, haloSpan, 1);
    }

    // 3. Polar relativistic jets: ramp up in Phase 2-3, collapse cleanly at u = 0.75-0.76
    const jetRamp = smoothstepJS(0.2, 0.56, state.u);
    const jetCollapseCutoff = state.u < 0.76 ? 1 - smoothstepJS(0.735, 0.758, state.u) : 0;
    const jetStrength = jetRamp * jetCollapseCutoff * (1 - 0.85 * state.vacuumDip);
    uJetStrength.value = jetStrength;

    const jetsVisible = jetStrength > 0.005 && radius > 0.08;
    upperJet.visible = jetsVisible;
    lowerJet.visible = jetsVisible;

    if (jetsVisible) {
      const jetLength = (7.5 + 9.5 * jetRamp) * (1 - 0.55 * state.collapsePinch);
      const jetWidth = (0.65 + 0.55 * jetRamp) * (1 - 0.45 * state.collapsePinch);
      const poleOffset = radius * 0.72;

      upperJet.scale.set(jetWidth, jetLength, jetWidth);
      upperJet.position.set(0, poleOffset + jetLength * 0.5, 0);

      lowerJet.scale.set(jetWidth, jetLength, jetWidth);
      lowerJet.position.set(0, -(poleOffset + jetLength * 0.5), 0);
    }
  };

  const dispose = (): void => {
    coreGeometry.dispose();
    coreMaterial.dispose();
    haloGeometry.dispose();
    haloMaterial.dispose();
    jetGeometry.dispose();
    jetMaterial.dispose();
  };

  return { group, update, dispose };
}
