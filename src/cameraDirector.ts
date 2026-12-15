import * as THREE from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { TimelineState } from "./timeline";

export type CameraMode = "director" | "orbit";

export interface CameraDirectorHandle {
  getMode: () => CameraMode;
  setMode: (mode: CameraMode) => void;
  onModeChange: (cb: (mode: CameraMode) => void) => () => void;
  update: (state: TimelineState, dt: number) => void;
  dispose: () => void;
}

interface CameraKeyframe {
  u: number;
  position: THREE.Vector3;
  target: THREE.Vector3;
}

/**
 * Choreographed camera keyframes aligned to the 4 singularity phases:
 * - Phase 1 (0.00–0.22): Close hero framing on the Arcane Construct mage & unfolding astrolabe
 * - Phase 2 (0.22–0.62): Low-angle pull-back & crane sweep framing BOTH the 2m mage and the towering black hole at (0, 11.5, 0)
 * - Phase 3 (0.62–0.76): Push-in tension frame focusing into the imploding singularity during Vacuum Dip
 * - Phase 4 (0.76–1.00): Wide cosmic detonation reveal with FOV punch & damped shake
 */
const CAMERA_KEYFRAMES: readonly CameraKeyframe[] = [
  {
    u: 0.0,
    position: new THREE.Vector3(0.0, 3.2, 10.5),
    target: new THREE.Vector3(0.0, 2.2, 0.0),
  },
  {
    u: 0.12,
    position: new THREE.Vector3(3.2, 3.5, 10.0),
    target: new THREE.Vector3(0.0, 2.2, 0.0),
  },
  {
    u: 0.22,
    position: new THREE.Vector3(5.5, 3.8, 9.5),
    target: new THREE.Vector3(0.0, 2.6, 0.0),
  },
  {
    u: 0.36,
    position: new THREE.Vector3(10.0, 4.5, 22.0),
    target: new THREE.Vector3(0.0, 7.2, 0.0),
  },
  {
    u: 0.52,
    position: new THREE.Vector3(0.5, 5.6, 26.0),
    target: new THREE.Vector3(0.0, 7.8, 0.0),
  },
  {
    u: 0.62,
    position: new THREE.Vector3(-8.0, 6.5, 27.0),
    target: new THREE.Vector3(0.0, 8.2, 0.0),
  },
  {
    u: 0.70,
    position: new THREE.Vector3(-5.0, 7.2, 23.0),
    target: new THREE.Vector3(0.0, 9.6, 0.0),
  },
  {
    u: 0.76,
    position: new THREE.Vector3(0.0, 8.2, 21.0),
    target: new THREE.Vector3(0.0, 10.6, 0.0),
  },
  {
    u: 0.84,
    position: new THREE.Vector3(0.0, 8.5, 29.0),
    target: new THREE.Vector3(0.0, 8.2, 0.0),
  },
  {
    u: 1.0,
    position: new THREE.Vector3(12.0, 7.0, 24.0),
    target: new THREE.Vector3(0.0, 7.2, 0.0),
  },
];

/**
 * Maps timeline progress `u` in [0, 1] onto the uniform CatmullRomCurve3 parameter `t`
 * so each phase keyframe is hit at its exact `u` timestamp while preserving C1 spline smoothness.
 */
function mapTimelineUToSplineT(u: number): number {
  const clamped = Math.min(1, Math.max(0, u));
  const lastIdx = CAMERA_KEYFRAMES.length - 1;

  for (let i = 0; i < lastIdx; i++) {
    const a = CAMERA_KEYFRAMES[i];
    const b = CAMERA_KEYFRAMES[i + 1];
    if (clamped <= b.u || i === lastIdx - 1) {
      const span = Math.max(1e-6, b.u - a.u);
      const localT = Math.min(1, Math.max(0, (clamped - a.u) / span));
      return (i + localT) / lastIdx;
    }
  }
  return 1;
}

export function createCameraDirector(
  camera: THREE.PerspectiveCamera,
  domElement: HTMLElement,
): CameraDirectorHandle {
  const positionCurve = new THREE.CatmullRomCurve3(
    CAMERA_KEYFRAMES.map((kf) => kf.position.clone()),
    false,
    "centripetal",
    0.5,
  );
  const targetCurve = new THREE.CatmullRomCurve3(
    CAMERA_KEYFRAMES.map((kf) => kf.target.clone()),
    false,
    "centripetal",
    0.5,
  );

  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.minDistance = 4;
  controls.maxDistance = 65;
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.target.copy(CAMERA_KEYFRAMES[0].target);

  camera.position.copy(CAMERA_KEYFRAMES[0].position);
  camera.lookAt(CAMERA_KEYFRAMES[0].target);

  let mode: CameraMode = "director";
  let blendAlpha = 1;
  const listeners = new Set<(nextMode: CameraMode) => void>();

  const desiredPosition = new THREE.Vector3();
  const desiredTarget = new THREE.Vector3();
  const shakeOffset = new THREE.Vector3();
  const currentTarget = CAMERA_KEYFRAMES[0].target.clone();

  const notifyModeChange = (nextMode: CameraMode): void => {
    for (const cb of listeners) {
      cb(nextMode);
    }
  };

  const setMode = (nextMode: CameraMode): void => {
    if (mode === nextMode) {
      return;
    }
    mode = nextMode;
    if (nextMode === "director") {
      // Smoothly blend back from current orbit pose into the choreographed spline
      blendAlpha = 0;
      currentTarget.copy(controls.target);
    } else {
      controls.target.copy(currentTarget);
      controls.update();
    }
    notifyModeChange(mode);
  };

  const handleControlStart = (): void => {
    if (mode !== "orbit") {
      mode = "orbit";
      notifyModeChange(mode);
    }
  };

  controls.addEventListener("start", handleControlStart);

  const update = (state: TimelineState, dt: number): void => {
    if (mode === "orbit") {
      // Gently relax FOV back to 48 in orbit mode while keeping user pointer control supreme
      const orbitFov = 48;
      if (Math.abs(camera.fov - orbitFov) > 0.01) {
        const k = dt > 0 ? Math.min(1, dt * 6) : 1;
        camera.fov = THREE.MathUtils.lerp(camera.fov, orbitFov, k);
        camera.updateProjectionMatrix();
      }
      controls.update();
      return;
    }

    const splineT = mapTimelineUToSplineT(state.u);
    positionCurve.getPoint(splineT, desiredPosition);
    targetCurve.getPoint(splineT, desiredTarget);

    // Deterministic multi-frequency camera shake driven by state.cameraShake & state.u
    if (state.cameraShake > 0.0005) {
      const amp = state.cameraShake * 0.65;
      const phase = state.u * 180;
      shakeOffset.set(
        (Math.sin(phase * 1.37) + 0.5 * Math.cos(phase * 2.91)) * amp,
        (Math.cos(phase * 1.73) + 0.5 * Math.sin(phase * 3.17)) * amp * 0.78,
        Math.sin(phase * 2.13) * amp * 0.4,
      );
      desiredPosition.add(shakeOffset);
      desiredTarget.addScaledVector(shakeOffset, 0.35);
    }

    if (dt <= 0 || blendAlpha >= 0.999) {
      blendAlpha = 1;
      camera.position.copy(desiredPosition);
      currentTarget.copy(desiredTarget);
    } else {
      blendAlpha = Math.min(1, blendAlpha + dt * 2.4);
      const smoothK = 1 - Math.exp(-dt * 8.5);
      camera.position.lerp(desiredPosition, smoothK);
      currentTarget.lerp(desiredTarget, smoothK);
    }

    controls.target.copy(currentTarget);
    camera.lookAt(currentTarget);

    if (Math.abs(camera.fov - state.cameraFov) > 0.01) {
      camera.fov = state.cameraFov;
      camera.updateProjectionMatrix();
    }
  };

  const onModeChange = (cb: (nextMode: CameraMode) => void): (() => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  };

  const dispose = (): void => {
    controls.removeEventListener("start", handleControlStart);
    controls.dispose();
    listeners.clear();
  };

  return {
    getMode: () => mode,
    setMode,
    onModeChange,
    update,
    dispose,
  };
}
