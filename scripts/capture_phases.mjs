import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const VERIFICATION_DIR = path.join(ROOT_DIR, "verification");

const PREVIEW_PORT = 4173;
const PREVIEW_URL = `http://127.0.0.1:${PREVIEW_PORT}`;
const DEBUG_PORT = 9229;
const VIEWPORT = { width: 1280, height: 720 };

const PHASES = [
  { u: 0.15, file: "phase1_u015.png", label: "Phase 1 (Anticipation)" },
  { u: 0.45, file: "phase2_u045.png", label: "Phase 2 (Buildup)" },
  { u: 0.75, file: "phase3_u075.png", label: "Phase 3 (Vacuum Dip / Collapse)" },
  { u: 0.85, file: "phase4_u085.png", label: "Phase 4 (Detonation)" },
];

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    "No Chromium/Chrome/Edge executable found. Set CHROME_PATH environment variable.",
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // retry
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CDPClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();

    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message}`));
          } else {
            entry.resolve(msg.result);
          }
        }
      } else if (msg.method) {
        const set = this.listeners.get(msg.method);
        if (set) {
          for (const fn of set) fn(msg.params);
        }
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) {
      this.listeners.set(method, new Set());
    }
    this.listeners.get(method).add(fn);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalAsync(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      const desc =
        result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        "Evaluation error";
      throw new Error(desc);
    }
    return result.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function connectCDP(debugPort, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let target = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      if (res.ok) {
        const targets = await res.json();
        target = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (target) break;
      }
    } catch {
      // retry
    }
    await sleep(200);
  }
  if (!target) {
    throw new Error(`Timed out waiting for CDP page target on port ${debugPort}`);
  }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", (err) => reject(new Error(`CDP WebSocket error: ${err}`)), {
      once: true,
    });
  });
  return new CDPClient(ws);
}

async function navigateAndWaitForLoad(cdp, url, timeoutMs = 20000) {
  let resolveLoad;
  const loadPromise = new Promise((resolve) => {
    resolveLoad = resolve;
  });
  const onLoad = () => {
    if (resolveLoad) {
      const fn = resolveLoad;
      resolveLoad = null;
      fn();
    }
  };
  cdp.on("Page.loadEventFired", onLoad);
  try {
    await cdp.send("Page.navigate", { url });
    await Promise.race([
      loadPromise,
      sleep(timeoutMs).then(() => {
        throw new Error(`Timed out waiting for Page.loadEventFired on ${url}`);
      }),
    ]);
  } finally {
    const set = cdp.listeners.get("Page.loadEventFired");
    if (set) set.delete(onLoad);
  }
}

async function waitForAppReady(cdp, timeoutMs = 30000) {
  const ready = await cdp.evalAsync(`
    new Promise((resolve, reject) => {
      const start = performance.now();
      const check = () => {
        if (window.__APP__) {
          resolve(true);
          return;
        }
        if (performance.now() - start > ${timeoutMs}) {
          reject(new Error("Timed out waiting for window.__APP__"));
          return;
        }
        setTimeout(check, 100);
      };
      check();
    })
  `);
  if (!ready) throw new Error("window.__APP__ did not initialize");
}

async function waitAnimationFrames(cdp, count = 4) {
  await cdp.evalAsync(`
    new Promise((resolve) => {
      let remaining = ${count};
      const tick = () => {
        if (--remaining <= 0) resolve(true);
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })
  `);
}

async function capturePng(cdp, outPath) {
  const { data } = await cdp.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
  });
  await fsp.writeFile(outPath, Buffer.from(data, "base64"));
}

async function killProcessTree(proc) {
  if (!proc || proc.killed || proc.exitCode !== null) return;
  if (process.platform === "win32") {
    await new Promise((resolve) => {
      const killer = spawn("taskkill", ["/pid", String(proc.pid), "/T", "/F"], {
        stdio: "ignore",
      });
      killer.on("close", resolve);
      killer.on("error", resolve);
    });
  } else {
    proc.kill("SIGTERM");
  }
}

async function main() {
  await fsp.mkdir(VERIFICATION_DIR, { recursive: true });
  const browserPath = findBrowserExecutable();
  const userDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), "astral-capture-"));

  const viteBin = path.join(ROOT_DIR, "node_modules", "vite", "bin", "vite.js");
  let previewProc = null;
  let browserProc = null;
  let cdp = null;

  const consoleErrors = [];
  const consoleWarnings = [];
  const pageErrors = [];

  try {
    // 1. Start Vite preview server
    previewProc = spawn(
      process.execPath,
      [viteBin, "preview", "--port", String(PREVIEW_PORT), "--strictPort", "--host", "127.0.0.1"],
      {
        cwd: ROOT_DIR,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    previewProc.stderr.on("data", (chunk) => {
      const text = chunk.toString().trim();
      if (text) console.error("[vite preview stderr]", text);
    });

    await waitForHttp(PREVIEW_URL, 15000);
    console.log(`[capture] Vite preview listening at ${PREVIEW_URL}`);

    // 2. Launch headless Chromium/Edge with WebGPU enabled
    const browserArgs = [
      "--headless=new",
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${userDataDir}`,
      `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--enable-unsafe-webgpu",
      "--ignore-gpu-blocklist",
      "--use-gl=angle",
      "--use-angle=d3d11",
      "--enable-gpu",
      "about:blank",
    ];

    browserProc = spawn(browserPath, browserArgs, {
      stdio: ["ignore", "pipe", "pipe"],
    });

    cdp = await connectCDP(DEBUG_PORT, 20000);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Log.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: VIEWPORT.width,
      height: VIEWPORT.height,
      deviceScaleFactor: 1,
      mobile: false,
    });

    cdp.on("Runtime.consoleAPICalled", (params) => {
      const text = (params.args || [])
        .map((a) => a.value ?? a.description ?? a.type)
        .join(" ");
      if (params.type === "error") {
        consoleErrors.push(text);
        console.error(`[browser console.error] ${text}`);
      } else if (params.type === "warning") {
        consoleWarnings.push(text);
      }
    });

    cdp.on("Runtime.exceptionThrown", (params) => {
      const d = params.exceptionDetails;
      const text = d?.exception?.description || d?.text || "Uncaught exception";
      pageErrors.push(text);
      console.error(`[browser pageerror] ${text}`);
    });

    cdp.on("Log.entryAdded", (params) => {
      const entry = params.entry;
      if (entry?.level === "error") {
        const text = `${entry.source}: ${entry.text}`;
        consoleErrors.push(text);
        console.error(`[browser log.error] ${text}`);
      }
    });

    // 3. Navigate to primary WebGPU run
    console.log("[capture] Loading primary run (?u=0.15&paused=1)...");
    await navigateAndWaitForLoad(cdp, `${PREVIEW_URL}/?u=0.15&paused=1`);
    await waitForAppReady(cdp, 30000);
    await waitAnimationFrames(cdp, 5);

    const results = [];

    for (const phase of PHASES) {
      await cdp.evalAsync(`
        (() => {
          window.__APP__.setPaused(true);
          window.__APP__.seek(${phase.u});
          return true;
        })()
      `);
      await waitAnimationFrames(cdp, 4);
      const telemetry = await cdp.evalAsync("window.__APP__.getTelemetry()");
      const outPath = path.join(VERIFICATION_DIR, phase.file);
      await capturePng(cdp, outPath);
      results.push({ label: phase.label, file: phase.file, telemetry });
      console.log(
        `[capture] ${phase.file} | backend=${telemetry.backend} | particles=${telemetry.particleCount} (${telemetry.particleMode}) | phase=${telemetry.phase} (${telemetry.phaseName}) | u=${telemetry.u.toFixed(2)}`,
      );
    }

    // 4. Navigate to WebGL2 fallback run
    const primaryErrorCount = consoleErrors.length + pageErrors.length;
    console.log("[capture] Loading WebGL2 fallback (?forceWebGL=1&u=0.45&paused=1)...");
    await navigateAndWaitForLoad(cdp, `${PREVIEW_URL}/?forceWebGL=1&u=0.45&paused=1`);
    await waitForAppReady(cdp, 30000);
    await waitAnimationFrames(cdp, 5);

    const fallbackTelemetry = await cdp.evalAsync("window.__APP__.getTelemetry()");
    const fallbackFile = "webgl2_fallback_u045.png";
    await capturePng(cdp, path.join(VERIFICATION_DIR, fallbackFile));
    results.push({
      label: "WebGL2 Fallback (u=0.45)",
      file: fallbackFile,
      telemetry: fallbackTelemetry,
    });
    console.log(
      `[capture] ${fallbackFile} | backend=${fallbackTelemetry.backend} | particles=${fallbackTelemetry.particleCount} (${fallbackTelemetry.particleMode}) | phase=${fallbackTelemetry.phase} (${fallbackTelemetry.phaseName}) | u=${fallbackTelemetry.u.toFixed(2)}`,
    );

    const totalErrors = consoleErrors.length + pageErrors.length;
    console.log("\n=== CAPTURE SUMMARY ===");
    console.log(
      JSON.stringify(
        {
          browser: path.basename(browserPath),
          viewport: VIEWPORT,
          primaryErrors: primaryErrorCount,
          totalConsoleErrors: consoleErrors.length,
          totalPageErrors: pageErrors.length,
          totalWarnings: consoleWarnings.length,
          consoleErrors,
          pageErrors,
          captures: results,
        },
        null,
        2,
      ),
    );

    if (totalErrors > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (cdp) cdp.close();
    await killProcessTree(browserProc);
    await killProcessTree(previewProc);
    await fsp.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error("[capture] FATAL:", err);
  process.exit(1);
});
