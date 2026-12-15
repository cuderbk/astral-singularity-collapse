import { describe, expect, it } from "vitest";
import {
  PHASE_RANGES,
  TOTAL_DURATION,
  evaluateMonolithTransform,
  evaluateTimeline,
} from "../src/timeline.ts";

describe("timeline constants", () => {
  it("exports expected duration and phase ranges", () => {
    expect(TOTAL_DURATION).toBe(12.0);
    expect(PHASE_RANGES).toEqual({
      anticipation: [0, 0.22],
      buildup: [0.22, 0.62],
      collapse: [0.62, 0.76],
      detonation: [0.76, 1.0],
    });
  });
});

describe("evaluateTimeline", () => {
  it("assigns correct phases and names across all boundaries", () => {
    const expected: Array<[number, 1 | 2 | 3 | 4, string]> = [
      [0.0, 1, "Anticipation"],
      [0.15, 1, "Anticipation"],
      [0.45, 2, "Buildup"],
      [0.70, 3, "Collapse"],
      [0.75, 3, "Collapse"],
      [0.76, 4, "Detonation"],
      [0.85, 4, "Detonation"],
      [1.0, 4, "Detonation"],
    ];

    for (const [u, phase, phaseName] of expected) {
      const state = evaluateTimeline(u);
      expect(state.phase, `phase at u=${u}`).toBe(phase);
      expect(state.phaseName, `phaseName at u=${u}`).toBe(phaseName);
      expect(state.u).toBe(u);
    }
  });

  it("clamps u to [0, 1] and handles NaN safely", () => {
    expect(evaluateTimeline(-0.5).u).toBe(0);
    expect(evaluateTimeline(1.5).u).toBe(1);
    expect(evaluateTimeline(Number.NaN).u).toBe(0);
  });

  it("produces the Vacuum Dip at u = 0.75", () => {
    const dip = evaluateTimeline(0.75);
    expect(dip.iblMultiplier).toBeLessThan(0.15);
    expect(dip.vacuumDip).toBeGreaterThan(0.8);
    expect(dip.collapsePinch).toBeGreaterThan(0.8);
    expect(dip.singularityRadius).toBeLessThan(0.35);

    const calm = evaluateTimeline(0.15);
    expect(calm.iblMultiplier).toBe(1.0);
    expect(calm.vacuumDip).toBe(0);
  });

  it("holds the dark vacuum trough across u = 0.75..0.76 without premature rebound or snap", () => {
    const preDetonation = evaluateTimeline(0.759);
    expect(preDetonation.iblMultiplier).toBeLessThan(0.15);
    expect(preDetonation.vacuumDip).toBeGreaterThan(0.8);
    expect(preDetonation.singularityLightIntensity).toBeLessThan(150);
    expect(preDetonation.singularityRadius).toBeLessThan(0.05);

    const boundary = evaluateTimeline(0.76);
    expect(boundary.singularityRadius).toBeCloseTo(0, 4);
    expect(boundary.singularityLightIntensity).toBeLessThan(150);
    for (let c = 0; c < 3; c++) {
      expect(
        Math.abs(boundary.singularityLightColor[c] - preDetonation.singularityLightColor[c]),
      ).toBeLessThan(0.05);
    }
  });

  it("triggers the Detonation Impact at u = 0.765 and recovers smoothly", () => {
    const preDetonation = evaluateTimeline(0.759);
    expect(preDetonation.chromaticAberration).toBe(0);
    expect(preDetonation.cameraShake).toBe(0);
    expect(preDetonation.shockwaveProgress).toBe(0);

    const impact = evaluateTimeline(0.765);
    expect(impact.chromaticAberration).toBeGreaterThan(0.5);
    expect(impact.cameraFov).toBeGreaterThan(54);
    expect(impact.cameraShake).toBeGreaterThan(0.5);
    expect(impact.shockwaveProgress).toBeGreaterThan(0);
    expect(impact.singularityLightIntensity).toBeGreaterThan(1800);

    const postAberration = evaluateTimeline(0.84);
    expect(postAberration.chromaticAberration).toBe(0);

    const lateShockwave = evaluateTimeline(0.96);
    expect(lateShockwave.shockwaveProgress).toBe(1);

    const end = evaluateTimeline(1.0);
    expect(end.shockwaveProgress).toBe(1);
    expect(end.chromaticAberration).toBe(0);
    expect(end.cameraShake).toBeCloseTo(0, 3);
    expect(end.cameraFov).toBeCloseTo(48, 1);
    expect(end.iblMultiplier).toBeCloseTo(1.0, 2);
  });

  it("keeps mage hover, astrolabe, runes, and singularity light within expected ranges", () => {
    const samples = [0, 0.1, 0.22, 0.45, 0.62, 0.74, 0.75, 0.76, 0.8, 0.9, 1.0];
    for (const u of samples) {
      const s = evaluateTimeline(u);
      expect(s.mageHoverY).toBeGreaterThanOrEqual(0.6);
      expect(s.mageHoverY).toBeLessThanOrEqual(2.4);
      expect(s.astrolabeUnfold).toBeGreaterThanOrEqual(0);
      expect(s.astrolabeUnfold).toBeLessThanOrEqual(1);
      expect(s.runeReveal).toBeGreaterThanOrEqual(0);
      expect(s.runeReveal).toBeLessThanOrEqual(1);
      expect(s.singularityRadius).toBeGreaterThanOrEqual(0);
      expect(s.singularityLightIntensity).toBeGreaterThanOrEqual(0);
      expect(s.singularityLightIntensity).toBeLessThanOrEqual(3200);
      for (const ch of s.singularityLightColor) {
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(1);
      }
    }
  });

  it("is strictly pure under backward scrubbing across detonation and vacuum dip", () => {
    const fresh = evaluateTimeline(0.15);
    const detonation = evaluateTimeline(0.85);
    expect(detonation.shockwaveProgress).toBeGreaterThan(0);

    const afterBackwardScrub = evaluateTimeline(0.15);
    expect(afterBackwardScrub).toEqual(fresh);
    expect(afterBackwardScrub.chromaticAberration).toBe(0);
    expect(afterBackwardScrub.shockwaveProgress).toBe(0);
    expect(afterBackwardScrub.iblMultiplier).toBe(1.0);

    const vacuum = evaluateTimeline(0.75);
    expect(vacuum.vacuumDip).toBeGreaterThan(0.8);
    const afterVacuumScrub = evaluateTimeline(0.15);
    expect(afterVacuumScrub).toEqual(fresh);
  });
});

describe("evaluateMonolithTransform", () => {
  const basePos: [number, number, number] = [14, 0, 0];

  it("returns near-zero offset at u = 0.0 and u = 1.0 across all 20 monoliths", () => {
    for (let i = 0; i < 20; i++) {
      const start = evaluateMonolithTransform(i, 20, 0.0, basePos);
      const end = evaluateMonolithTransform(i, 20, 1.0, basePos);

      const startMag = Math.hypot(...start.offset);
      const endMag = Math.hypot(...end.offset);

      expect(startMag, `start offset magnitude for index ${i}`).toBeLessThan(0.01);
      expect(endMag, `end offset magnitude for index ${i}`).toBeLessThan(0.01);
      expect(Math.hypot(...start.rot)).toBeLessThan(0.01);
      expect(Math.hypot(...end.rot)).toBeLessThan(0.01);
    }
  });

  it("levitates monoliths upward and spirals inward during Phase 2-3", () => {
    const mid = evaluateMonolithTransform(3, 20, 0.55, basePos);
    expect(mid.offset[1]).toBeGreaterThan(2.0);

    const baseRadius = Math.hypot(basePos[0], basePos[2]);
    const newRadius = Math.hypot(basePos[0] + mid.offset[0], basePos[2] + mid.offset[2]);
    expect(newRadius).toBeLessThan(baseRadius);
  });

  it("is deterministic regardless of prior evaluation order", () => {
    const expected = evaluateMonolithTransform(7, 20, 0.55, basePos);
    evaluateMonolithTransform(7, 20, 0.9, basePos);
    evaluateMonolithTransform(7, 20, 0.1, basePos);
    const actual = evaluateMonolithTransform(7, 20, 0.55, basePos);
    expect(actual).toEqual(expected);
  });
});
