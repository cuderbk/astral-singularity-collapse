import * as THREE from "three/webgpu";
import type { Node } from "three/webgpu";
import {
  Fn,
  clamp,
  emissive,
  float,
  length,
  max,
  mrt,
  output,
  pass,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";

export interface PostProcessingHandle {
  render: () => void;
  setChromaticAberration: (amount: number) => void;
  setBloomStrength: (strength: number) => void;
  dispose: () => void;
}

/**
 * Creates the r187 `THREE.RenderPipeline` post-processing chain:
 * - WebGPU: Selective HDR bloom via MRT (`mrt({ output, emissive })`), combining
 *   PBR emissive surfaces with >0.95 HDR excess from additive VFX shaders into a
 *   single `bloom(..., 1.15, 0.45, 0.65)` pass so the dark obsidian floor stays crisp.
 * - WebGL2 fallback: Clean single-target `bloom(sceneColor, 0.65, 0.4, 0.9)`.
 * - Radial chromatic aberration driven by `uChromaticAberration` (0 normally, spikes at u = 0.76).
 */
export function createPostProcessing(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
): PostProcessingHandle {
  const renderPipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera);

  const isWebGPU =
    (renderer.backend as { isWebGPUBackend?: boolean } | undefined)?.isWebGPUBackend === true;

  let useMRT = false;
  if (isWebGPU) {
    try {
      scenePass.setMRT(mrt({ output, emissive }));
      useMRT = true;
    } catch {
      scenePass.setMRT(null);
      useMRT = false;
    }
  }

  const scenePassColor = scenePass.getTextureNode("output");
  const uChromaticAberration = uniform(0);

  // Radial chromatic aberration: R shifted outward, G centered, B shifted inward.
  // Strictly identity when uChromaticAberration === 0.
  const chromaticColorFn = Fn(() => {
    const baseUV = uv();
    const center = vec2(0.5, 0.5);
    const offset = baseUV.sub(center);
    const radialDist = length(offset);
    const shift = offset.mul(uChromaticAberration.mul(0.036).mul(float(0.35).add(radialDist)));

    const uvMin = vec2(0.001, 0.001);
    const uvMax = vec2(0.999, 0.999);
    const uvR = clamp(baseUV.add(shift), uvMin, uvMax);
    const uvB = clamp(baseUV.sub(shift), uvMin, uvMax);

    const r = scenePassColor.sample(uvR).r;
    const g = scenePassColor.sample(baseUV).g;
    const b = scenePassColor.sample(uvB).b;
    const a = scenePassColor.sample(baseUV).a;

    return vec4(r, g, b, a);
  });

  const baseColorNode = chromaticColorFn();

  let bloomPass: ReturnType<typeof bloom>;
  if (useMRT) {
    const emissiveColor = scenePass.getTextureNode("emissive");
    // Combine PBR emissive MRT channel with HDR excess (> 0.95) from unlit additive VFX shaders
    // so obsidian sanctuary surfaces never wash out while plasma/photon rings bloom richly.
    const selectiveBloomSource: Node<"vec4"> = vec4(
      emissiveColor.rgb.add(max(scenePassColor.rgb.sub(0.95), vec3(0.0))),
      float(1.0),
    );
    bloomPass = bloom(selectiveBloomSource, 1.15, 0.45, 0.65);
  } else {
    bloomPass = bloom(scenePassColor, 0.65, 0.4, 0.9);
  }

  renderPipeline.outputNode = vec4(baseColorNode.rgb.add(bloomPass.rgb), baseColorNode.a);

  const render = (): void => {
    renderPipeline.render();
  };

  const setChromaticAberration = (amount: number): void => {
    uChromaticAberration.value = Math.max(0, amount);
  };

  const setBloomStrength = (strength: number): void => {
    bloomPass.strength.value = Math.max(0, strength);
  };

  const dispose = (): void => {
    bloomPass.dispose();
    scenePass.dispose();
    renderPipeline.dispose();
  };

  return {
    render,
    setChromaticAberration,
    setBloomStrength,
    dispose,
  };
}
