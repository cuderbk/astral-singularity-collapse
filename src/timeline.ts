export const TOTAL_DURATION = 12.0;

export const PHASE_RANGES = {
  anticipation: [0, 0.22],
  buildup: [0.22, 0.62],
  collapse: [0.62, 0.76],
  detonation: [0.76, 1.0],
} as const;

export type PhaseNumber = 1 | 2 | 3 | 4;
export type PhaseName = "Anticipation" | "Buildup" | "Collapse" | "Detonation";
export type Vec3Tuple = [number, number, number];

export interface TimelineState {
  u: number;
  phase: PhaseNumber;
  phaseName: PhaseName;
  mageHoverY: number;
  astrolabeUnfold: number;
  astrolabeSpeed: number;
  runeReveal: number;
  singularityRadius: number;
  singularityIntensity: number;
  accretionEnergy: number;
  collapsePinch: number;
  vacuumDip: number;
  iblMultiplier: number;
  chromaticAberration: number;
  cameraFov: number;
  cameraShake: number;
  shockwaveProgress: number;
  singularityLightColor: Vec3Tuple;
  singularityLightIntensity: number;
}

export interface MonolithTransform {
  offset: Vec3Tuple;
  rot: Vec3Tuple;
}

const SINGULARITY_CENTER: Vec3Tuple = [0, 11.5, 0];

const COLOR_DORMANT: Vec3Tuple = [0.32, 0.14, 0.65];
const COLOR_VIOLET: Vec3Tuple = [0.55, 0.24, 0.98];
const COLOR_CYAN_WHITE: Vec3Tuple = [0.72, 0.95, 1.0];
const COLOR_VACUUM: Vec3Tuple = [0.1, 0.12, 0.26];
const COLOR_GOLD_BLAST: Vec3Tuple = [1.0, 0.82, 0.36];
const COLOR_EMBER_SETTLE: Vec3Tuple = [0.92, 0.58, 0.24];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampUnit(value: number): number {
  return Number.isFinite(value) ? clamp(value, 0, 1) : 0;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpColor(a: Vec3Tuple, b: Vec3Tuple, t: number): Vec3Tuple {
  const k = clamp(t, 0, 1);
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
}

function remap01(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) {
    return x >= edge1 ? 1 : 0;
  }
  return clamp((x - edge0) / (edge1 - edge0), 0, 1);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = remap01(edge0, edge1, x);
  return t * t * (3 - 2 * t);
}

function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = remap01(edge0, edge1, x);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function resolvePhase(u: number): { phase: PhaseNumber; phaseName: PhaseName } {
  if (u < PHASE_RANGES.anticipation[1]) {
    return { phase: 1, phaseName: "Anticipation" };
  }
  if (u < PHASE_RANGES.buildup[1]) {
    return { phase: 2, phaseName: "Buildup" };
  }
  if (u < PHASE_RANGES.collapse[1]) {
    return { phase: 3, phaseName: "Collapse" };
  }
  return { phase: 4, phaseName: "Detonation" };
}

/**
 * Pure deterministic evaluation of the 4-phase singularity sequence at normalized progress `u` in [0, 1].
 */
export function evaluateTimeline(rawU: number): TimelineState {
  const u = clampUnit(rawU);
  const { phase, phaseName } = resolvePhase(u);

  // Mage vertical hover: 0.6 baseline -> 2.4 peak in collapse -> settles to ~0.78
  const riseAnticipation = smootherstep(0.02, 0.24, u);
  const riseBuildup = smootherstep(0.24, 0.68, u);
  const floatEnvelope = smootherstep(0.05, 0.2, u) * (1 - smootherstep(0.88, 1.0, u));
  const subtleFloat = Math.sin(u * Math.PI * 6) * 0.05 * floatEnvelope;
  const descent = smootherstep(0.77, 0.98, u);
  const baseHover = 0.6 + 0.45 * riseAnticipation + 1.35 * riseBuildup;
  const mageHoverY = clamp(lerp(baseHover, 0.78, descent) + subtleFloat, 0.6, 2.4);

  // Astrolabe unfold & angular speed
  const astrolabeUnfold = clamp(
    smootherstep(0.04, 0.42, u) * (1 - 0.85 * smootherstep(0.86, 1.0, u)),
    0,
    1,
  );
  const spinBuildup = smootherstep(0.08, 0.64, u);
  const spinCollapse = smootherstep(0.62, 0.75, u) * (1 - smootherstep(0.755, 0.84, u));
  const spinDecay = 1 - smootherstep(0.77, 0.98, u);
  const astrolabeSpeed = 0.35 + 3.1 * spinBuildup * spinDecay + 4.4 * spinCollapse;

  // Sanctuary floor runes
  const runeReveal = clamp(
    smootherstep(0.06, 0.34, u) * (1 - 0.6 * smootherstep(0.84, 1.0, u)),
    0,
    1,
  );

  // Collapse pinch & Vacuum Dip (peaks at u = 0.75 and holds dark trough through u = 0.76)
  const collapsePinch =
    smootherstep(0.62, 0.75, u) * (1 - smootherstep(0.76, 0.768, u));

  const vacuumDip =
    smootherstep(0.732, 0.75, u) * (1 - smootherstep(0.76, 0.766, u));

  const iblDipEnvelope =
    smootherstep(0.732, 0.75, u) * (1 - smootherstep(0.76, 0.79, u));
  const iblMultiplier = lerp(1.0, 0.04, iblDipEnvelope);

  // Singularity core radius: grows to ~3.8, pinches smoothly to 0 by u = 0.76, residual pulse then fades
  const growthRadius = 3.8 * smootherstep(0.08, 0.64, u);
  const pinchShrink = 1 - smootherstep(0.67, 0.76, u);
  const postBlastResidual =
    0.85 * smootherstep(0.76, 0.785, u) * (1 - smootherstep(0.82, 0.96, u));
  const singularityRadius =
    u < 0.76 ? growthRadius * pinchShrink : Math.max(0, postBlastResidual);

  // Accretion disk energy
  const accretionRamp = 1.65 * smootherstep(0.12, 0.72, u);
  const accretionDip = 1 - 0.82 * vacuumDip;
  const accretionBlast = 1.15 * smootherstep(0.76, 0.77, u) * (1 - smootherstep(0.79, 0.96, u));
  const accretionSettle = 1 - 0.85 * smootherstep(0.8, 1.0, u);
  const accretionEnergy = accretionRamp * accretionDip * accretionSettle + accretionBlast;

  // Singularity shader intensity
  const intensityBuildup = 1.35 * smootherstep(0.08, 0.66, u);
  const intensitySurge = 0.95 * smootherstep(0.62, 0.732, u) * (1 - vacuumDip);
  const intensityFlash = 3.4 * smootherstep(0.76, 0.764, u) * (1 - smootherstep(0.772, 0.96, u));
  const singularityIntensity =
    (intensityBuildup + intensitySurge) * (1 - 0.88 * vacuumDip) * (1 - smootherstep(0.76, 0.96, u)) +
    intensityFlash;

  // Detonation-only transients (strictly 0 for u < 0.76)
  let chromaticAberration = 0;
  let cameraShake = 0;
  let shockwaveProgress = 0;

  if (u >= 0.76) {
    const detProgress = (u - 0.76) / 0.24;
    const caAttack = smoothstep(0.76, 0.762, u);
    const caDecay = Math.pow(1 - smootherstep(0.765, 0.84, u), 1.4);
    chromaticAberration = caAttack * caDecay;

    const shakeAttack = smoothstep(0.76, 0.762, u);
    const shakeDecay = Math.exp(-detProgress * 11) * (1 - smoothstep(0.92, 0.98, u));
    cameraShake = shakeAttack * shakeDecay;

    const shockT = remap01(0.76, 0.96, u);
    shockwaveProgress = 1 - (1 - shockT) * (1 - shockT);
  }

  // Camera FOV: 45 baseline -> 58 punch at detonation -> 48 settle
  const fovPunch = smootherstep(0.748, 0.762, u);
  const fovSettle = smootherstep(0.766, 0.94, u);
  const cameraFov = lerp(lerp(45, 58, fovPunch), 48, fovSettle);

  // Singularity dynamic light color & intensity (candela scale 0..3200)
  let singularityLightColor: Vec3Tuple;
  if (u < 0.62) {
    singularityLightColor = lerpColor(COLOR_DORMANT, COLOR_VIOLET, smootherstep(0.05, 0.55, u));
  } else if (u < 0.76) {
    const toPeak = lerpColor(COLOR_VIOLET, COLOR_CYAN_WHITE, smootherstep(0.62, 0.73, u));
    singularityLightColor = lerpColor(toPeak, COLOR_VACUUM, vacuumDip);
  } else {
    const postVacuum = lerpColor(COLOR_VACUUM, COLOR_GOLD_BLAST, smootherstep(0.76, 0.765, u));
    singularityLightColor = lerpColor(postVacuum, COLOR_EMBER_SETTLE, smootherstep(0.8, 0.98, u));
  }

  const lightPreDip =
    (40 + 1100 * smootherstep(0.08, 0.64, u) + 520 * smootherstep(0.62, 0.73, u)) *
    (1 - 0.96 * vacuumDip) *
    (1 - smootherstep(0.76, 0.88, u));
  const lightFlash =
    u >= 0.76
      ? 3050 * smoothstep(0.76, 0.764, u) * Math.pow(1 - smootherstep(0.768, 0.98, u), 1.35) +
        140 * smootherstep(0.77, 0.85, u)
      : 0;
  const singularityLightIntensity = clamp(lightPreDip + lightFlash, 0, 3200);

  return {
    u,
    phase,
    phaseName,
    mageHoverY,
    astrolabeUnfold,
    astrolabeSpeed,
    runeReveal,
    singularityRadius,
    singularityIntensity,
    accretionEnergy,
    collapsePinch,
    vacuumDip,
    iblMultiplier,
    chromaticAberration,
    cameraFov,
    cameraShake,
    shockwaveProgress,
    singularityLightColor,
    singularityLightIntensity,
  };
}

/**
 * Pure deterministic transform offset & rotation for sanctuary monolith `index` of `count`.
 * Spirals inward toward (0, 11.5, 0) during Phase 2-3, rebounds on detonation, and recovers cleanly at u = 0 and u = 1.
 */
export function evaluateMonolithTransform(
  index: number,
  count: number,
  rawU: number,
  basePos: Vec3Tuple,
): MonolithTransform {
  const u = clampUnit(rawU);
  const safeCount = Math.max(1, count);
  const angleSeed = (index / safeCount) * Math.PI * 2;
  const harmonicOffset = ((index % 5) - 2) * 0.08;

  // Master envelope ensures exact 0 offset/rotation at u = 0 and u = 1
  const riseEnv = smootherstep(0.14, 0.45, u);
  const settleEnv = 1 - smootherstep(0.78, 0.98, u);
  const env = riseEnv * settleEnv;

  if (env <= 0) {
    return {
      offset: [0, 0, 0],
      rot: [0, 0, 0],
    };
  }

  // Helical swirl & inward contraction peaking in Phase 3
  const swirlProgress = smootherstep(0.2, 0.75, u);
  const blastPulse =
    u >= 0.76 ? smootherstep(0.76, 0.8, u) * (1 - smootherstep(0.84, 0.98, u)) : 0;

  const swirlAngle = env * (swirlProgress * 1.15 * Math.PI * (0.7 + 0.15 * Math.sin(angleSeed)) - blastPulse * 0.45);
  const radialScale = 1 - env * (0.22 * swirlProgress - 0.14 * blastPulse);

  const cosA = Math.cos(swirlAngle);
  const sinA = Math.sin(swirlAngle);

  const relX = basePos[0] - SINGULARITY_CENTER[0];
  const relZ = basePos[2] - SINGULARITY_CENTER[2];

  const rotatedX = (relX * cosA - relZ * sinA) * radialScale;
  const rotatedZ = (relX * sinA + relZ * cosA) * radialScale;

  const targetYDelta = SINGULARITY_CENTER[1] - basePos[1];
  const verticalLift =
    env *
    (0.36 * targetYDelta * (0.55 + 0.45 * swirlProgress) +
      0.65 * Math.sin(angleSeed * 2 + u * Math.PI * 3) * (0.6 + 0.4 * harmonicOffset));

  const offset: Vec3Tuple = [
    rotatedX - relX,
    verticalLift,
    rotatedZ - relZ,
  ];

  const rot: Vec3Tuple = [
    env * (0.28 * Math.sin(angleSeed + swirlProgress * 2.4) + 0.18 * blastPulse),
    swirlAngle * 0.65,
    env * (0.22 * Math.cos(angleSeed + swirlProgress * 2.1)),
  ];

  return { offset, rot };
}
