# Astral Singularity Collapse — Design Document

Date: 2026-12-15
Location: `C:\void\research\astral-singularity-collapse`
Status: Approved (Updated with Visual, Optics, Juice, and Verification Upgrades)

## 1. Intent and Why

This project is an end-to-end technical showcase built to stress-test the new 3D and VFX engineering skills and domain knowledge base (`C:\void\notes\domain-knowledge\3d-vfx-engineering\`). Specifically, it exercises:

1. Headless procedural modeling and PBR material authoring in **Blender 5.3.0** (`bpy.data`, `bmesh`, non-destructive modifiers).
2. The **Blender-to-Three.js glTF 2.0 bridge** (Z-up to Y-up conversion, metric unit scale, ORM-compatible PBR materials, emissive strength).
3. Real-time rendering in **Three.js r187 (`0.187.0`)** using `WebGPURenderer` (with automatic WebGL2 fallback), **TSL (Three.js Shading Language)** node shaders, GPU compute particles, and `THREE.RenderPipeline` selective HDR bloom.
4. **Procedural VFX fundamentals** (normalized-life $t \in [0, 1]$ curves, divergence-free curl turbulence, Fresnel rims, polar-coordinate accretion/shockwaves, and 4-phase anticipation-to-dissipation timing).
5. **Knowledge Base Gap Audit**: After building and verifying the showcase, any undocumented pitfalls, API gaps, or production techniques discovered during implementation will be written back into the Obsidian domain knowledge vault.

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Deliver a visually dramatic, high-quality, massive-scale character skill showcase: **Astral Singularity Collapse**.
- Produce real, inspectable Blender 5.3.0 `.blend` source files and exported `.glb` assets via deterministic headless Python scripts (reproducible with one command).
- Render the full 4-phase skill in Three.js r187 at smooth interactive frame rates, with an explicit WebGPU path (GPU compute vortex + starfield particles) and a clean WebGL2 analytical fallback so it never crashes if WebGPU is unavailable.
- Provide **Option A (Interactive Showcase with Cinematic Director Camera)**: pressing Cast runs a choreographed camera move with camera shake and a brief slow-motion tension beat at collapse, while allowing instant takeover via free orbit, timeline scrubbing (`0.0` to `1.0`), and direct phase jumps.
- Audit and patch any missing domain knowledge discovered during execution.

### Non-Goals
- Full skeletal rigging, facial animation, or AAA cloth simulation on the character (the mage uses a strong stylized silhouette with procedural levitation, robe/mantle sway, and arm/staff pose animation driven cleanly in code or simple transform hierarchy).
- Audio synthesis or sound design (visual showcase first).
- Production deployment, backend persistence, or mobile touch optimization.

### Anti-Goals (Failure Conditions Even If Code Runs)
- **Flat or small-feeling scale**: If the singularity looks like a small floating ball instead of a towering cosmic event dwarfing the mage and sanctuary, the design has failed.
- **Broken scrubbing or stuck state**: Scrubbing backward/forward or jumping phases must always show the coherent visual state for that timestamp without orphaned flashes or frozen debris.
- **Overblown white-out bloom**: Uncontrolled additive stacking that clips the entire viewport to flat white instead of preserving dark obsidian contrast, golden filigree, and a pitch-black event horizon core.
- **Deprecated or unverified APIs**: Using `Clock`, `PostProcessing` (instead of `RenderPipeline`), `ShaderMaterial` on `WebGPURenderer`, `PCFSoftShadowMap`, or `CubeUVReflectionMapping`.

## 3. Constraints & Environment

- **OS**: Windows
- **Blender**: Blender 5.3.0 installed at `C:\Program Files\Blender Foundation\Blender 5.3\blender.exe`. Live Blender MCP server is currently offline, so headless CLI (`blender --background --python ...`) is the primary asset build path.
- **Runtime Toolchain**: Node `v26.13.1`, pnpm `12.23.0`.
- **Three.js Version Pin**: `three@0.187.0` (r187) with `three/webgpu`, `three/tsl`, and `three/addons/`.
- **Workspace Placement**: `C:\void\research\astral-singularity-collapse` (per workspace layout rules for prototypes/research showcases).

## 4. Approaches Considered

### Approach 1 (Selected): Blender 5.3 Procedural GLB Assets + Three.js r187 WebGPU/TSL Runtime
- **How it works**: Headless Blender 5.3 Python scripts procedurally generate the stylized mage, multi-ring ornate golden astrolabe, fractured obsidian sanctuary platform, and floating monolith pillars, exporting clean Y-up GLB files. A Vite + TypeScript app runs Three.js r187 `WebGPURenderer` with TSL shaders for the accretion disk, event horizon Fresnel/lensing shell, arcane ground rune projection, and expanding shockwave, plus WebGPU compute particles (with analytical TSL fallback on WebGL2) and `RenderPipeline` selective HDR bloom.
- **Trade-offs**: Exercises all four pillars of the knowledge base evenly, keeps iteration fast, supports smooth timeline scrubbing, and delivers massive particle density.
- **Why selected**: Chosen by user (delegating best-practice technical details) because it provides the broadest, highest-impact test of both Blender and Three.js WebGPU/TSL pipelines.

### Approach 2: Blender Geometry Nodes + Baked Vertex Animation Textures (VAT)
- **How it works**: Blender runs the full monolith spiral/collapse in Geometry Nodes and bakes motion into VATs and flipbooks decoded by a thin Three.js vertex shader.
- **Trade-offs**: Tests offline VAT baking deeply and scrubs identically in reverse, but produces heavy texture payloads, slows timing iteration, and shifts spectacle away from live WebGPU compute particles.

### Approach 3: Pure Three.js Procedural Scene (No Blender)
- **How it works**: All meshes and shaders authored directly in Three.js code.
- **Trade-offs**: Fastest browser-only iteration, but skips testing Blender 5.3 procedural modeling and the glTF 2.0 PBR bridge.

## 5. Scene, Scale & 4-Phase Choreography

### Spatial Scale (Metric, 1 unit = 1 meter)
- **Sanctuary Platform**: Radius ~14 m, stepped octagonal/circular fractured obsidian plinth with recessed golden inlay channels and radial fracture cracks (`y = 0`).
- **Stylized Geometric Mage (Arcane Construct)**: Height ~2.0 m, hovering at `y = 0.6 m` to `2.4 m` near center `(0, y, 0)`, facing `+Z` toward the initial hero camera. Designed as an **Abstract Geometric / Arcane Construct** silhouette inspired by *Journey* and *Monument Valley* (avoiding primitive organic shapes): sharp, beveled hard-surface monolith/mantle forms, a minimal dark-void faceted hood housing a single glowing core eye/rune, detached floating shoulder pauldrons and collar rings, geometric casting gauntlets, and an orbiting focus crystal so the silhouette reads crisply at both close-up and wide massive-scale framing.
- **Ornate Astrolabe**: 4 concentric procedural brass/gold rings (radii `1.8 m` to `4.2 m`) with engraved ticks, orbital nodes, and glowing rune accents centered around the mage, unfolding on independent gimbal axes.
- **Fractured Monoliths**: 16–24 distinct procedural jagged obsidian pillars/shards arranged around the outer ring (`radius 8 m – 13 m`, heights `2.5 m – 7.0 m`), exported as modular/separate named nodes so Three.js can levitate, tilt, and spiral them inward deterministically.
- **Astral Singularity**: Forms overhead at `(0, 11.5, 0)` with an event horizon radius growing to `~3.8 m`, surrounded by a view-aligned gravitational lensing halo (upper/lower light-bending arcs wrapping the poles), a blazing Doppler-beamed accretion disk (`radius ~13 m`), polar relativistic jets, and a `~30 m` detonation shockwave sphere so the effect genuinely towers over the 2 m mage.

### Visual Palette, Sky Contrast & Tone Mapping
- **Procedural Cosmic Sky Dome**: Never use a flat `#000000` background. Render a procedural TSL sky dome with a deep indigo-violet gradient (`#050714` -> `#0d1326`), subtle nebula bands, distant starfield, and void fog below `y = 0` so the `#000000` event horizon core cuts cleanly against the sky with crisp contrast separation.
- **Sanctuary & Monoliths**: Dark obsidian (`#0d1017` base, metallic micro-flecks, roughness `0.25–0.55`) with subtle gold emissive fracture seams that catch real-time specular reflections from the overhead singularity light.
- **Astrolabe & Magic Circles**: Warm celestial gold (`#ffbe55` to `#fff0b3`, metallic `0.85–0.95`, emissive HDR > 1.0 on rune rings).
- **Singularity & Plasma**: Pitch-black void core (`#000000`) framed by a razor-sharp violet-cyan-white Fresnel photon ring and billboarded polar gravitational-lensing arcs, plus a Doppler-beamed accretion disk (bright blue-white on the approaching side, dimmed gold-violet on the receding side).
- **Tone Mapping**: `THREE.AgXToneMapping` to preserve saturated violet and gold hues under intense HDR bloom without washing out to flat yellow/white.

### 4-Phase Normalized Timeline (`totalDuration = 12.0s`, normalized `u ∈ [0, 1]`)
1. **Phase 1 — Anticipation (`0.00 – 0.22`, `0.0s – 2.64s`)**:
   - Mage rises gently; floating pauldrons, collar rings, and focus crystal lift into casting alignment.
   - Astrolabe rings unfold from compact idle state and spin up on gimbal axes.
   - Sanctuary floor rune circle illuminates with a radial TSL dissolve-in wave.
   - Ambient stardust particles awaken and drift upward.
2. **Phase 2 — Buildup / Gravity Inversion (`0.22 – 0.62`, `2.64s – 7.44s`)**:
   - Outer obsidian monoliths break free from the sanctuary floor, levitate, and orbit inward along a rising helical path toward `(0, 11.5, 0)`.
   - Dark event horizon sphere and view-aligned gravitational lensing halo expand overhead; Doppler-beamed accretion disk ignites with polar-coordinate swirling plasma.
   - Dynamic overhead `PointLight` at `(0, 11.5, 0)` ramps up in violet-to-cyan-white intensity, casting live specular reflections across the glossy obsidian floor.
   - 60,000+ GPU particles accelerate inward along a regularized vortex + divergence-free curl turbulence field, brightening from deep violet to cyan-white as they approach the photon ring.
   - Camera pulls back and cranes low-to-high to emphasize massive vertical scale.
3. **Phase 3 — Peak & Collapse (`0.62 – 0.76`, `7.44s – 9.12s`)**:
   - Accretion disk and relativistic polar jets reach maximum HDR luminance.
   - Rapid implosion: particles, monoliths, and disk compress violently toward the singularity center, collapsing to a blinding pinpoint flash.
   - **Vacuum Dip (`u = 0.74 – 0.76`)**: During the `~0.25s` tension hit-stop beat right before detonation, rapidly dim ambient/IBL (`scene.environmentIntensity`) and scene lights toward zero to sell the light-swallowing implosion.
4. **Phase 4 — Detonation & Recovery (`0.76 – 1.00`, `9.12s – 12.0s`)**:
   - **Detonation Impact (`u = 0.76`)**: Trigger a brief **radial chromatic aberration** spike in `RenderPipeline`, a damped **FOV punch** (`45° -> 58° -> 48°`), and damped camera shake synchronized with the shockwave release; the dynamic singularity `PointLight` surges into a bright golden blast before cooling.
   - Massive dual-layer radial shockwave (ground plasma ring + expanding 3D Fresnel distortion dome) sweeps outward across the sanctuary (`radius -> 32 m`).
   - GPU particles explode outward into a huge drifting starfield nebula, cooling from white-gold to deep violet and fading over normalized life.
   - Monoliths arc outward and settle back onto their sanctuary sockets; astrolabe rings slow and fold back toward idle; mage descends softly and IBL/ambient light recovers.

## 6. Technical Architecture

### Layer 1: Blender 5.3.0 Headless Asset Pipeline (`blender/`)
- Single entry-point script `blender/build_assets.py` executed via:
  `"C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python blender/build_assets.py`
- Pure `bpy.data` + `bmesh` construction (no UI-dependent `bpy.ops` except inside `temp_override` if strictly needed; `bm.free()` in `try...finally`; `bpy.data.orphans_purge(do_recursive=True)`).
- Strict coordinate/unit contract: `METRIC`, `scale_length = 1.0`, applied `(1.0, 1.0, 1.0)` scale, hero forward `-Y`, ground contact at `Z = 0`.
- **UVs & Packed ORM Texture Synthesis (Assistant Call)**: Every procedural mesh receives deterministic UVs in `bmesh`, and `build_assets.py` synthesizes real packed 1024x1024 procedural textures via NumPy into packed `bpy.data.images` data-blocks (fast headless execution without slow Cycles baking):
  - **Blender 5.3 `glTF Material Output` Invariant**: `"glTF Material Output"` is **not** a built-in Blender node type. The script must programmatically create a `ShaderNodeTree` node group named `"glTF Material Output"` with a float `"Occlusion"` input socket (`node_tree.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")`) and instantiate it via `ShaderNodeGroup` so the glTF 2.0 exporter packs the `R` channel of the ORM texture cleanly without throwing errors.
  - Obsidian sanctuary & monoliths: Base Color (sRGB), packed **ORM** map (`R` = AO, `G` = Roughness `0.25–0.55`, `B` = Metallic micro-flecks, wired via `ShaderNodeSeparateColor` into Principled BSDF `Roughness`/`Metallic` and the `"glTF Material Output"` group's `"Occlusion"` input), tangent-space Normal map, and golden fracture Emissive map.
  - Astrolabe & geometric mage construct: Celestial gold PBR maps with brushed metallic roughness variation, dark-void matte hood shell, and engraved glowing core eye/rune emissive masks.
- Outputs saved to:
  - `blender/astral_singularity_assets.blend` (inspectable source file)
  - `blender/preview_sanctuary.png` & `blender/preview_mage.png` (headless Blender preview renders for pre-Three.js visual verification)
  - `public/assets/sanctuary.glb` (fractured obsidian platform + modular monoliths as named nodes)
  - `public/assets/mage_astrolabe.glb` (abstract geometric arcane construct hierarchy + 4 articulated astrolabe rings + focus crystal)
- Export settings follow the verified Blender 5.3.0 glTF contract: `export_format="GLB"`, `export_yup=True`, `export_apply=True`, `export_gn_mesh=True`, `export_materials="EXPORT"`, `export_lights=False`, `export_cameras=False`.

### Layer 2: Three.js r187 WebGPU + TSL Runtime (`src/`)
- **Stack**: Vite + TypeScript + `three@0.187.0`.
- **Renderer & Lifecycle**:
  - `new THREE.WebGPURenderer({ antialias: true })` followed by `await renderer.init()`.
  - Inspect `renderer.backend.isWebGPUBackend` and expose a subtle backend badge (`WebGPU` or `WebGL2 Fallback`) in the HUD.
  - `THREE.AgXToneMapping`, capped DPR `Math.min(window.devicePixelRatio, 2)`, `THREE.Timer` connected to `document`, `await renderer.compileAsync(scene, camera)`, and explicit GPU disposal on teardown.
  - Procedural studio/cosmic IBL generated via `PMREMGenerator` (respecting r187 cube-target PMREM without `CubeUVReflectionMapping`) plus key/rim lights and a high-intensity dynamic singularity `PointLight` at `(0, 11.5, 0)` whose color and intensity track the 4 phases (violet -> cyan-white -> vacuum dip -> golden blast) so the glossy obsidian sanctuary floor catches real-time specular reflections.
- **Custom TSL Shader Modules (`src/vfx/`)**:
  1. `skyDomeShader.ts`: Procedural TSL Cosmic Sky Dome (deep indigo-violet gradient `#050714` -> `#0d1326`, subtle nebula bands, distant stars, and void fog below `y = 0`) providing crisp contrast separation behind the `#000000` event horizon.
  2. `singularityShader.ts`: Pitch-black event horizon core + view-dependent Fresnel photon ring + **view-aligned gravitational lensing halo** (billboarded upper and lower light-bending arcs wrapping the poles of the event horizon so it reads as a true black hole rather than a ringed planet).
  3. `accretionDiskShader.ts`: Polar-coordinate dual-octave swirling noise plasma disk + **Doppler beaming** (brightening and blue/white-shifting the side rotating toward the camera, dimming and gold/violet-shifting the receding side) + phase-driven collapse pinch and HDR emission.
  4. `arcaneRuneShader.ts`: Procedural SDF/polar concentric magic circle projected on the sanctuary floor with dissolve-in/out and glowing rune pulse.
  5. `shockwaveShader.ts`: Expanding 3D Fresnel energy dome + ground shockwave ring with noise-eroded trailing edge and additive/premultiplied HDR falloff.
  6. `particleSystem.ts`:
     - **WebGPU Compute Path (Hybrid Analytical Seek + Stateful Curl Integration — Assistant Call)**: `instancedArray` storage buffers (`position`, `velocity`, `seed`) with `COUNT = 60_000`, rendered via `SpriteNodeMaterial` + `THREE.Sprite` (`particles.count = COUNT`, `frustumCulled = false`). Uses two compute kernels:
       - `seekParticles`: Dispatched on scrub, phase jump, or cast reset to place all 60,000 particles deterministically along the closed-form analytical vortex/collapse/explosion state for timestamp `u` (instant 60fps scrubbing with zero latency).
       - `stepParticles`: Dispatched every frame during normal forward playback to integrate stateful regularized vortex pull + divergence-free curl turbulence + phase implosion/detonation impulses.
     - **WebGL2 Analytical Fallback Path**: Closed-form analytical TSL vertex/sprite positioning (`COUNT = 25_000`) driven purely by normalized timeline `u` and per-instance seeds so WebGL2 devices still get a smooth, scrubbable vortex and detonation burst without compute shaders.
- **Post-Processing (`src/postprocessing.ts`)**:
  - `THREE.RenderPipeline` with `pass(scene, camera)` and selective HDR bloom via MRT (`mrt({ output, emissive })` + `bloom(emissiveColor, strength, radius, threshold)`), plus a **radial chromatic aberration** uniform spike at detonation (`u = 0.76`) synchronized with the shockwave, with graceful fallback if MRT is unavailable on a WebGL2 client.
- **Director Camera & Interactive HUD (`src/cameraDirector.ts`, `src/ui.ts`)**:
  - **Director Mode**: Smooth cubic/Catmull-Rom spline camera path choreographed across all 4 phases (close hero orbit -> dramatic low-angle pull-back -> collapse zoom/tension -> detonation **FOV punch `45° -> 58° -> 48°`** + damped camera shake + wide cosmic reveal).
  - **Free Orbit Override**: Dragging with `OrbitControls` immediately hands control to the user; clicking "Director Cam" smoothly blends back.
  - **Minimal HUD**: Cast / Replay button, Play/Pause, timeline scrubber (`0% – 100%`), 4 phase jump buttons (`1. Anticipation`, `2. Buildup`, `3. Collapse`, `4. Detonate`), slow-mo toggle (`0.25x` / `1.0x`), camera mode toggle, and live telemetry readout (FPS, active backend `WebGPU`/`WebGL2`, particle count).

### Layer 3: Domain Knowledge Gap Audit (Post-Verification)
After building and visually verifying both the Blender exports and the live Three.js WebGPU showcase in the browser:
- Log any real friction, undocumented Three.js r187 WebGPU/TSL edge cases, Blender 5.3 headless export quirks, or WebGPU/WebGL2 fallback discrepancies encountered during implementation.
- Update the matching notes in `C:\void\notes\domain-knowledge\3d-vfx-engineering\` (e.g., `Three.js Modern Architecture, WebGPU and TSL Shaders.md`, `Blender-to-Three.js Asset, PBR and Real-Time VFX Bridge.md`, or `Procedural VFX Fundamentals and Shader Math.md`) with verified, concise invariants.

## 7. Decisions Made by Assistant (Delegated Calls)

- **Project location**: `C:\void\research\astral-singularity-collapse`.
- **Blender execution mode**: Headless CLI (`blender --background --python`) because live Blender MCP is currently closed; saves an inspectable `.blend` file alongside exported `.glb` assets.
- **Blender PBR & ORM pipeline**: Deterministic `bmesh` UVs plus fast NumPy-synthesized 1024x1024 packed ORM, Base Color, Normal, and Emissive textures wired into `ShaderNodeBsdfPrincipled` and `glTF Material Output` `Occlusion`, exercising the true glTF 2.0 ORM bridge without slow Cycles baking.
- **Color palette & tone mapping**: Obsidian + celestial gold + violet-cyan-white plasma under `THREE.AgXToneMapping`.
- **Dual particle architecture & hybrid scrubbing**: 60,000 WebGPU compute particles (using an instant analytical `seekParticles` kernel on scrub/phase jump and stateful curl-noise `stepParticles` integration during forward playback) plus a 25,000-particle analytical TSL fallback on WebGL2.
- **Timeline duration**: 12.0 seconds total across the 4 phases with a subtle tension hit-stop beat at collapse.

## 8. What Is Left to the Builder & Visual Verification Gate

### Left to the Builder
- Exact procedural geometry dimensions, bevel counts, and subdivision densities inside `blender/build_assets.py` (within the metric scale and clean geometric construct silhouette targets).
- Exact TSL noise helper implementation (e.g., simplex/value 3D noise + finite-difference curl in TSL) and bloom threshold tuning after visual inspection.
- Exact spline control points for the Director Camera and HUD styling details (kept dark, minimal, and unobtrusive).

### Mandatory Visual Verification Gate (No Exit-Code-Only Checks)
1. **Blender Pre-Export Visual Gate**: Render two headless Blender 5.3 preview images (`blender/preview_sanctuary.png` wide shot + `blender/preview_mage.png` close-up of the geometric construct and astrolabe) and inspect them visually to confirm silhouette, proportions, and PBR/ORM shading before wiring Three.js.
2. **Three.js 4-Phase Browser Visual Gate**: Capture automated browser screenshots (via headless Chromium/Playwright or browser verification) at `u = 0.15` (Anticipation), `u = 0.45` (Buildup + Doppler disk + lensing halo + floor specular), `u = 0.75` (Vacuum Dip / Collapse), and `u = 0.85` (Detonation shockwave + chromatic aberration + starfield burst) and inspect them visually to verify scale, AgX bloom balance, sky contrast separation, and material fidelity across all 4 phases.
3. **Build & Type Safety**: TypeScript `tsc --noEmit` and Vite production build pass cleanly with zero console errors.
