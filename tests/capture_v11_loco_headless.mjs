#!/usr/bin/env node
// Zero-Focus-Steal Headless WebGPU Visual & Telemetry Capture Harness for cat-3d-webgpu v11.1
//
// Launches macOS / Linux Chrome with `--headless=new --enable-unsafe-webgpu` (zero visible window,
// zero window-focus theft), connects directly via Chrome DevTools Protocol (CDP) using Node's native
// WebSocket, and captures:
//   1. `side_fixed_16frames.json` + individual JPEGs -> composed into a 4x4 labeled contact sheet
//      of 16 consecutive frames from a 100% WORLD-FIXED SIDE-VIEW CAMERA across:
//        Stand -> 4-Beat Slow Walk -> Stopping Foot-Plant -> Pelvis-Back-Down Sit -> Stand -> Mid-Swing Stop
//   2. `hero_default_6frames` -> composed into a 3x2 labeled contact sheet from the DEFAULT HERO CAMERA
//      with real DOM button clicks (`散步`, `停步`, `坐下`, `站立`) and `?cam=side` URL preset verification.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_DIR = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const OUT_DIR = path.resolve(process.argv[3] || path.join(os.tmpdir(), 'cat3d_v11_loco_verify'));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wgsl': 'text/plain; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

// Minimal static HTTP server for local headless verification
function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const cleanUrl = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = cleanUrl === '/' ? '/index.html' : cleanUrl;
      const fp = path.resolve(rootDir, '.' + rel);
      if (!fp.startsWith(rootDir) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fp).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(fp).pipe(res);
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      resolve({ server: srv, port: srv.address().port });
    });
  });
}

function findChromeBinary() {
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('Google Chrome executable not found for headless WebGPU capture');
}

// Launch Chrome in `--headless=new` mode and resolve its DevTools WebSocket browser endpoint
function launchHeadlessChrome(userDataDir) {
  const chromeBin = findChromeBinary();
  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--disable-gpu-sandbox',
      '--enable-unsafe-webgpu',
      '--window-size=1280,720',
      '--hide-scrollbars',
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  return new Promise((resolve, reject) => {
    let stderrBuf = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`Timed out waiting for Chrome DevTools WS URL. stderr=${stderrBuf}`));
    }, 15000);

    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ proc, wsUrl: m[1] });
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited prematurely (${code}): ${stderrBuf}`));
    });
  });
}

// Minimal Promise-based CDP client using Node 24's built-in WebSocket
class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.pageErrors.push(msg.params?.exceptionDetails?.text || 'exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        this.consoleErrors.push((msg.params.args || []).map((a) => a.value || a.description || '').join(' '));
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  async evalJs(sessionId, expression) {
    const res = await this.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      sessionId
    );
    if (res.exceptionDetails) {
      throw new Error(`JS eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  async screenshotJpeg(sessionId, outPath, quality = 92) {
    const res = await this.send('Page.captureScreenshot', { format: 'jpeg', quality }, sessionId);
    fs.writeFileSync(outPath, Buffer.from(res.data, 'base64'));
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'cat3d_chrome_'));
  const { server, port } = await startStaticServer(REPO_DIR);
  const baseUrl = `http://127.0.0.1:${port}`;
  let chromeProc = null;
  let cdp = null;

  try {
    const launched = await launchHeadlessChrome(tmpProfile);
    chromeProc = launched.proc;
    cdp = new CDPClient(launched.wsUrl);
    await cdp.connect();

    const { targetId } = await cdp.send('Target.createTarget', { url: `${baseUrl}/index.html?auto=0` });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280, height: 720, deviceScaleFactor: 1, mobile: false,
    }, sessionId);

    // Wait for window.cat3d WebGPU initialization
    for (let i = 0; i < 120; i++) {
      const ready = await cdp.evalJs(sessionId, `Boolean(window.cat3d && window.cat3d.stats().frameIdx > 3)`);
      if (ready) break;
      await new Promise((r) => setTimeout(r, 80));
    }

    const initStats = await cdp.evalJs(sessionId, `window.cat3d.stats()`);
    console.log('[headless-webgpu] Adapter & initial stats:', JSON.stringify({
      vendor: initStats.adapterVendor,
      arch: initStats.adapterArch,
      bones: initStats.bones,
      shells: initStats.shells,
      gpuErrors: initStats.gpuErrors,
    }));

    // Helper: wait 2 requestAnimationFrame ticks so WebGPU renders the exact updated simulation pose
    const waitRaf2 = () => cdp.evalJs(
      sessionId,
      `new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)))`
    );

    // =========================================================================
    // SUITE 1: 16 CONSECUTIVE FRAMES FROM A WORLD-FIXED SIDE-VIEW CAMERA
    // =========================================================================
    // Hide HUD temporarily for unobstructed side-profile biomechanical inspection of all 4 paws & pelvis
    await cdp.evalJs(sessionId, `
      document.querySelectorAll('.hud-tl,.hud-tr,.hud-bc,.hint-bl,.tv-bar,.toast-pill').forEach(el => el.style.visibility = 'hidden');
      window.cat3d.setAutoMode(false);
      window.cat3d.setSimPaused(true);
      window.cat3d.setHeadAngles(0, 0, 0);
      window.cat3d.setPose(0.0, -0.26, 0.0);
      window.cat3d.setAction('idle', true);
      // Lock camera 100% stationary in world space perpendicular (+X right side looking at corridor z=[-0.26..+0.34])
      window.cat3d.setFixedSideCamera({ side: 'right', x: 0.0, z: 0.04, headingYaw: 0.0, dist: 0.96, pitch: 0.045, targetHeight: 0.175 });
    `);
    await waitRaf2();

    const sideRecords = [];
    const snapSide = async (idx, tag) => {
      await waitRaf2();
      const fn = `side_${String(idx).padStart(2, '0')}.jpg`;
      await cdp.screenshotJpeg(sessionId, path.join(OUT_DIR, fn), 93);
      const st = await cdp.evalJs(sessionId, `({ stats: window.cat3d.stats(), tele: window.cat3d.locomotionTelemetry() })`);
      const label = `${String(idx).padStart(2, '0')}. ${tag} | ${st.tele.phaseName} sit=${st.tele.sitProgress.toFixed(2)}`;
      sideRecords.push({ file: fn, label, stats: st.stats, tele: st.tele });
    };

    // Frame 01: Initial neutral 4-paw Stand
    await snapSide(1, 'Stand t=0.00s');

    // Command 0.58m walk along +Z settling into 'sit' on arrival
    await cdp.evalJs(sessionId, `window.cat3d.walkTo(0.0, 0.32, 'sit', 0.0); window.cat3d.setHeadAngles(0, 0, 0);`);

    // Frames 02..07: Six consecutive slow-walk frames (every 0.24s) showing 4-beat low lift & zero world slip
    for (let k = 2; k <= 7; k++) {
      await cdp.evalJs(sessionId, `window.cat3d.stepSim(0.24)`);
      await snapSide(k, `Walk t=${((k - 1) * 0.24).toFixed(2)}s`);
    }

    // Step forward deterministically (simPaused=true -> zero wall-clock drift!) to capture:
    //   08: Stop-Brake (stopping phase entry)
    //   09: Stop-Settled (4 paws planted at stop end / sit=0.05)
    //   10: Sit-Sink Early (sit ~ 0.35)
    //   11: Sit-Sink Late  (sit ~ 0.72)
    //   12: Full Seated    (sit = 1.00)
    let curTime = 6 * 0.24;
    for (let guard = 0; guard < 80; guard++) {
      const ph = await cdp.evalJs(sessionId, `window.cat3d.locomotionTelemetry().phaseName`);
      if (ph === 'stopping' || ph === 'sitting_down') break;
      await cdp.evalJs(sessionId, `window.cat3d.stepSim(0.04)`);
      curTime += 0.04;
    }
    await snapSide(8, `Stop-Brake t=${curTime.toFixed(2)}s`);

    for (let guard = 0; guard < 40; guard++) {
      const ph = await cdp.evalJs(sessionId, `window.cat3d.locomotionTelemetry().phaseName`);
      if (ph === 'sitting_down') break;
      await cdp.evalJs(sessionId, `window.cat3d.stepSim(0.03)`);
      curTime += 0.03;
    }
    await snapSide(9, `Stop-Plant t=${curTime.toFixed(2)}s`);

    await cdp.evalJs(sessionId, `window.cat3d.stepSim(0.22)`);
    curTime += 0.22;
    await snapSide(10, `Sit-Sink1 t=${curTime.toFixed(2)}s`);

    await cdp.evalJs(sessionId, `window.cat3d.stepSim(0.24)`);
    curTime += 0.24;
    await snapSide(11, `Sit-Sink2 t=${curTime.toFixed(2)}s`);

    await cdp.evalJs(sessionId, `window.cat3d.stepSim(0.32)`);
    curTime += 0.32;
    await snapSide(12, `Seated t=${curTime.toFixed(2)}s`);

    // Frames 13..14: Return to Standing ('回归站立', front paws stay locked on rug!)
    await cdp.evalJs(sessionId, `window.cat3d.setAction('idle', false); window.cat3d.stepSim(0.28);`);
    curTime += 0.28;
    await snapSide(13, `Rise-Mid t=${curTime.toFixed(2)}s`);

    await cdp.evalJs(sessionId, `window.cat3d.stepSim(0.36)`);
    curTime += 0.36;
    await snapSide(14, `Back-Stand t=${curTime.toFixed(2)}s`);

    // Frames 15..16: Repeated Switch -> Walk again -> explicit Stop mid-swing -> settled Stand
    await cdp.evalJs(sessionId, `window.cat3d.setPose(0.0, -0.04, 0.0); window.cat3d.setAction('walk', false); window.cat3d.setHeadAngles(0, 0, 0);`);
    await cdp.evalJs(sessionId, `window.cat3d.stepSim(0.42)`);
    await snapSide(15, `Re-Walk Mid-Stride`);

    await cdp.evalJs(sessionId, `window.cat3d.stop('idle'); window.cat3d.stepSim(0.42);`);
    await snapSide(16, `Explicit Stop -> Stand`);

    // =========================================================================
    // SUITE 2: 6 DEFAULT HERO CAMERA & REAL DOM UI CLICK FRAMES (HUD VISIBLE!)
    // =========================================================================
    await cdp.evalJs(sessionId, `
      document.querySelectorAll('.hud-tl,.hud-tr,.hud-bc,.hint-bl,.tv-bar,.toast-pill').forEach(el => el.style.visibility = '');
      window.cat3d.setSimPaused(true);
      window.cat3d.clearHeadAngles();
      window.cat3d.resetPosePos();
      window.cat3d.setCameraMode('default', { instant: true });
      window.cat3d.setAction('idle', true);
    `);
    await waitRaf2();

    const heroRecords = [];
    const snapHero = async (idx, tag) => {
      await waitRaf2();
      const fn = `hero_${String(idx).padStart(2, '0')}.jpg`;
      await cdp.screenshotJpeg(sessionId, path.join(OUT_DIR, fn), 92);
      const st = await cdp.evalJs(sessionId, `window.cat3d.stats()`);
      heroRecords.push({ file: fn, label: `${idx}. ${tag} (${st.locoPhase})`, stats: st });
    };

    // 1. Default Hero Stand
    await snapHero(1, 'Default Cam: Stand [idle]');

    // 2. Real DOM click on '散步'
    await cdp.evalJs(sessionId, `document.querySelector('[data-action="walk"]').click(); window.cat3d.stepSim(0.65);`);
    await snapHero(2, 'Click [散步]: 4-Beat Low-Lift Walk');

    // 3. Real DOM click on '#btnStop' ('停步')
    await cdp.evalJs(sessionId, `document.getElementById('btnStop').click(); window.cat3d.stepSim(0.10);`);
    await snapHero(3, 'Click [停步]: Stopping Settle');

    // 4. Real DOM click on '坐下'
    await cdp.evalJs(sessionId, `window.cat3d.stepSim(0.35); document.querySelector('[data-action="sit"]').click(); window.cat3d.stepSim(0.70);`);
    await snapHero(4, 'Click [坐下]: Pelvis-Back-Down Sit');

    // 5. Real DOM click on '站立' ('回归站立')
    await cdp.evalJs(sessionId, `document.querySelector('[data-action="idle"]').click(); window.cat3d.stepSim(0.65);`);
    await snapHero(5, 'Click [站立]: Return to Stand');

    // 6. Test `?cam=side` URL query preset directly
    await cdp.send('Page.navigate', { url: `${baseUrl}/index.html?cam=side&auto=0` }, sessionId);
    for (let i = 0; i < 120; i++) {
      const ok = await cdp.evalJs(sessionId, `Boolean(window.cat3d && window.cat3d.stats().frameIdx > 4)`);
      if (ok) break;
      await new Promise((r) => setTimeout(r, 80));
    }
    await snapHero(6, 'URL ?cam=side&auto=0 Fixed Side HUD');

    const camSideStats = await cdp.evalJs(sessionId, `window.cat3d.stats()`);

    // =========================================================================
    // SUITE 3: REAR-45 DEG (LEFT & RIGHT SIDES) & STAND <-> SIT TRANSITIONS
    // =========================================================================
    await cdp.evalJs(sessionId, `
      document.querySelectorAll('.hud-tl,.hud-tr,.hud-bc,.hint-bl,.tv-bar,.toast-pill').forEach(el => el.style.visibility = 'hidden');
      window.cat3d.setAutoMode(false);
      window.cat3d.setSimPaused(true);
      window.cat3d.setCameraMode('default', { instant: true });
      window.cat3d.setPose(0.0, 0.0, 0.0);
      window.cat3d.setHeadAngles(0, 0, 0);
      window.cat3d.setAction('idle', true);
    `);
    const rear45Records = [];
    const snapRear = async (idx, tag, yaw, pitch = 0.25, dist = 1.08) => {
      await cdp.evalJs(sessionId, `window.cat3d.setCamera(${yaw}, ${pitch}, ${dist});`);
      await waitRaf2();
      const fn = `rear45_${String(idx).padStart(2, '0')}.jpg`;
      await cdp.screenshotJpeg(sessionId, path.join(OUT_DIR, fn), 93);
      const st = await cdp.evalJs(sessionId, `window.cat3d.stats()`);
      rear45Records.push({ file: fn, label: `${idx}. ${tag} (sit=${st.sitProgress.toFixed(2)})`, stats: st });
    };

    await snapRear(1, 'Rear-Right 45 Stand', -2.28);
    await cdp.evalJs(sessionId, `window.cat3d.setAction('sit', false); window.cat3d.stepSim(0.20); window.cat3d.setHeadAngles(0,0,0);`);
    await snapRear(2, 'Rear-Right 45 Sit-Down Early', -2.28);
    await cdp.evalJs(sessionId, `window.cat3d.stepSim(0.20); window.cat3d.setHeadAngles(0,0,0);`);
    await snapRear(3, 'Rear-Right 45 Sit-Down Mid', -2.28);
    await snapRear(4, 'Rear-Left 45 Sit-Down Mid', 2.28);
    await cdp.evalJs(sessionId, `window.cat3d.stepSim(0.45); window.cat3d.setHeadAngles(0,0,0);`);
    await snapRear(5, 'Rear-Right 45 Seated', -2.28);
    await snapRear(6, 'Rear-Left 45 Seated', 2.28);
    await snapRear(7, 'Rear-Back 180 Seated', 3.14159, 0.24, 1.02);
    await cdp.evalJs(sessionId, `window.cat3d.setAction('idle', false); window.cat3d.stepSim(0.26); window.cat3d.setHeadAngles(0,0,0);`);
    await snapRear(8, 'Rear-Right 45 Stand-Up Mid', -2.28);

    const finalStats = await cdp.evalJs(sessionId, `window.cat3d.stats()`);
    const report = {
      outDir: OUT_DIR,
      adapterVendor: initStats.adapterVendor,
      adapterArch: initStats.adapterArch,
      camSidePresetVerified: camSideStats.camMode === 'fixed-side',
      consoleErrors: cdp.consoleErrors,
      pageErrors: cdp.pageErrors,
      gpuErrors: finalStats.gpuErrors,
      sideRecords,
      heroRecords,
      rear45Records,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'headless_loco_report.json'), JSON.stringify(report, null, 2));

    if (cdp.consoleErrors.length || cdp.pageErrors.length || finalStats.gpuErrors.length || !report.camSidePresetVerified) {
      throw new Error(`Headless QA error check failed: ${JSON.stringify({
        consoleErrors: cdp.consoleErrors,
        pageErrors: cdp.pageErrors,
        gpuErrors: finalStats.gpuErrors,
        camMode: finalStats.camMode,
      })}`);
    }
    console.log('HEADLESS_WEBGPU_CAPTURE_ALL_OK');
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) chromeProc.kill('SIGKILL');
    server.close();
    try {
      fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    } catch {}
  }
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
