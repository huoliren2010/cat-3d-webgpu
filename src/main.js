// Main Entry — Native WebGPU 3D Free-Motion Orange Tabby (橘猫 3D)
import { loadGLB } from './loader/glb_loader.js';
import { CatSim } from './sim/cat_sim.js';
import { CatAudio } from './sim/audio_synth.js';
import { CatRenderer } from './gpu/renderer.js';

async function fetchText(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Shader fetch failed: ${url} (${r.status})`);
  return r.text();
}

async function fetchBitmap(url) {
  const r = await fetch(url);
  if (!r.ok) return null;
  const blob = await r.blob();
  return createImageBitmap(blob, { colorSpaceConversion: 'none' });
}

function approxCatHit(ray, sim) {
  // Fast bounding-ellipsoid intersection around cat torso & head in world space for ultra-responsive 60fps petting
  const cx = sim.pos[0], cy = sim.action === 'belly' ? 0.14 : (sim.action === 'sleep' ? 0.13 : 0.24), cz = sim.pos[2];
  const rx = 0.18, ry = 0.22, rz = 0.30;
  const ox = (ray.origin[0] - cx) / rx, oy = (ray.origin[1] - cy) / ry, oz = (ray.origin[2] - cz) / rz;
  const dx = ray.dir[0] / rx, dy = ray.dir[1] / ry, dz = ray.dir[2] / rz;
  const a = dx * dx + dy * dy + dz * dz;
  const b = 2 * (ox * dx + oy * dy + oz * dz);
  const c = ox * ox + oy * oy + oz * oz - 1.0;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  if (t <= 0) return null;
  const hx = ray.origin[0] + ray.dir[0] * t;
  const hy = ray.origin[1] + ray.dir[1] * t;
  const hz = ray.origin[2] + ray.dir[2] * t;
  // Approximate stable UV on torso/head for Ping-Pong fur grooming
  const lx = hx - cx, lz = hz - cz;
  const cs = Math.cos(-sim.yaw), sn = Math.sin(-sim.yaw);
  const bx = lx * cs - lz * sn;
  const bz = lx * sn + lz * cs;
  const u = Math.max(0.02, Math.min(0.98, 0.5 + bx * 1.4));
  const v = Math.max(0.02, Math.min(0.98, 0.5 + bz * 1.2 + (hy - cy) * 0.6));
  return { pos: [hx, hy, hz], u, v };
}

function hitFloor(ray) {
  if (ray.dir[1] >= -0.02) return null;
  const t = (0.005 - ray.origin[1]) / ray.dir[1];
  if (t <= 0 || t > 12) return null;
  return [ray.origin[0] + ray.dir[0] * t, 0.006, ray.origin[2] + ray.dir[2] * t];
}

async function boot() {
  const errEl = document.getElementById('fallbackMsg');
  const canvas = document.getElementById('gpuCanvas');
  if (!navigator.gpu) {
    errEl.style.display = 'flex';
    errEl.textContent = '当前浏览器暂不支持原生 WebGPU，请使用新版 Chrome / Edge / Safari 18+ 体验真 3D 橘猫。';
    return;
  }

  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) {
    errEl.style.display = 'flex';
    errEl.textContent = '未检测到可用的 WebGPU 显卡适配器。';
    return;
  }
  const device = await adapter.requestDevice();
  const gpuErrors = [];
  device.addEventListener('uncapturederror', (ev) => {
    gpuErrors.push(ev.error?.message || String(ev.error));
    console.error('[WebGPU]', ev.error?.message || ev.error);
  });
  const ctx = canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });

  const [glb, mrBmp, nrmBmp, furStep, shadow, cat, room, post] = await Promise.all([
    loadGLB('assets/hero_cat.glb'),
    fetchBitmap('assets/hero_cat_mr.png').catch(() => null),
    fetchBitmap('assets/hero_cat_normal.png').catch(() => null),
    fetchText('src/shaders/fur_step.wgsl'),
    fetchText('src/shaders/shadow.wgsl'),
    fetchText('src/shaders/cat.wgsl'),
    fetchText('src/shaders/room.wgsl'),
    fetchText('src/shaders/post.wgsl'),
  ]);

  const renderer = new CatRenderer(canvas, device, ctx, format, glb, { furStep, shadow, cat, room, post });
  const sim = new CatSim(glb);
  const audio = new CatAudio();

  // Bind MR/furMask & normal BEFORE frame 0 so eyes & wet nose are razor-clean from the very first frame!
  if (mrBmp) renderer.setExtraMRTexture(mrBmp);
  if (nrmBmp) renderer.setExtraNormalTexture(nrmBmp);

  // Smooth orbit camera around the cat
  const cam = { yaw: 0.42, pitch: 0.24, dist: 1.28, tgtYaw: 0.42, tgtPitch: 0.24, tgtDist: 1.28, height: 0.24 };
  let draggingOrbit = false, draggingFur = false, lastX = 0, lastY = 0, lastUV = [0.5, 0.5];
  let downX = 0, downY = 0, movedDist = 0;

  function getCamPos() {
    const tgt = [sim.pos[0], sim.action === 'sleep' || sim.action === 'belly' ? 0.16 : 0.24, sim.pos[2]];
    const cx = Math.cos(cam.pitch), sy = Math.sin(cam.pitch);
    const pos = [
      tgt[0] + Math.sin(cam.yaw) * cx * cam.dist,
      Math.max(0.08, tgt[1] + sy * cam.dist + 0.08),
      tgt[2] + Math.cos(cam.yaw) * cx * cam.dist,
    ];
    return { pos, tgt };
  }

  function pointerToNdc(e) {
    const rect = canvas.getBoundingClientRect();
    return [((e.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((e.clientY - rect.top) / rect.height) * 2];
  }

  canvas.addEventListener('pointerdown', (e) => {
    audio.unlock();
    downX = lastX = e.clientX; downY = lastY = e.clientY; movedDist = 0;
    const [nx, ny] = pointerToNdc(e);
    const ray = renderer.screenRay(nx, ny);
    const hitCat = approxCatHit(ray, sim);
    if (e.button === 0 && hitCat && (sim.tool === 'pet' || sim.tool === 'comb' || sim.tool === 'ruffle')) {
      draggingFur = true;
      sim.petting = 1.0;
      sim.touch.pos = hitCat.pos;
      sim.touch.strength = 0.95;
      lastUV = [hitCat.u, hitCat.v];
    } else if (sim.tool === 'yarn' && e.button === 0) {
      const fl = hitFloor(ray);
      if (fl) sim.tossYarn((fl[0] - sim.yarn.pos[0]) * 2.2, (fl[2] - sim.yarn.pos[2]) * 2.2);
    } else {
      draggingOrbit = true;
    }
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointermove', (e) => {
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    movedDist += Math.hypot(dx, dy);
    const [nx, ny] = pointerToNdc(e);
    const ray = renderer.screenRay(nx, ny);

    if (draggingOrbit) {
      cam.tgtYaw -= dx * 0.0075;
      cam.tgtPitch = Math.max(-0.08, Math.min(1.05, cam.tgtPitch + dy * 0.0065));
      return;
    }

    if (sim.tool === 'laser') {
      const fl = hitFloor(ray);
      if (fl) {
        sim.laser.pos = [Math.max(-1.2, Math.min(1.2, fl[0])), 0.006, Math.max(-0.9, Math.min(1.1, fl[2]))];
        sim.laser.active = true;
      }
      return;
    }
    sim.laser.active = false;

    const hitCat = approxCatHit(ray, sim);
    if (hitCat && (draggingFur || sim.tool === 'pet' || sim.tool === 'comb' || sim.tool === 'ruffle')) {
      const du = hitCat.u - lastUV[0];
      const dv = hitCat.v - lastUV[1];
      const spd = Math.hypot(du, dv);
      sim.touch.pos = hitCat.pos;
      sim.touch.strength = draggingFur ? 1.0 : 0.45;
      sim.touch.dir = [dx * 0.05, -dy * 0.05, 0];
      if (draggingFur && spd > 0.001) {
        const modeNum = sim.tool === 'comb' ? 1 : (sim.tool === 'ruffle' ? 2 : 0);
        const grain = du >= 0 ? 0.5 : -0.6; // stroking tail->head feels against grain!
        renderer.applyFurBrush(hitCat.u, hitCat.v, du / spd, dv / spd, modeNum, 0.11, 0.95, grain);
        sim.petting = 1.0;
        sim.intimacy = Math.min(100, sim.intimacy + 0.18);
      }
      lastUV = [hitCat.u, hitCat.v];
    } else if (!draggingFur) {
      sim.touch.strength *= 0.85;
    }
  });

  canvas.addEventListener('pointerup', (e) => {
    const wasClick = movedDist < 7;
    if (wasClick && !draggingFur && sim.tool !== 'yarn') {
      const [nx, ny] = pointerToNdc(e);
      const ray = renderer.screenRay(nx, ny);
      const fl = hitFloor(ray);
      if (fl) {
        sim.walkTo(fl[0], fl[2]);
        audio.meow(610, 0.24, 0.07);
      }
    }
    draggingOrbit = false;
    draggingFur = false;
    sim.touch.strength *= 0.4;
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    cam.tgtDist = Math.max(0.45, Math.min(2.85, cam.tgtDist + e.deltaY * 0.0014));
  }, { passive: false });

  // Wire UI Buttons
  const setActiveBtn = (groupSel, btn) => {
    document.querySelectorAll(groupSel).forEach((el) => el.classList.remove('active'));
    if (btn) btn.classList.add('active');
  };
  document.querySelectorAll('[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.unlock();
      sim.tool = btn.dataset.tool;
      if (sim.tool !== 'laser') sim.laser.active = false;
      setActiveBtn('[data-tool]', btn);
    });
  });
  document.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.unlock();
      sim.setAction(btn.dataset.action);
      if (btn.dataset.action === 'belly' || btn.dataset.action === 'stretch') audio.meow(520, 0.34, 0.08);
      setActiveBtn('[data-action]', btn);
    });
  });
  const btnNight = document.getElementById('btnNight');
  btnNight.addEventListener('click', () => {
    renderer.targetNight = renderer.targetNight > 0.5 ? 0.0 : 1.0;
    btnNight.textContent = renderer.targetNight > 0.5 ? '🌙' : '☀️';
    btnNight.classList.toggle('active', renderer.targetNight > 0.5);
  });
  document.getElementById('btnResetFur').addEventListener('click', () => renderer.resetFur());
  document.getElementById('btnResetCam').addEventListener('click', () => {
    cam.tgtYaw = 0.42; cam.tgtPitch = 0.24; cam.tgtDist = 1.28;
  });

  window.addEventListener('resize', () => renderer.resize(window.innerWidth, window.innerHeight));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'n' || e.key === 'N') btnNight.click();
    else if (e.key === '1') sim.setAction('idle');
    else if (e.key === '2') sim.setAction('walk');
    else if (e.key === '3') sim.setAction('sit');
    else if (e.key === '4') sim.setAction('stretch');
    else if (e.key === '5') sim.setAction('belly');
    else if (e.key === '6') sim.setAction('groom');
    else if (e.key === '7') sim.setAction('sleep');
  });

  const statusEl = document.getElementById('statusPill');
  const syncActionUI = (act) => {
    const labels = { idle: '放松发呆', walk: '溜达中', sit: '乖巧坐姿', stretch: '伸懒腰', belly: '翻肚皮求挠', groom: '舔爪洗脸', sleep: '呼噜熟睡', pounce: '追击猎物!' };
    if (statusEl) statusEl.textContent = labels[act] || act;
    document.querySelectorAll('[data-action]').forEach((el) => el.classList.toggle('active', el.dataset.action === act));
  };

  // Expose QA hook for automated Tesla T4 hardware WebGPU visual verification!
  window.cat3d = {
    setCamera(yaw, pitch, dist) {
      cam.yaw = cam.tgtYaw = yaw;
      cam.pitch = cam.tgtPitch = pitch;
      cam.dist = cam.tgtDist = dist;
    },
    setAction(act) { sim.setAction(act); syncActionUI(act); },
    resetPosePos() { sim.pos = [0.0, 0.005, 0.08]; sim.yaw = 0.25; sim.speed = 0; sim.targetPos = null; },
    setNight(on) { renderer.targetNight = renderer.nightMix = on ? 1.0 : 0.0; btnNight.textContent = on ? '🌙' : '☀️'; btnNight.classList.toggle('active', !!on); },
    setTool(t) { sim.tool = t; },
    setLaser(x, z, on = true) { sim.tool = 'laser'; sim.laser.pos = [x, 0.006, z]; sim.laser.active = on; },
    ruffleAll(u = 0.5, v = 0.5, r = 0.45) { renderer.applyFurBrush(u, v, -1, 0, 2, r, 1.0, -1.0); },
    combAll() { renderer.applyFurBrush(0.5, 0.5, 1, 0, 1, 0.6, 1.0, 1.0); },
    resetFur() { renderer.resetFur(); },
    stepSim(sec = 1.0) {
      const steps = Math.max(1, Math.round(sec * 30));
      const { pos } = getCamPos();
      for (let i = 0; i < steps; i++) sim.step(1 / 30, null, pos);
    },
    stats() {
      return {
        action: sim.action,
        pos: sim.pos.map((v) => +v.toFixed(3)),
        yaw: +sim.yaw.toFixed(3),
        bones: sim.bones.length,
        verts: glb.vertexCount,
        tris: Math.round(glb.indices.length / 3),
        shells: renderer.shellCount,
        nightMix: +renderer.nightMix.toFixed(2),
        frameIdx: renderer.frameIdx,
        adapterVendor: (adapter.info && adapter.info.vendor) || '',
        adapterArch: (adapter.info && adapter.info.architecture) || '',
        gpuErrors: gpuErrors.slice(0, 5),
      };
    },
  };

  // Main 60+ FPS RAF loop
  let prev = performance.now();
  function tick(now) {
    const dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    cam.yaw += (cam.tgtYaw - cam.yaw) * Math.min(1, dt * 8);
    cam.pitch += (cam.tgtPitch - cam.pitch) * Math.min(1, dt * 8);
    cam.dist += (cam.tgtDist - cam.dist) * Math.min(1, dt * 8);
    const { pos, tgt } = getCamPos();
    sim.step(dt, audio, pos);
    renderer.render(sim, pos, tgt, dt);
    if (renderer.frameIdx % 20 === 0) syncActionUI(sim.action);
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  document.getElementById('loadingOverlay').style.display = 'none';
}

boot().catch((e) => {
  console.error(e);
  const el = document.getElementById('fallbackMsg');
  if (el) { el.style.display = 'flex'; el.textContent = '启动失败：' + e.message; }
  const ld = document.getElementById('loadingOverlay');
  if (ld) ld.style.display = 'none';
});
