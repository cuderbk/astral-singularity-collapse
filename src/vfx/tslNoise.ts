import type { Node } from "three/webgpu";
import {
  Fn,
  dot,
  float,
  floor,
  fract,
  max,
  mix,
  vec3,
} from "three/tsl";

/**
 * Deterministic, trig-free 3D -> float hash (Dave Hoskins hash31).
 * Returns a pseudo-random scalar in [0, 1].
 */
export const hash31 = Fn(([p]: [Node<"vec3">]) => {
  const p3 = fract(p.mul(0.1031));
  const d = dot(p3, p3.yzx.add(33.33));
  const shifted = p3.add(d);
  return fract(shifted.x.add(shifted.y).mul(shifted.z));
});

/**
 * Smooth 3D value noise with C2 quintic Hermite interpolation.
 * Output range: [0, 1].
 */
export const noise3D = Fn(([p]: [Node<"vec3">]) => {
  const i = floor(p);
  const f = fract(p);

  // Quintic fade curve: 6f^5 - 15f^4 + 10f^3 (C2 continuous for smooth curl derivatives)
  const u = f
    .mul(f)
    .mul(f)
    .mul(f.mul(f.mul(6.0).sub(15.0)).add(10.0));

  const n000 = hash31(i);
  const n100 = hash31(i.add(vec3(1.0, 0.0, 0.0)));
  const n010 = hash31(i.add(vec3(0.0, 1.0, 0.0)));
  const n110 = hash31(i.add(vec3(1.0, 1.0, 0.0)));
  const n001 = hash31(i.add(vec3(0.0, 0.0, 1.0)));
  const n101 = hash31(i.add(vec3(1.0, 0.0, 1.0)));
  const n011 = hash31(i.add(vec3(0.0, 1.0, 1.0)));
  const n111 = hash31(i.add(vec3(1.0, 1.0, 1.0)));

  const nx00 = mix(n000, n100, u.x);
  const nx10 = mix(n010, n110, u.x);
  const nx01 = mix(n001, n101, u.x);
  const nx11 = mix(n011, n111, u.x);

  const nxy0 = mix(nx00, nx10, u.y);
  const nxy1 = mix(nx01, nx11, u.y);

  return mix(nxy0, nxy1, u.z);
});

/**
 * 3-octave fractional Brownian motion in 3D with inter-octave domain offsets
 * to prevent axis-aligned grid artifacts.
 * Output range: [0, 1].
 */
export const fbm3D = Fn(([p]: [Node<"vec3">]) => {
  const oct1 = noise3D(p).mul(0.5);
  const oct2 = noise3D(p.mul(2.03).add(vec3(17.1, 31.7, 11.3))).mul(0.25);
  const oct3 = noise3D(p.mul(4.07).add(vec3(43.3, 13.9, 29.7))).mul(0.125);
  return oct1.add(oct2).add(oct3).div(0.875);
});

/**
 * Finite-difference divergence-free 3D curl noise: curl(Psi) = (dPz/dy - dPy/dz, dPx/dz - dPz/dx, dPy/dx - dPx/dy).
 * Uses uncorrelated offset vector potential components so div(v) = 0 identically.
 * Output: vec3 flow velocity centered around 0.
 */
export const curlNoise3D = Fn(([p, eps]: [Node<"vec3">, Node<"float">]) => {
  const safeEps = max(eps, float(0.0005));
  const invTwoEps = float(0.5).div(safeEps);

  const ex = vec3(safeEps, 0.0, 0.0);
  const ey = vec3(0.0, safeEps, 0.0);
  const ez = vec3(0.0, 0.0, safeEps);

  const offsetY = vec3(31.416, 47.853, 12.793);
  const offsetZ = vec3(93.172, 19.438, 67.219);

  // Partial derivatives of Psi_x
  const dPxDy = noise3D(p.add(ey)).sub(noise3D(p.sub(ey)));
  const dPxDz = noise3D(p.add(ez)).sub(noise3D(p.sub(ez)));

  // Partial derivatives of Psi_y
  const pY = p.add(offsetY);
  const dPyDx = noise3D(pY.add(ex)).sub(noise3D(pY.sub(ex)));
  const dPyDz = noise3D(pY.add(ez)).sub(noise3D(pY.sub(ez)));

  // Partial derivatives of Psi_z
  const pZ = p.add(offsetZ);
  const dPzDx = noise3D(pZ.add(ex)).sub(noise3D(pZ.sub(ex)));
  const dPzDy = noise3D(pZ.add(ey)).sub(noise3D(pZ.sub(ey)));

  const cx = dPzDy.sub(dPyDz).mul(invTwoEps);
  const cy = dPxDz.sub(dPzDx).mul(invTwoEps);
  const cz = dPyDx.sub(dPxDy).mul(invTwoEps);

  return vec3(cx, cy, cz);
});
