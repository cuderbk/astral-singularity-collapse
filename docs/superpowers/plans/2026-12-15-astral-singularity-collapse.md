# Astral Singularity Collapse Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an interactive, massive-scale 3D character skill showcase ("Astral Singularity Collapse") exercising headless Blender 5.3.0 procedural modeling + packed ORM glTF export and Three.js r187 WebGPU/TSL shaders, compute particles, and selective HDR bloom, followed by a domain knowledge vault gap audit.

**Architecture:** Headless Blender 5.3.0 Python (`bpy.data` + `bmesh` + NumPy texture synthesis) generates the stylized geometric Arcane Construct mage, 4-ring ornate astrolabe, fractured obsidian sanctuary, and 20 modular monoliths as Y-up GLB files with real packed ORM PBR textures. A Vite + TypeScript app runs Three.js `0.187.0` on `WebGPURenderer` (with WebGL2 fallback), driving a deterministic 4-phase timeline (`12.0s`, `u ∈ [0, 1]`), custom TSL black-hole/sky/rune/shockwave shaders, 60k hybrid WebGPU compute particles (25k analytical WebGL2 fallback), `RenderPipeline` selective HDR bloom + detonation chromatic aberration, and a choreographed Director Camera with free-orbit override.

**Tech Stack:** Blender 5.3.0 (Python, `bpy.data`, `bmesh`, NumPy), glTF 2.0 (`.glb`, packed ORM), Node 26 + pnpm 12, Vite, TypeScript, Vitest, Three.js `0.187.0` (`three/webgpu`, `three/tsl`, `three/addons/`).

**Spec:** `C:\void\research\astral-singularity-collapse\docs\superpowers\specs\2026-12-15-astral-singularity-collapse-design.md`

## Global Constraints

- Workspace root: `C:\void\research\astral-singularity-collapse`.
- Blender binary: `"C:\Program Files\Blender Foundation\Blender 5.3\blender.exe"` run headlessly (`--background --python`).
- Blender coordinate/unit contract: `METRIC`, `scale_length = 1.0`, applied `(1.0, 1.0, 1.0)` scale, hero forward `-Y`, ground contact `Z = 0`, `bm.free()` in `try...finally`, `bpy.data.orphans_purge(do_recursive=True)`.
- Blender `glTF Material Output` invariant: programmatically create a `ShaderNodeTree` named `"glTF Material Output"` with a float `"Occlusion"` input socket (`node_tree.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")`) and attach via `ShaderNodeGroup`.
- Three.js version pin: `three@0.187.0`. Zero deprecated APIs: no `Clock` (use `THREE.Timer`), no `PostProcessing` (use `THREE.RenderPipeline`), no `ShaderMaterial` on `WebGPURenderer` (use TSL NodeMaterials), no `PCFSoftShadowMap` (use `THREE.PCFShadowMap`), no `CubeUVReflectionMapping`.
- Tone mapping & color management: `THREE.AgXToneMapping`, DPR capped at `Math.min(window.devicePixelRatio, 2)`, `await renderer.init()` before backend checks, `await renderer.compileAsync(scene, camera)` before loop start, explicit GPU disposal on teardown.
- Mandatory Visual Verification Gates: inspect headless Blender renders (`preview_sanctuary.png`, `preview_mage.png`) before Three.js wiring, and inspect automated browser screenshots at `u = 0.15, 0.45, 0.75, 0.85` before claiming completion.

## Review Focus

- **Backward scrubbing across detonation (`u = 0.76`) or vacuum dip (`u = 0.74–0.76`):** Timeline evaluation must be purely functional so chromatic aberration, IBL intensity, FOV, monolith positions, and particle seek state never stick when scrubbing backward (pinned in Task 2 & Task 5).
- **WebGL2 fallback safety:** When `renderer.backend.isWebGPUBackend === false` (or `?forceWebGL=1`), the app must skip `renderer.compute()`, use the 25k analytical TSL particle path, and gracefully bypass MRT if unsupported (pinned in Task 5 & Task 6).
- **Blender glTF ORM occlusion packing:** Exported GLB JSON must contain `occlusionTexture` and `metallicRoughnessTexture` referencing the packed ORM image (pinned by GLB inspection in Task 1).
- **Director Camera vs. OrbitControls handoff:** Dragging with mouse/pointer must immediately yield control to `OrbitControls` without camera fighting, while clicking "Director Cam" blends cleanly back (pinned in Task 6).
- **Sky contrast vs. pitch-black event horizon:** The `#000000` event horizon must cut cleanly against the `#050714`–`#0d1326` Cosmic Sky Dome with no pure-black background bleed (pinned by `u = 0.45` and `u = 0.75` visual gate in Task 7).

---

### Task 1: Headless Blender 5.3.0 Asset Pipeline, Packed ORM Textures & Pre-Export Visual Gate

**Files:**
- Create: `blender/build_assets.py`
- Create: `blender/verify_glb.mjs`
- Output: `blender/astral_singularity_assets.blend`
- Output: `blender/preview_sanctuary.png`, `blender/preview_mage.png`
- Output: `public/assets/sanctuary.glb`, `public/assets/mage_astrolabe.glb`

**Interfaces:**
- Produces `public/assets/sanctuary.glb` containing named nodes: `Sanctuary_Platform` (radius ~14 m, `y = 0`) and `Monolith_00`..`Monolith_19` (20 modular jagged obsidian pillars at radius `8–13 m`, heights `2.5–7.0 m`, local origins at floor contact).
- Produces `public/assets/mage_astrolabe.glb` containing named nodes: `Mage_Root`, `Mage_Body`, `Mage_Hood`, `Mage_CoreEye`, `Mage_Pauldron_L`, `Mage_Pauldron_R`, `Mage_CollarRing`, `Mage_FocusCrystal`, and `Astrolabe_Ring_0`..`Astrolabe_Ring_3` (radii `1.8 m` to `4.2 m`).

- [ ] **Step 1: Write `blender/verify_glb.mjs` GLB structure and ORM assertion script**
  Parse the JSON chunk of both `.glb` files and assert:
  - Both files exist and are non-empty (`> 20 KB`).
  - `sanctuary.glb` contains `Sanctuary_Platform` and `Monolith_00` through `Monolith_19`.
  - `mage_astrolabe.glb` contains `Mage_Root`, `Mage_CoreEye`, `Mage_FocusCrystal`, and `Astrolabe_Ring_0` through `Astrolabe_Ring_3`.
  - At least one material in `sanctuary.glb` defines `occlusionTexture`, `pbrMetallicRoughness.metallicRoughnessTexture`, `normalTexture`, and `emissiveTexture`.

- [ ] **Step 2: Implement `blender/build_assets.py` headless Blender 5.3.0 generator**
  - Clear scene cleanly via `bpy.data` + `bpy.data.orphans_purge(do_recursive=True)`; set `METRIC` / `scale_length = 1.0`.
  - Implement `ensure_gltf_material_output_group()` creating `ShaderNodeTree("glTF Material Output")` with float input `"Occlusion"` via `node_tree.interface.new_socket(...)`.
  - Implement NumPy procedural 1024x1024 texture synthesizers packed into `bpy.data.images`:
    - Obsidian set: Base Color (`#0d1017` + subtle mineral noise), packed ORM (`R` = crevice AO, `G` = roughness `0.25–0.55`, `B` = metallic micro-flecks), tangent-space Normal map, golden fracture Emissive map.
    - Celestial Gold set: Base Color (`#ffbe55`–`#fff0b3`), packed ORM (`G` = brushed roughness `0.18–0.32`, `B` = metallic `0.90`), Normal map, rune Emissive map.
    - Void Mantle set: Deep matte-satin obsidian (`#07090f`) + glowing cyan-gold core eye emissive material.
  - Build procedural `bmesh` meshes with deterministic UVs and beveled hard-surface silhouettes (every `bm` freed in `try...finally`):
    - Fractured octagonal/circular stepped `Sanctuary_Platform` (radius 14 m) with recessed golden inlay channels.
    - 20 distinct beveled/faceted `Monolith_00`..`Monolith_19` obsidian pillars around radius 8–13 m.
    - Stylized Geometric Arcane Construct (`Journey`/`Monument Valley` aesthetic): sharp beveled cloak monolith body, minimal dark-void faceted hood with recessed glowing `Mage_CoreEye`, detached floating `Mage_Pauldron_L`/`R`, floating `Mage_CollarRing`, and octahedron `Mage_FocusCrystal`.
    - 4 concentric ornate `Astrolabe_Ring_0`..`Astrolabe_Ring_3` with engraved ticks, beveled spokes, and orbital nodes.
  - Save `blender/astral_singularity_assets.blend`.
  - Export `public/assets/sanctuary.glb` and `public/assets/mage_astrolabe.glb` using the verified Blender 5.3.0 `bpy.ops.export_scene.gltf` contract (`export_format="GLB"`, `export_yup=True`, `export_apply=True`, `export_gn_mesh=True`, `export_materials="EXPORT"`, `export_lights=False`, `export_cameras=False`).
  - Configure temporary preview lighting + camera (not exported to GLB) and render `blender/preview_sanctuary.png` (wide shot) and `blender/preview_mage.png` (close-up of construct + astrolabe) using `BLENDER_EEVEE` (with `CYCLES` CPU fallback if headless GPU context is unavailable).

- [ ] **Step 3: Run Blender headless build and GLB verification**
  - Run: `"C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python blender/build_assets.py`
  - Run: `node blender/verify_glb.mjs`
  - Expected: Exit code 0, all node names and ORM texture slots verified.

- [ ] **Step 4: Blender Pre-Export Visual Gate**
  - Inspect `blender/preview_sanctuary.png` and `blender/preview_mage.png` via `read_file`.
  - Verify geometric construct silhouette (sharp beveled forms, no primitive look), astrolabe ring spacing, monolith distribution, and PBR/emissive readability. Iterate on `blender/build_assets.py` if proportions or shading look weak.

---

### Task 2: Vite + TypeScript + Three.js r187 Scaffold & Deterministic 4-Phase Timeline (`timeline.ts`)

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/style.css`
- Create: `src/timeline.ts`
- Test: `tests/timeline.test.ts`

**Interfaces:**
- Produces `TOTAL_DURATION = 12.0`, `PHASE_RANGES` (`anticipation: [0, 0.22]`, `buildup: [0.22, 0.62]`, `collapse: [0.62, 0.76]`, `detonation: [0.76, 1.0]`).
- Produces `evaluateTimeline(u: number): TimelineState` returning:
  - `u`, `phase: 1 | 2 | 3 | 4`, `phaseName: string`
  - `mageHoverY: number`, `astrolabeUnfold: number`, `astrolabeSpeed: number`, `runeReveal: number`
  - `singularityRadius: number`, `singularityIntensity: number`, `accretionEnergy: number`, `collapsePinch: number`
  - `vacuumDip: number` (`0` normally, peaks near `1.0` in `u ∈ [0.74, 0.76]`)
  - `iblMultiplier: number` (drops toward `0.04` during vacuum dip, recovers after `0.76`)
  - `chromaticAberration: number` (spikes sharply at `u = 0.76`, decays cleanly to `0` by `u = 0.84`, `0` for `u < 0.76`)
  - `cameraFov: number` (`45°` baseline -> `58°` punch at `u = 0.76` -> settles to `48°`)
  - `cameraShake: number` (damped impulse starting at `u = 0.76`)
  - `shockwaveProgress: number` (`0` for `u < 0.76`, `0 -> 1` across `0.76 – 0.96`)
  - `singularityLightColor: [number, number, number]` and `singularityLightIntensity: number` (tracks violet -> cyan-white -> vacuum dip -> golden blast)
- Produces `evaluateMonolithTransform(index: number, count: number, u: number, basePos: [number, number, number]): { offset: [number, number, number]; rot: [number, number, number] }`

- [ ] **Step 1: Initialize project & install dependencies**
  - Create `package.json` with `three@0.187.0`, `vite`, `typescript`, `vitest`, `@types/three` (if compatible, or `three@0.187.0` built-in/custom shim if needed — verify `three@0.187.0` TypeScript types).
  - Run `pnpm install` (with `BypassSandbox: true` per Windows pnpm rule).

- [ ] **Step 2: Write failing unit tests in `tests/timeline.test.ts`**
  - Assert phase boundaries at `u = 0.0, 0.15, 0.45, 0.70, 0.75, 0.76, 0.85, 1.0`.
  - Assert **Vacuum Dip** at `u = 0.75`: `iblMultiplier < 0.15` and `vacuumDip > 0.8`.
  - Assert **Detonation Impact** at `u = 0.765`: `chromaticAberration > 0.5`, `cameraFov > 54`, `cameraShake > 0.5`, `shockwaveProgress > 0`.
  - Assert **Backward scrub purity**: calling `evaluateTimeline(0.85)` then `evaluateTimeline(0.15)` returns identical output to a fresh `evaluateTimeline(0.15)` (`chromaticAberration === 0`, `shockwaveProgress === 0`, `iblMultiplier === 1.0`).
  - Assert **Monolith recovery**: `evaluateMonolithTransform(..., 0.0)` and `evaluateMonolithTransform(..., 1.0)` return near-zero offset (`< 0.01`).

- [ ] **Step 3: Run `pnpm test` to verify tests fail**
  - Expected: FAIL (`src/timeline.ts` not found).

- [ ] **Step 4: Implement `src/timeline.ts`**
  - Implement smooth hermite/quintic easing curves for all 4 phases, deterministic monolith helical lift/spiral/collapse/recovery, vacuum dip, FOV punch (`45 -> 58 -> 48`), chromatic aberration decay, and dynamic singularity light color/intensity.

- [ ] **Step 5: Run `pnpm test` and `npx tsc --noEmit`**
  - Expected: All timeline tests PASS and TypeScript compiles cleanly.

---

### Task 3: TSL Noise Core, Cosmic Sky Dome & True Black Hole Optics (`skyDomeShader.ts`, `singularityShader.ts`, `accretionDiskShader.ts`)

**Files:**
- Create: `src/vfx/tslNoise.ts`
- Create: `src/vfx/skyDomeShader.ts`
- Create: `src/vfx/singularityShader.ts`
- Create: `src/vfx/accretionDiskShader.ts`

**Interfaces:**
- `tslNoise.ts` produces TSL `Fn` helpers: `hash31`, `noise3D`, `fbm3D`, `curlNoise3D` (strictly TSL-native, zero `wgslFn`/`glslFn` so both WebGPU and WebGL2 compile).
- `skyDomeShader.ts` produces `createCosmicSkyDome(): { mesh: THREE.Mesh; update: (state: TimelineState) => void; dispose: () => void }`.
- `singularityShader.ts` produces `createSingularityCore(center: THREE.Vector3): { group: THREE.Group; update: (state: TimelineState, camera: THREE.Camera) => void; dispose: () => void }`.
- `accretionDiskShader.ts` produces `createAccretionDisk(center: THREE.Vector3): { group: THREE.Group; update: (state: TimelineState, camera: THREE.Camera) => void; dispose: () => void }`.

- [ ] **Step 1: Implement `src/vfx/tslNoise.ts`**
  - Author pure TSL 3D gradient/value noise, 2-octave FBM, and finite-difference divergence-free `curlNoise3D(p, eps)` matching the vault contract.

- [ ] **Step 2: Implement `src/vfx/skyDomeShader.ts`**
  - Large inverted sphere (`radius = 220 m`, `BackSide`, `depthWrite: false`, `MeshBasicNodeMaterial`).
  - Vertical indigo-violet gradient (`#050714` zenith to `#0d1326` horizon), subtle domain-warped FBM nebula bands, crisp procedural starfield, and void fog darkening below `y = 0`.
  - Dim subtly during Vacuum Dip (`u = 0.74–0.76`) while keeping enough sky separation for the `#000000` event horizon silhouette.

- [ ] **Step 3: Implement `src/vfx/singularityShader.ts`**
  - Inner sphere: pure `#000000` void core with razor-sharp view-dependent Fresnel photon ring (`#8b5cf6` -> `#38bdf8` -> HDR `#ffffff`).
  - **View-aligned Gravitational Lensing Halo**: billboarded quad/ring oriented toward `camera.position` each frame, rendering upper and lower curved light-bending arcs wrapping over and under the poles of the event horizon using polar SDF math + domain-warped plasma streaks, so it reads unmistakably as a black hole from every orbit angle.
  - Polar relativistic energy jets (soft Fresnel cones above/below poles peaking in Phase 2–3).

- [ ] **Step 4: Implement `src/vfx/accretionDiskShader.ts`**
  - High-segment annular ring mesh tilted slightly (`~10°`) around `(0, 11.5, 0)` using `MeshBasicNodeMaterial` (`DoubleSide`, `transparent: true`, `depthWrite: false`, `AdditiveBlending`).
  - Polar-coordinate dual-octave swirling plasma streaks (`r`, `theta` scrolled smoothly with seam-free `sin/cos` angle sampling).
  - **Doppler Beaming**: pass normalized camera-to-disk horizontal direction as a uniform; compute tangential velocity dot view direction in TSL so the approaching side boosts luminance and shifts blue-white (`#e0f2fe` / `#ffffff` HDR) while the receding side dims and shifts deep gold-violet (`#d97706` / `#6d28d9`).
  - Phase-driven inner/outer radius expansion and violent collapse pinch at `u = 0.62–0.76`.

- [ ] **Step 5: Run `npx tsc --noEmit`**
  - Expected: Zero TypeScript errors across all TSL shader modules.

---

### Task 4: Arcane Floor Rune Circle & Dual-Layer Detonation Shockwave (`arcaneRuneShader.ts`, `shockwaveShader.ts`)

**Files:**
- Create: `src/vfx/arcaneRuneShader.ts`
- Create: `src/vfx/shockwaveShader.ts`

**Interfaces:**
- `arcaneRuneShader.ts` produces `createArcaneRuneCircle(): { mesh: THREE.Mesh; update: (state: TimelineState) => void; dispose: () => void }`.
- `shockwaveShader.ts` produces `createShockwaveSystem(center: THREE.Vector3): { group: THREE.Group; update: (state: TimelineState) => void; dispose: () => void }`.

- [ ] **Step 1: Implement `src/vfx/arcaneRuneShader.ts`**
  - Horizontal quad/disc hovering at `y = 0.04 m` above the obsidian sanctuary (`radius = 13.5 m`, `AdditiveBlending`, `depthWrite: false`).
  - Procedural SDF/polar concentric rings, geometric astrolabe tick marks, and counter-rotating glyph segments in TSL with radial dissolve-in during Phase 1 (`runeReveal`), intense golden-violet pulse during Phase 2–3, and fade on recovery.

- [ ] **Step 2: Implement `src/vfx/shockwaveShader.ts`**
  - **3D Expanding Fresnel Distortion Dome**: sphere centered at `(0, 11.5, 0)` expanding from `1 m` to `34 m` across `shockwaveProgress ∈ [0, 1]` with `|N·V|` Fresnel rim, noise-eroded trailing edge, and HDR cyan-gold-violet flash.
  - **Ground Plasma Shockwave Ring**: expanding torus/disc sweeping across `y = 0.15 m` from `radius 2 m` to `32 m` with radial streak noise and clean alpha fade.

- [ ] **Step 3: Run `npx tsc --noEmit`**
  - Expected: Zero TypeScript errors.

---

### Task 5: Hybrid WebGPU Compute + WebGL2 Analytical Particle System (`particleSystem.ts`)

**Files:**
- Create: `src/vfx/particleSystem.ts`

**Interfaces:**
- Produces `createParticleSystem(renderer: THREE.WebGPURenderer, center: THREE.Vector3): ParticleSystemHandle` where `ParticleSystemHandle` exposes:
  - `object: THREE.Object3D`
  - `count: number` (`60_000` on WebGPU, `25_000` on WebGL2 fallback)
  - `mode: "webgpu-compute" | "webgl2-analytical"`
  - `seek(state: TimelineState): void` (instant analytical placement on scrub, phase jump, or cast reset)
  - `update(state: TimelineState, dt: number): void` (steps compute shader on WebGPU or updates analytical uniforms on WebGL2)
  - `dispose(): void`

- [ ] **Step 1: Implement WebGPU Compute Path (`isWebGPUBackend === true`)**
  - Allocate `instancedArray(60_000, "vec4")` for `posLife` and `velSeed` storage buffers.
  - Author `seekParticles` TSL compute kernel: deterministically computes each particle's analytical position and velocity for `u` (Phase 1 rising stardust -> Phase 2 helical vortex accretion -> Phase 3 implosion pinch -> Phase 4 radial starfield nebula burst) so scrubbing backward/forward is instant at 60fps.
  - Author `stepParticles` TSL compute kernel: integrates regularized vortex pull + divergence-free `curlNoise3D` turbulence + collapse pull / detonation impulse using clamped `dt <= 0.033`.
  - Render via `SpriteNodeMaterial` (`transparent: true`, `depthWrite: false`, `AdditiveBlending`) + `new THREE.Sprite(mat)` (`particles.count = 60_000`, `particles.frustumCulled = false`) with soft radial glow sprite falloff and temperature color gradient (deep violet -> cyan-white -> golden burst).

- [ ] **Step 2: Implement WebGL2 Analytical Fallback Path (`isWebGPUBackend === false`)**
  - Allocate `InstancedBufferAttribute` seeds for `25_000` particles; evaluate the closed-form analytical 4-phase vortex/implosion/nebula trajectory directly in `SpriteNodeMaterial.positionNode` so WebGL2 clients never invoke `renderer.compute()` and remain 100% scrubbable.

- [ ] **Step 3: Run `npx tsc --noEmit`**
  - Expected: Zero TypeScript errors.

---

### Task 6: Post-Processing (`RenderPipeline`), Director Camera, Interactive HUD & Main Scene Assembly

**Files:**
- Create: `src/postprocessing.ts`
- Create: `src/cameraDirector.ts`
- Create: `src/ui.ts`
- Create: `src/main.ts`

**Interfaces:**
- `postprocessing.ts` produces `createPostProcessing(renderer, scene, camera): { render: () => void; setChromaticAberration: (amount: number) => void; setBloomStrength: (strength: number) => void; dispose: () => void }`.
- `cameraDirector.ts` produces `createCameraDirector(camera, domElement): { mode: "director" | "orbit"; setMode: (m) => void; update: (state: TimelineState, dt: number) => void; dispose: () => void }`.
- `ui.ts` produces `createHUD(callbacks): { updateTelemetry: (fps, backend, particles, state) => void; dispose: () => void }`.

- [ ] **Step 1: Implement `src/postprocessing.ts`**
  - Configure `new THREE.RenderPipeline(renderer)` with `pass(scene, camera)`.
  - On WebGPU (and MRT-capable backends): attach `scenePass.setMRT(mrt({ output, emissive }))` and `bloom(emissiveColor, 1.15, 0.45, 0.65)` for crisp selective HDR bloom (keeping dark obsidian dark while making gold runes, photon ring, and plasma glow).
  - Add a TSL **radial chromatic aberration** node driven by `uChromaticAberration` uniform (0 normally; spikes at `u = 0.76` detonation, splitting R/G/B radially outward from screen center `(0.5, 0.5)`).
  - Provide clean non-MRT fallback (`bloom(sceneColor, 0.65, 0.4, 0.9)`) if MRT throws or is unsupported on WebGL2.

- [ ] **Step 2: Implement `src/cameraDirector.ts`**
  - Choreographed `CatmullRomCurve3` camera position + lookAt target splines across `u ∈ [0, 1]`:
    - Phase 1: Close hero orbit showcasing geometric construct mage & unfolding astrolabe.
    - Phase 2: Dramatic low-angle pull-back and upward tilt revealing levitating monoliths and the towering black hole at `y = 11.5 m`.
    - Phase 3: Subtle push-in tension frame into the imploding pinpoint during Vacuum Dip.
    - Phase 4: Synchronized **FOV punch (`45° -> 58° -> 48°`)** + damped camera shake on detonation + wide cosmic recovery sweep.
  - Attach `OrbitControls`; on `"start"` pointer event, immediately switch to `"orbit"` mode so user drag never fights the director. Clicking "Director Cam" blends smoothly back.

- [ ] **Step 3: Implement `src/ui.ts`**
  - Minimal sleek translucent dark HUD in bottom-center / top-left:
    - Cast / Replay, Play / Pause, timeline scrubber (`0%–100%`), 4 phase jump buttons (`1. Anticipation`, `2. Buildup`, `3. Collapse`, `4. Detonate`), Slow-Mo (`0.25x` / `1.0x`), Camera Mode (`Director` / `Free Orbit`).
    - Compact telemetry badge: FPS, Backend (`WebGPU` or `WebGL2 Fallback`), Particle count.

- [ ] **Step 4: Implement `src/main.ts`**
  - Initialize `new THREE.WebGPURenderer({ antialias: true, forceWebGL })` (reading `?forceWebGL=1` query param for fallback testing), `await renderer.init()`, `THREE.AgXToneMapping`, DPR cap `Math.min(devicePixelRatio, 2)`.
  - Build procedural cosmic `PMREMGenerator` IBL (`scene.environment`) + directional rim light + high-intensity dynamic singularity `PointLight` at `(0, 11.5, 0)` (physical candela units, modulated by `state.singularityLightColor`, `state.singularityLightIntensity`, and `state.iblMultiplier` during Vacuum Dip).
  - Load `public/assets/sanctuary.glb` and `public/assets/mage_astrolabe.glb` via `GLTFLoader`; cache monolith initial transforms and astrolabe ring/mage sub-nodes.
  - Mount sky dome, singularity core + lensing halo, Doppler accretion disk, arcane rune circle, shockwave system, particle system, post-processing, director camera, and HUD.
  - Support deterministic URL query params (`?u=0.45&paused=1`) for automated visual gate capture, plus `window.__APP__` debug handle (`seek(u)`, `setPaused(bool)`, `getTelemetry()`).
  - Precompile with `await renderer.compileAsync(scene, camera)`, run frame loop via `THREE.Timer` + `renderer.setAnimationLoop`, handle resize cleanly, and wire explicit GPU disposal on `beforeunload`.

- [ ] **Step 5: Verify build & typecheck**
  - Run: `npx tsc --noEmit && pnpm run build`
  - Expected: Clean TypeScript pass and production Vite bundle with zero errors.

---

### Task 7: 4-Phase Automated Browser Visual Gate & Polish Pass

**Files:**
- Create: `scripts/capture_phases.mjs` (or use browser automation against local Vite server)
- Output: `verification/phase1_u015.png`, `verification/phase2_u045.png`, `verification/phase3_u075.png`, `verification/phase4_u085.png`

- [ ] **Step 1: Start local dev/preview server and capture all 4 phases**
  - Capture 1280x720 screenshots at:
    - `u = 0.15` (Anticipation: geometric construct mage, unfolding golden astrolabe, floor rune circle)
    - `u = 0.45` (Buildup: levitating monoliths, Doppler-beamed accretion disk, polar gravitational-lensing halo, glossy obsidian floor reflections, 60k vortex particles)
    - `u = 0.75` (Vacuum Dip / Collapse: dimmed IBL/ambient, compressed core cutting crisply against sky dome)
    - `u = 0.85` (Detonation: expanding 3D shockwave dome + ground ring, radial chromatic aberration + FOV punch, starfield nebula burst)
  - Also test `?forceWebGL=1` to confirm zero runtime errors on the WebGL2 fallback path.

- [ ] **Step 2: Visual inspection & tuning pass**
  - Inspect all 4 screenshots with `read_file`.
  - Check: sky contrast behind `#000000` event horizon, black hole polar lensing arcs readability, Doppler beaming asymmetry, AgX bloom balance (no white-out), glossy floor speculars, and massive scale ratio between 2 m mage and towering singularity.
  - Fix any visual defects discovered, re-run `npx tsc --noEmit && pnpm run build`, and re-capture affected phases until all 4 pass cleanly.

---

### Task 8: Domain Knowledge Vault Gap Audit & Supplement

**Files:**
- Modify (only where real gaps were encountered): relevant notes in `C:\void\notes\domain-knowledge\3d-vfx-engineering\`

- [ ] **Step 1: Audit actual implementation friction against the vault notes**
  - Review every real snag or undocumented detail hit during Tasks 1–7 (at minimum: Blender 5.3 programmatic `"glTF Material Output"` `ShaderNodeTree` group creation with `node_tree.interface.new_socket("Occlusion", ...)`, plus any Three.js `0.187.0` `WebGPURenderer` / TSL / `RenderPipeline` MRT / `bloom` / compute-seek quirks).

- [ ] **Step 2: Patch matching vault notes cleanly**
  - Add concise, verified invariants and code snippets directly to the appropriate note(s) in `C:\void\notes\domain-knowledge\3d-vfx-engineering\`, keeping tone, formatting, and provenance consistent with existing vault rules.
