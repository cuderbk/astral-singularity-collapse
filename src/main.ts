import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  TOTAL_DURATION,
  evaluateMonolithTransform,
  evaluateTimeline,
  type PhaseNumber,
  type TimelineState,
  type Vec3Tuple,
} from "./timeline";
import { createCosmicSkyDome } from "./vfx/skyDomeShader";
import { createSingularityCore } from "./vfx/singularityShader";
import { createAccretionDisk } from "./vfx/accretionDiskShader";
import { createArcaneRuneCircle } from "./vfx/arcaneRuneShader";
import { createShockwaveSystem } from "./vfx/shockwaveShader";
import { createParticleSystem, type ParticleMode } from "./vfx/particleSystem";
import { createPostProcessing } from "./postprocessing";
import { createCameraDirector, type CameraMode } from "./cameraDirector";
import { createHUD } from "./ui";

const SINGULARITY_CENTER = new THREE.Vector3(0, 11.5, 0);

const PHASE_JUMP_U: Record<PhaseNumber, number> = {
  1: 0.04,
  2: 0.34,
  3: 0.68,
  4: 0.78,
};

interface AppTelemetry {
  u: number;
  phase: PhaseNumber;
  phaseName: string;
  backend: "WebGPU" | "WebGL2 Fallback";
  particleCount: number;
  particleMode: ParticleMode;
  fps: number;
  paused: boolean;
  slowMo: boolean;
  cameraMode: CameraMode;
}

interface AppDebugHandle {
  seek: (u: number) => void;
  setPaused: (paused: boolean) => void;
  setCameraMode: (mode: CameraMode) => void;
  getTelemetry: () => AppTelemetry;
}

declare global {
  interface Window {
    __APP__?: AppDebugHandle;
  }
}

interface MonolithRecord {
  node: THREE.Object3D;
  basePos: Vec3Tuple;
  baseRot: THREE.Euler;
}

interface MageRig {
  root: THREE.Object3D | null;
  rootBaseY: number;
  pauldronL: THREE.Object3D | null;
  pauldronLBasePos: THREE.Vector3;
  pauldronR: THREE.Object3D | null;
  pauldronRBasePos: THREE.Vector3;
  collarRing: THREE.Object3D | null;
  collarBaseY: number;
  focusCrystal: THREE.Object3D | null;
  focusBasePos: THREE.Vector3;
  astrolabeRings: Array<{
    node: THREE.Object3D;
    baseScale: THREE.Vector3;
    baseRot: THREE.Euler;
  }>;
}

function parseQueryParams(): {
  forceWebGL: boolean;
  initialU: number;
  initialPaused: boolean;
} {
  const params = new URLSearchParams(window.location.search);
  const forceWebGL = params.get("forceWebGL") === "1";
  const rawU = params.get("u");
  const parsedU = rawU !== null ? Number.parseFloat(rawU) : 0;
  const initialU = Number.isFinite(parsedU) ? Math.min(1, Math.max(0, parsedU)) : 0;
  const initialPaused = params.get("paused") === "1";
  return { forceWebGL, initialU, initialPaused };
}

/**
 * Generates a dark-cosmic procedural IBL environment using `PMREMGenerator.fromScene`
 * without deprecated `CubeUVReflectionMapping`, then disposes the temporary scene and generator.
 */
function buildCosmicEnvironment(renderer: THREE.WebGPURenderer): THREE.RenderTarget {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x040510);

  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];

  const addPanel = (
    colorHex: number,
    intensity: number,
    pos: Vec3Tuple,
    size: [number, number],
  ): void => {
    const geo = new THREE.PlaneGeometry(size[0], size[1]);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
    disposableGeos.push(geo);
    disposableMats.push(mat);
  };

  // Zenith violet-indigo nebula glow
  addPanel(0x5b21b6, 2.2, [0, 14, 0], [18, 18]);
  // Horizon cyan-indigo accent strips for crisp obsidian reflections
  addPanel(0x0ea5e9, 1.8, [15, 6, 8], [12, 5]);
  addPanel(0x6d28d9, 1.9, [-14, 7, -10], [14, 6]);
  // Subtle warm astral gold specular glint
  addPanel(0xfbbf24, 1.4, [4, 9, -15], [6, 4]);
  // Deep void floor bounce
  addPanel(0x090b1d, 0.7, [0, -12, 0], [24, 24]);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();

  for (const geo of disposableGeos) {
    geo.dispose();
  }
  for (const mat of disposableMats) {
    mat.dispose();
  }

  return envRT;
}

function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry?.dispose();
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of materials) {
        if (!mat) continue;
        for (const value of Object.values(mat)) {
          if (value instanceof THREE.Texture) {
            value.dispose();
          }
        }
        mat.dispose();
      }
    }
  });
}

async function bootstrap(): Promise<void> {
  const appContainer = document.getElementById("app") ?? document.body;
  const { forceWebGL, initialU, initialPaused } = parseQueryParams();

  // 1. Renderer lifecycle: construct -> await init() BEFORE compute/backend checks
  const renderer = new THREE.WebGPURenderer({
    antialias: true,
    forceWebGL,
  });
  await renderer.init();

  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  appContainer.appendChild(renderer.domElement);

  const isWebGPU =
    (renderer.backend as { isWebGPUBackend?: boolean } | undefined)?.isWebGPUBackend === true;
  const backendLabel: "WebGPU" | "WebGL2 Fallback" = isWebGPU ? "WebGPU" : "WebGL2 Fallback";

  // 2. Scene, Camera, Procedural IBL & Dynamic Lighting
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x030208);

  const envRT = buildCosmicEnvironment(renderer);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.85;

  const camera = new THREE.PerspectiveCamera(
    45,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.1,
    500,
  );

  const BASE_KEY_INTENSITY = 1.35;
  const BASE_RIM_INTENSITY = 0.68;
  const BASE_HEMI_INTENSITY = 0.45;
  const BASE_ENV_INTENSITY = 0.85;

  const keyLight = new THREE.DirectionalLight(0xc4b5fd, BASE_KEY_INTENSITY);
  keyLight.position.set(14, 24, 18);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 2;
  keyLight.shadow.camera.far = 70;
  keyLight.shadow.camera.left = -22;
  keyLight.shadow.camera.right = 22;
  keyLight.shadow.camera.top = 22;
  keyLight.shadow.camera.bottom = -22;
  keyLight.shadow.bias = -0.0005;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x38bdf8, BASE_RIM_INTENSITY);
  rimLight.position.set(-16, 10, -18);
  scene.add(rimLight);

  const hemiLight = new THREE.HemisphereLight(0x2e1f5e, 0x05030d, BASE_HEMI_INTENSITY);
  scene.add(hemiLight);

  // Dynamic Singularity PointLight for live glossy obsidian floor specular reflections
  const singularityLight = new THREE.PointLight(0x8b5cf6, 40, 80, 2);
  singularityLight.position.copy(SINGULARITY_CENTER);
  scene.add(singularityLight);

  // 3. Load Sanctuary & Arcane Construct Mage GLBs
  const gltfLoader = new GLTFLoader();
  const baseUrl =
    (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
  const assetUrl = (file: string): string =>
    `${baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`}assets/${file}`;

  const [sanctuaryGltf, mageGltf] = await Promise.all([
    gltfLoader.loadAsync(assetUrl("sanctuary.glb")),
    gltfLoader.loadAsync(assetUrl("mage_astrolabe.glb")),
  ]);

  const sanctuaryScene = sanctuaryGltf.scene;
  const mageScene = mageGltf.scene;
  scene.add(sanctuaryScene);
  scene.add(mageScene);

  sanctuaryScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.receiveShadow = true;
      obj.castShadow = obj.name !== "Sanctuary_Platform";
    }
  });

  mageScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  // Cache Monolith_00..Monolith_19 rest transforms
  const monoliths: MonolithRecord[] = [];
  for (let i = 0; i < 20; i++) {
    const name = `Monolith_${String(i).padStart(2, "0")}`;
    const node = sanctuaryScene.getObjectByName(name);
    if (node) {
      monoliths.push({
        node,
        basePos: [node.position.x, node.position.y, node.position.z],
        baseRot: node.rotation.clone(),
      });
    }
  }

  // Cache Mage & Astrolabe rig nodes
  const mageRoot = mageScene.getObjectByName("Mage_Root") ?? null;
  const pauldronL = mageScene.getObjectByName("Mage_Pauldron_L") ?? null;
  const pauldronR = mageScene.getObjectByName("Mage_Pauldron_R") ?? null;
  const collarRing = mageScene.getObjectByName("Mage_CollarRing") ?? null;
  const focusCrystal = mageScene.getObjectByName("Mage_FocusCrystal") ?? null;

  const astrolabeRings: MageRig["astrolabeRings"] = [];
  for (let i = 0; i < 4; i++) {
    const ring = mageScene.getObjectByName(`Astrolabe_Ring_${i}`);
    if (ring) {
      astrolabeRings.push({
        node: ring,
        baseScale: ring.scale.clone(),
        baseRot: ring.rotation.clone(),
      });
    }
  }

  const mageRig: MageRig = {
    root: mageRoot,
    rootBaseY: mageRoot ? mageRoot.position.y : 0,
    pauldronL,
    pauldronLBasePos: pauldronL ? pauldronL.position.clone() : new THREE.Vector3(),
    pauldronR,
    pauldronRBasePos: pauldronR ? pauldronR.position.clone() : new THREE.Vector3(),
    collarRing,
    collarBaseY: collarRing ? collarRing.position.y : 0,
    focusCrystal,
    focusBasePos: focusCrystal ? focusCrystal.position.clone() : new THREE.Vector3(),
    astrolabeRings,
  };

  // 4. Mount all VFX handles (particle system AFTER renderer.init())
  const skyDome = createCosmicSkyDome();
  scene.add(skyDome.mesh);

  const singularityCore = createSingularityCore(SINGULARITY_CENTER);
  scene.add(singularityCore.group);

  const accretionDisk = createAccretionDisk(SINGULARITY_CENTER);
  scene.add(accretionDisk.group);

  const arcaneRunes = createArcaneRuneCircle();
  scene.add(arcaneRunes.mesh);

  const shockwaves = createShockwaveSystem(SINGULARITY_CENTER);
  scene.add(shockwaves.group);

  const particles = createParticleSystem(renderer, SINGULARITY_CENTER);
  scene.add(particles.object);

  // 5. Post-Processing, Camera Director & HUD
  const postProcessing = createPostProcessing(renderer, scene, camera);
  const cameraDirector = createCameraDirector(camera, renderer.domElement);

  let timelineU = initialU;
  let paused = initialPaused;
  let slowMo = false;
  let astrolabeSpinPhase = initialU * 18.0;
  let smoothedFps = 60;
  let currentState: TimelineState = evaluateTimeline(timelineU);

  const updateMageAndMonoliths = (state: TimelineState, spinPhase: number): void => {
    // Drive levitating monoliths
    const count = Math.max(1, monoliths.length);
    for (let i = 0; i < monoliths.length; i++) {
      const m = monoliths[i];
      const { offset, rot } = evaluateMonolithTransform(i, count, state.u, m.basePos);
      m.node.position.set(
        m.basePos[0] + offset[0],
        m.basePos[1] + offset[1],
        m.basePos[2] + offset[2],
      );
      m.node.rotation.set(
        m.baseRot.x + rot[0],
        m.baseRot.y + rot[1],
        m.baseRot.z + rot[2],
      );
    }

    // Drive Arcane Construct Mage hover & articulated floating parts
    if (mageRig.root) {
      mageRig.root.position.y = mageRig.rootBaseY + state.mageHoverY;
    }

    const unfold = state.astrolabeUnfold;
    const hoverFloat = Math.sin(spinPhase * 0.7) * 0.04;

    if (mageRig.pauldronL) {
      mageRig.pauldronL.position.set(
        mageRig.pauldronLBasePos.x - unfold * 0.14,
        mageRig.pauldronLBasePos.y + unfold * 0.1 + hoverFloat,
        mageRig.pauldronLBasePos.z,
      );
      mageRig.pauldronL.rotation.z = unfold * 0.28;
    }

    if (mageRig.pauldronR) {
      mageRig.pauldronR.position.set(
        mageRig.pauldronRBasePos.x + unfold * 0.14,
        mageRig.pauldronRBasePos.y + unfold * 0.1 - hoverFloat,
        mageRig.pauldronRBasePos.z,
      );
      mageRig.pauldronR.rotation.z = -unfold * 0.28;
    }

    if (mageRig.collarRing) {
      mageRig.collarRing.position.y = mageRig.collarBaseY + unfold * 0.06;
      mageRig.collarRing.rotation.y = spinPhase * 0.45;
    }

    if (mageRig.focusCrystal) {
      const orbitAngle = spinPhase * 0.9;
      const orbitR = 0.06 + unfold * 0.16;
      mageRig.focusCrystal.position.set(
        mageRig.focusBasePos.x + Math.cos(orbitAngle) * orbitR,
        mageRig.focusBasePos.y + unfold * 0.22 + Math.sin(spinPhase * 1.3) * 0.06,
        mageRig.focusBasePos.z + Math.sin(orbitAngle) * orbitR,
      );
      mageRig.focusCrystal.rotation.set(spinPhase * 0.6, spinPhase * 1.2, spinPhase * 0.35);
    }

    // Drive 4 concentric Astrolabe rings unfolding + multi-axis gimbal spin
    for (let i = 0; i < mageRig.astrolabeRings.length; i++) {
      const ring = mageRig.astrolabeRings[i];
      const scaleFactor = THREE.MathUtils.lerp(0.38, 1.0 + i * 0.08, unfold);
      ring.node.scale.set(
        ring.baseScale.x * scaleFactor,
        ring.baseScale.y * scaleFactor,
        ring.baseScale.z * scaleFactor,
      );

      const dir = i % 2 === 0 ? 1 : -1;
      const speedMul = 0.65 + i * 0.32;
      ring.node.rotation.set(
        ring.baseRot.x + spinPhase * speedMul * 0.45 * dir + unfold * (0.25 + i * 0.15),
        ring.baseRot.y + spinPhase * speedMul * 0.85 * dir,
        ring.baseRot.z + Math.sin(spinPhase * 0.5 + i * 1.1) * 0.35 * unfold,
      );
    }
  };

  const applyFrameState = (state: TimelineState, simDt: number, cameraDt: number): void => {
    currentState = state;

    // Modulate scene IBL & key/rim lights for Vacuum Dip contrast
    const ibl = state.iblMultiplier;
    scene.environmentIntensity = BASE_ENV_INTENSITY * ibl;
    keyLight.intensity = BASE_KEY_INTENSITY * ibl;
    rimLight.intensity = BASE_RIM_INTENSITY * ibl;
    hemiLight.intensity = BASE_HEMI_INTENSITY * ibl;

    // Dynamic Singularity PointLight
    singularityLight.color.setRGB(
      state.singularityLightColor[0],
      state.singularityLightColor[1],
      state.singularityLightColor[2],
    );
    singularityLight.intensity = state.singularityLightIntensity;

    // Camera director updates BEFORE camera-dependent VFX (billboard lensing halo & Doppler disk)
    cameraDirector.update(state, cameraDt);

    // Update meshes & VFX
    updateMageAndMonoliths(state, astrolabeSpinPhase);
    skyDome.update(state);
    singularityCore.update(state, camera);
    accretionDisk.update(state, camera);
    arcaneRunes.update(state);
    shockwaves.update(state);
    particles.update(state, simDt);

    // Post-processing uniforms (chromatic aberration spike + subtle detonation bloom lift)
    postProcessing.setChromaticAberration(state.chromaticAberration);
    const baseBloom = isWebGPU ? 1.15 : 0.65;
    const bloomBoost = state.chromaticAberration * (isWebGPU ? 0.35 : 0.2);
    postProcessing.setBloomStrength(baseBloom + bloomBoost);
  };

  const seekTo = (rawU: number): void => {
    timelineU = Math.min(1, Math.max(0, Number.isFinite(rawU) ? rawU : 0));
    astrolabeSpinPhase = timelineU * 18.0;
    const state = evaluateTimeline(timelineU);
    particles.seek(state);
    applyFrameState(state, 0, 0);
  };

  const getTelemetry = (): AppTelemetry => ({
    u: timelineU,
    phase: currentState.phase,
    phaseName: currentState.phaseName,
    backend: backendLabel,
    particleCount: particles.count,
    particleMode: particles.mode,
    fps: smoothedFps,
    paused,
    slowMo,
    cameraMode: cameraDirector.getMode(),
  });

  const hud = createHUD(appContainer, {
    onCast: () => {
      paused = false;
      seekTo(0);
    },
    onTogglePlay: () => {
      paused = !paused;
    },
    onScrub: (u) => {
      seekTo(u);
    },
    onJumpPhase: (phase) => {
      seekTo(PHASE_JUMP_U[phase]);
    },
    onToggleSlowMo: () => {
      slowMo = !slowMo;
    },
    onToggleCameraMode: () => {
      const next: CameraMode = cameraDirector.getMode() === "director" ? "orbit" : "director";
      cameraDirector.setMode(next);
    },
  });

  // Expose debug handle for automated multi-phase browser inspection
  window.__APP__ = {
    seek: (u: number) => {
      seekTo(u);
      postProcessing.render();
      hud.update({
        fps: smoothedFps,
        backend: backendLabel,
        particleCount: particles.count,
        u: timelineU,
        phase: currentState.phase,
        phaseName: currentState.phaseName,
        playing: !paused,
        slowMo,
        cameraMode: cameraDirector.getMode(),
      });
    },
    setPaused: (nextPaused: boolean) => {
      paused = Boolean(nextPaused);
    },
    setCameraMode: (mode: CameraMode) => {
      cameraDirector.setMode(mode);
      cameraDirector.update(currentState, 0);
    },
    getTelemetry,
  };

  // Apply initial state before precompiling shaders
  seekTo(initialU);

  // 6. Compile pipelines asynchronously before starting the animation loop
  await renderer.compileAsync(scene, camera);

  // 7. Animation Loop driven by THREE.Timer connected to document
  const timer = new THREE.Timer();
  timer.connect(document);

  let hudAccum = 0;

  const updateHudNow = (): void => {
    hud.update({
      fps: smoothedFps,
      backend: backendLabel,
      particleCount: particles.count,
      u: timelineU,
      phase: currentState.phase,
      phaseName: currentState.phaseName,
      playing: !paused,
      slowMo,
      cameraMode: cameraDirector.getMode(),
    });
  };
  updateHudNow();

  renderer.setAnimationLoop((timestamp: number) => {
    timer.update(timestamp);
    const rawDt = Math.min(timer.getDelta(), 0.1);

    if (rawDt > 0.0001) {
      const instFps = 1 / rawDt;
      smoothedFps = smoothedFps * 0.9 + Math.min(240, instFps) * 0.1;
    }

    const timeScale = slowMo ? 0.25 : 1.0;
    const simDt = paused ? 0 : rawDt * timeScale;

    if (!paused) {
      timelineU += simDt / TOTAL_DURATION;
      if (timelineU >= 1.0) {
        timelineU %= 1.0;
        astrolabeSpinPhase = timelineU * 18.0;
        const wrappedState = evaluateTimeline(timelineU);
        particles.seek(wrappedState);
      } else {
        astrolabeSpinPhase += simDt * currentState.astrolabeSpeed;
      }
    }

    const state = evaluateTimeline(timelineU);
    applyFrameState(state, simDt, rawDt);
    postProcessing.render();

    hudAccum += rawDt;
    if (hudAccum >= 0.05) {
      hudAccum = 0;
      updateHudNow();
    }
  });

  // 8. Responsive resize & explicit GPU disposal on teardown
  const handleResize = (): void => {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
  };
  window.addEventListener("resize", handleResize);

  const handleBeforeUnload = (): void => {
    renderer.setAnimationLoop(null);
    window.removeEventListener("resize", handleResize);
    window.removeEventListener("beforeunload", handleBeforeUnload);
    timer.disconnect();
    timer.dispose();
    hud.dispose();
    cameraDirector.dispose();
    postProcessing.dispose();
    particles.dispose();
    shockwaves.dispose();
    arcaneRunes.dispose();
    accretionDisk.dispose();
    singularityCore.dispose();
    skyDome.dispose();
    disposeObjectTree(sanctuaryScene);
    disposeObjectTree(mageScene);
    envRT.dispose();
    renderer.dispose();
    delete window.__APP__;
  };
  window.addEventListener("beforeunload", handleBeforeUnload);
}

bootstrap().catch((err) => {
  console.error("[Astral Singularity Collapse] Failed to initialize:", err);
});
