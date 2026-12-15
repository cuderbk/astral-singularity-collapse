import type { CameraMode } from "./cameraDirector";
import type { PhaseNumber } from "./timeline";

export interface HUDCallbacks {
  onCast: () => void;
  onTogglePlay: () => void;
  onScrub: (u: number) => void;
  onJumpPhase: (phase: PhaseNumber) => void;
  onToggleSlowMo: () => void;
  onToggleCameraMode: () => void;
}

export interface HUDTelemetry {
  fps: number;
  backend: "WebGPU" | "WebGL2 Fallback";
  particleCount: number;
  u: number;
  phase: PhaseNumber;
  phaseName: string;
  playing: boolean;
  slowMo: boolean;
  cameraMode: CameraMode;
}

export interface HUDHandle {
  update: (telemetry: HUDTelemetry) => void;
  setVisible: (visible: boolean) => void;
  dispose: () => void;
}

const PHASE_BUTTON_SPECS: ReadonlyArray<{ phase: PhaseNumber; label: string }> = [
  { phase: 1, label: "1. Anticipation" },
  { phase: 2, label: "2. Buildup" },
  { phase: 3, label: "3. Collapse" },
  { phase: 4, label: "4. Detonate" },
];

function formatParticleCount(count: number): string {
  if (count >= 1000) {
    return `${Math.round(count / 1000)}k`;
  }
  return `${count}`;
}

export function createHUD(container: HTMLElement, callbacks: HUDCallbacks): HUDHandle {
  const root = document.createElement("div");
  root.className = "hud-root";

  const params = new URLSearchParams(window.location.search);
  if (params.get("hud") === "0") {
    root.classList.add("is-hidden");
  }

  // --- Top-left compact title + live telemetry badge ---
  const topbar = document.createElement("div");
  topbar.className = "hud-topbar";

  const titleEl = document.createElement("div");
  titleEl.className = "hud-title";
  titleEl.textContent = "ASTRAL SINGULARITY COLLAPSE";

  const telemetryGroup = document.createElement("div");
  telemetryGroup.className = "hud-telemetry";

  const fpsBadge = document.createElement("span");
  fpsBadge.className = "hud-badge hud-badge-metric";
  fpsBadge.textContent = "60 FPS";

  const backendBadge = document.createElement("span");
  backendBadge.className = "hud-badge";
  backendBadge.textContent = "WebGPU";

  const particlesBadge = document.createElement("span");
  particlesBadge.className = "hud-badge hud-badge-metric";
  particlesBadge.textContent = "60k";

  const phaseBadge = document.createElement("span");
  phaseBadge.className = "hud-badge hud-badge-gold";
  phaseBadge.textContent = "Anticipation";

  telemetryGroup.append(fpsBadge, backendBadge, particlesBadge, phaseBadge);
  topbar.append(titleEl, telemetryGroup);

  // --- Bottom-center sleek control bar ---
  const controls = document.createElement("div");
  controls.className = "hud-controls";

  const castBtn = document.createElement("button");
  castBtn.type = "button";
  castBtn.className = "hud-btn hud-btn-cast";
  castBtn.textContent = "Cast / Replay";

  const playBtn = document.createElement("button");
  playBtn.type = "button";
  playBtn.className = "hud-btn";
  playBtn.textContent = "Pause";

  const scrubberWrap = document.createElement("div");
  scrubberWrap.className = "hud-scrubber-wrap";

  const scrubber = document.createElement("input");
  scrubber.type = "range";
  scrubber.className = "hud-scrubber";
  scrubber.min = "0";
  scrubber.max = "1000";
  scrubber.step = "1";
  scrubber.value = "0";
  scrubber.setAttribute("aria-label", "Timeline progress");

  const percentLabel = document.createElement("span");
  percentLabel.className = "hud-meta";
  percentLabel.textContent = "0%";

  scrubberWrap.append(scrubber, percentLabel);

  const phaseRow = document.createElement("div");
  phaseRow.className = "hud-phase-group";
  const phaseButtons = new Map<PhaseNumber, HTMLButtonElement>();

  for (const spec of PHASE_BUTTON_SPECS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "hud-btn hud-btn-phase";
    btn.textContent = spec.label;
    phaseButtons.set(spec.phase, btn);
    phaseRow.appendChild(btn);
  }

  const slowMoBtn = document.createElement("button");
  slowMoBtn.type = "button";
  slowMoBtn.className = "hud-btn";
  slowMoBtn.textContent = "1.0x";

  const cameraBtn = document.createElement("button");
  cameraBtn.type = "button";
  cameraBtn.className = "hud-btn";
  cameraBtn.textContent = "Director";

  controls.append(castBtn, playBtn, scrubberWrap, phaseRow, slowMoBtn, cameraBtn);
  root.append(topbar, controls);
  container.appendChild(root);

  // --- Event listeners ---
  let isScrubbing = false;

  const onCastClick = () => callbacks.onCast();
  const onPlayClick = () => callbacks.onTogglePlay();
  const onSlowMoClick = () => callbacks.onToggleSlowMo();
  const onCameraClick = () => callbacks.onToggleCameraMode();

  const onScrubStart = () => {
    isScrubbing = true;
  };
  const onScrubEnd = () => {
    isScrubbing = false;
  };
  const onScrubInput = () => {
    const u = Number(scrubber.value) / 1000;
    percentLabel.textContent = `${Math.round(u * 100)}%`;
    callbacks.onScrub(u);
  };

  castBtn.addEventListener("click", onCastClick);
  playBtn.addEventListener("click", onPlayClick);
  slowMoBtn.addEventListener("click", onSlowMoClick);
  cameraBtn.addEventListener("click", onCameraClick);
  scrubber.addEventListener("pointerdown", onScrubStart);
  scrubber.addEventListener("pointerup", onScrubEnd);
  scrubber.addEventListener("change", onScrubEnd);
  scrubber.addEventListener("input", onScrubInput);

  const phaseClickHandlers = new Map<HTMLButtonElement, () => void>();
  for (const [phase, btn] of phaseButtons) {
    const handler = () => callbacks.onJumpPhase(phase);
    phaseClickHandlers.set(btn, handler);
    btn.addEventListener("click", handler);
  }

  const update = (telemetry: HUDTelemetry): void => {
    fpsBadge.textContent = `${Math.round(telemetry.fps)} FPS`;
    backendBadge.textContent = telemetry.backend;
    particlesBadge.textContent = formatParticleCount(telemetry.particleCount);
    phaseBadge.textContent = telemetry.phaseName;

    playBtn.textContent = telemetry.playing ? "Pause" : "Play";
    playBtn.classList.toggle("is-active", !telemetry.playing);

    slowMoBtn.textContent = telemetry.slowMo ? "0.25x" : "1.0x";
    slowMoBtn.classList.toggle("is-active", telemetry.slowMo);

    cameraBtn.textContent = telemetry.cameraMode === "director" ? "Director" : "Free Orbit";
    cameraBtn.classList.toggle("is-active", telemetry.cameraMode === "orbit");

    if (!isScrubbing) {
      scrubber.value = String(Math.round(telemetry.u * 1000));
    }
    percentLabel.textContent = `${Math.round(telemetry.u * 100)}%`;

    for (const [phase, btn] of phaseButtons) {
      btn.classList.toggle("is-active", phase === telemetry.phase);
    }
  };

  const setVisible = (visible: boolean): void => {
    root.classList.toggle("is-hidden", !visible);
  };

  const dispose = (): void => {
    castBtn.removeEventListener("click", onCastClick);
    playBtn.removeEventListener("click", onPlayClick);
    slowMoBtn.removeEventListener("click", onSlowMoClick);
    cameraBtn.removeEventListener("click", onCameraClick);
    scrubber.removeEventListener("pointerdown", onScrubStart);
    scrubber.removeEventListener("pointerup", onScrubEnd);
    scrubber.removeEventListener("change", onScrubEnd);
    scrubber.removeEventListener("input", onScrubInput);

    for (const [btn, handler] of phaseClickHandlers) {
      btn.removeEventListener("click", handler);
    }
    phaseClickHandlers.clear();
    root.remove();
  };

  return {
    update,
    setVisible,
    dispose,
  };
}
