// Main Entry v8.0 — 橘宝 · 云养猫治愈客厅 (Native WebGPU True-3D Free-Motion Experience)
import { loadSceneGLB } from './loader/scene_glb_loader.js?v=11';
import { CatSimV3 } from './sim/cat_sim_v3.js?v=11';
import { CatAudio } from './sim/audio_synth.js?v=11';
import { CloudCatState } from './sim/cloud_state.js?v=11';
import { CatRendererV3 } from './gpu/renderer_v3.js?v=11';

async function fetchText(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Fetch failed: ${url} (${r.status})`);
  return r.text();
}
async function fetchJsonOpt(url) {
  try { const r = await fetch(url); return r.ok ? await r.json() : {}; } catch { return {}; }
}
async function fetchBitmapOpt(url) {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    return await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' });
  } catch { return null; }
}

function approxCatHit(ray, sim) {
  const isSleep = sim.action === 'sleep';
  const isBelly = sim.action === 'belly';
  const cy = sim.pos[1] + (isBelly ? 0.14 : (isSleep ? 0.11 : (sim.action === 'sit' ? 0.22 : 0.23)));
  const cx = sim.pos[0], cz = sim.pos[2];
  // Rotate ray into cat-local frame so petting flank/tail/head works accurately from any yaw!
  const cs = Math.cos(-sim.yaw), sn = Math.sin(-sim.yaw);
  const rox = ray.origin[0] - cx, roy = ray.origin[1] - cy, roz = ray.origin[2] - cz;
  const loX = rox * cs - roz * sn, loZ = rox * sn + roz * cs;
  const ldX = ray.dir[0] * cs - ray.dir[2] * sn, ldZ = ray.dir[0] * sn + ray.dir[2] * cs;
  const rx = isSleep ? 0.25 : 0.19;
  const ry = isSleep ? 0.12 : (isBelly ? 0.15 : 0.23);
  const rz = isSleep ? 0.27 : (sim.action === 'stretch' ? 0.34 : 0.30);
  const ox = loX / rx, oy = roy / ry, oz = loZ / rz;
  const dx = ldX / rx, dy = ray.dir[1] / ry, dz = ldZ / rz;
  const a = dx*dx + dy*dy + dz*dz;
  const b = 2*(ox*dx + oy*dy + oz*dz);
  const c = ox*ox + oy*oy + oz*oz - 1.0;
  const disc = b*b - 4*a*c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2*a);
  if (t <= 0) return null;
  const hx = ray.origin[0] + ray.dir[0]*t;
  const hy = ray.origin[1] + ray.dir[1]*t;
  const hz = ray.origin[2] + ray.dir[2]*t;
  const bx = loX + ldX * t;
  const bz = loZ + ldZ * t;
  const ly = hy - sim.pos[1];
  // Exact 1:1 cylindrical UV matching cat_v3.wgsl catRestCylUV(restPos)!
  const u = Math.max(0.02, Math.min(0.98, (bz + 0.28) / 0.56));
  const ang = Math.atan2(bx, -(ly - 0.20));
  let v = (ang + Math.PI) / (Math.PI * 2);
  v = v - Math.floor(v);
  return { pos: [hx, hy, hz], u, v, localPos: [bx, ly, bz] };
}

function hitFloor(ray, floorY = 0.012) {
  if (ray.dir[1] >= -0.02) return null;
  const t = (floorY - ray.origin[1]) / ray.dir[1];
  if (t <= 0 || t > 12) return null;
  return [ray.origin[0] + ray.dir[0]*t, floorY + 0.002, ray.origin[2] + ray.dir[2]*t];
}

async function boot() {
  const errEl = document.getElementById('fallbackMsg');
  const loadTxt = document.getElementById('loadingText');
  const canvas = document.getElementById('gpuCanvas');
  if (!navigator.gpu) {
    errEl.style.display = 'flex';
    errEl.textContent = '当前浏览器暂不支持原生 WebGPU，请使用新版 Chrome / Edge / Safari 18+ 体验。';
    document.getElementById('loadingOverlay').style.display = 'none';
    return;
  }
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) {
    errEl.style.display = 'flex';
    errEl.textContent = '未检测到可用的 WebGPU 显卡适配器。';
    document.getElementById('loadingOverlay').style.display = 'none';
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

  if (loadTxt) loadTxt.textContent = '正在布置暖光客厅、猫食盆、客厅电视与橘宝…';
  const [
    catGlb, roomGlb, cloudPropsGlb, yarnGlb, treatGlb, roomProbes, cloudMeta,
    catAlbedoBmp, catMrBmp, envDayBmp, envNightBmp,
    furStep, shadow, cat, whisker, eyelid, room, particles, post,
  ] = await Promise.all([
    loadSceneGLB('assets/hero_cat_v11.glb?v=11'),
    loadSceneGLB('assets/room_v3.glb'),
    loadSceneGLB('assets/cloud_props_v8.glb').catch(() => null),
    loadSceneGLB('assets/yarn_ball_v3.glb').catch(() => null),
    loadSceneGLB('assets/treat_v8.glb').catch(() => null),
    fetchJsonOpt('assets/room_probes.json'),
    fetchJsonOpt('assets/cloud_props_meta.json'),
    fetchBitmapOpt('assets/hero_cat_v11_albedo.jpg?v=11'),
    fetchBitmapOpt('assets/hero_cat_v11_mr.png?v=11'),
    fetchBitmapOpt('assets/room_env_day.png'),
    fetchBitmapOpt('assets/room_env_night.png'),
    fetchText('src/shaders/fur_step_v3.wgsl?v=11'),
    fetchText('src/shaders/shadow_v3.wgsl?v=11'),
    fetchText('src/shaders/cat_v3.wgsl?v=11'),
    fetchText('src/shaders/whisker_v3.wgsl?v=11'),
    fetchText('src/shaders/eyelid_v3.wgsl?v=11'),
    fetchText('src/shaders/room_v3.wgsl?v=11'),
    fetchText('src/shaders/particles_v3.wgsl?v=11'),
    fetchText('src/shaders/post_v3.wgsl?v=11'),
  ]);

  const renderer = new CatRendererV3(
    canvas, device, ctx, format, catGlb, roomGlb, yarnGlb,
    { furStep, shadow, cat, whisker, eyelid, room, particles, post },
    { roomProbes, catAlbedoBmp, catMrBmp, envDayBmp, envNightBmp },
    cloudPropsGlb, treatGlb
  );
  const sim = new CatSimV3(catGlb, roomProbes, cloudMeta);
  const cloud = new CloudCatState();
  sim.kibbleLevel = cloud.data.kibbleLevel;
  sim.waterLevel = cloud.data.waterLevel;
  sim.tvChannel = cloud.data.tvChannel;
  const audio = new CatAudio();

  const angleWrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  // Warm cozy default hero framing showing cat + sunlit window + sofa + lamp + cat bed + bowls + rug!
  const cam = { yaw: 0.42, pitch: 0.20, dist: 1.78, tgtYaw: 0.42, tgtPitch: 0.20, tgtDist: 1.78 };
  let camOffY = 0.30, camOffZ = 0.0;
  let draggingOrbit = false, draggingFur = false, activePointerId = null, lastX = 0, lastY = 0, lastUV = [0.5, 0.5];
  let movedDist = 0;

  let toastTimer = null;
  const toastEl = document.getElementById('toastPill');
  const clearToast = () => {
    clearTimeout(toastTimer);
    if (toastEl) toastEl.classList.remove('show');
  };
  const showToast = (msg) => {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
  };

  function getCamPos() {
    const tgt = [sim.pos[0], sim.pos[1] + camOffY, sim.pos[2] + camOffZ];
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const pos = [
      Math.max(-2.58, Math.min(2.86, tgt[0] + Math.sin(cam.yaw) * cp * cam.dist)),
      Math.max(0.08, tgt[1] + sp * cam.dist + 0.08),
      Math.max(-1.96, Math.min(2.64, tgt[2] + Math.cos(cam.yaw) * cp * cam.dist)),
    ];
    return { pos, tgt };
  }

  function pointerToNdc(e) {
    const rect = canvas.getBoundingClientRect();
    return [((e.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((e.clientY - rect.top) / rect.height) * 2];
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (activePointerId !== null && activePointerId !== e.pointerId) return;
    activePointerId = e.pointerId;
    audio.unlock();
    lastX = e.clientX; lastY = e.clientY; movedDist = 0;
    const [nx, ny] = pointerToNdc(e);
    const ray = renderer.screenRay(nx, ny);
    const hitCat = approxCatHit(ray, sim);
    if (e.button === 0 && hitCat && (sim.tool === 'pet' || sim.tool === 'comb' || sim.tool === 'ruffle')) {
      draggingFur = true;
      sim.petting = 1.0;
      sim.touch.pos = hitCat.pos;
      sim.touch.strength = 0.95;
      lastUV = [hitCat.u, hitCat.v];
      if (sim.meowCooldown <= 0) { audio.trill(); sim.meowCooldown = 3.6; }
    } else if (sim.tool === 'yarn' && e.button === 0) {
      const fl = hitFloor(ray, sim.rugTopY);
      if (fl) sim.tossYarn((fl[0] - sim.yarn.pos[0]) * 2.1, (fl[2] - sim.yarn.pos[2]) * 2.1);
      else draggingOrbit = true;
    } else if (sim.tool === 'treat' && e.button === 0) {
      const fl = hitFloor(ray, sim.rugTopY);
      if (fl) {
        sim.tossTreat(fl[0], fl[2]);
        cloud.data.hunger = Math.min(100, cloud.data.hunger + 6);
        cloud.data.mood = Math.min(100, cloud.data.mood + 8);
        cloud.data.stats.treats++;
        cloud.markTask('treat');
        cloud.save();
        audio.trill();
        showToast(`${cloud.data.name}闻到小鱼干啦！`);
      } else {
        draggingOrbit = true;
      }
    } else {
      draggingOrbit = true;
    }
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  });

  canvas.addEventListener('pointermove', (e) => {
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    movedDist += Math.hypot(dx, dy);
    const [nx, ny] = pointerToNdc(e);
    const ray = renderer.screenRay(nx, ny);

    if (draggingOrbit) {
      cam.tgtYaw -= dx * 0.0072;
      cam.tgtPitch = Math.max(-0.04, Math.min(1.02, cam.tgtPitch + dy * 0.006));
      return;
    }
    if (sim.tool === 'laser') {
      const fl = hitFloor(ray, sim.rugTopY);
      if (fl) {
        sim.userGoalLock = false;
        sim.laser.pos = [Math.max(-1.22, Math.min(1.06, fl[0])), sim.rugTopY + 0.003, Math.max(-0.90, Math.min(0.92, fl[2]))];
        sim.laser.active = true;
      } else {
        sim.laser.active = false;
      }
      return;
    }
    sim.laser.active = false;

    const hitCat = approxCatHit(ray, sim);
    if (hitCat) {
      sim.setHoverTarget(hitCat.pos);
    } else if (!draggingOrbit) {
      const fl = hitFloor(ray, sim.rugTopY);
      if (fl) sim.setHoverTarget([fl[0], fl[1] + 0.12, fl[2]]);
    }
    if (draggingFur && hitCat && (sim.tool === 'pet' || sim.tool === 'comb' || sim.tool === 'ruffle')) {
      const du = hitCat.u - lastUV[0], dv = hitCat.v - lastUV[1];
      const spd = Math.hypot(du, dv);
      sim.touch.pos = hitCat.pos;
      sim.touch.strength = 1.0;
      sim.touch.dir = [dx * 0.045, -dy * 0.045, 0];
      if (spd > 0.001) {
        const modeNum = sim.tool === 'comb' ? 1 : (sim.tool === 'ruffle' ? 2 : 0);
        // True anatomical grain dot: du > 0 strokes tail->nose (against grain!), du < 0 strokes nose->tail (smooth!)
        const grain = du < 0 ? 0.85 : -0.85;
        let dvWrap = dv;
        if (dvWrap > 0.5) dvWrap -= 1.0;
        if (dvWrap < -0.5) dvWrap += 1.0;
        const spdW = Math.hypot(du, dvWrap) || 1;
        renderer.applyFurBrush(hitCat.u, hitCat.v, du/spdW, dvWrap/spdW, modeNum, 0.14, 0.96, grain);
        sim.petting = 1.0;
        sim.intimacy = Math.min(100, sim.intimacy + 0.22);
        cloud.data.mood = Math.min(100, cloud.data.mood + 0.15);
        cloud.markTask('pet');
      }
      lastUV = [hitCat.u, hitCat.v];
    } else if (!draggingFur) {
      // Hovering only draws the cat's curious gaze — never dents fur or plays rubbing audio!
      sim.touch.strength *= 0.72;
      if (sim.touch.strength < 0.02) sim.touch.strength = 0.0;
    }
  });

  const releasePointer = (e, allowTap = true) => {
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    if (allowTap && e.button === 0 && movedDist < 7 && !draggingFur && sim.tool !== 'yarn' && sim.tool !== 'laser' && sim.tool !== 'treat') {
      const [nx, ny] = pointerToNdc(e);
      const ray = renderer.screenRay(nx, ny);
      // Intersect each prop at its own elevation to eliminate parallax miss & pick the nearest hit!
      const cands = [];
      const hFood = hitFloor(ray, sim.foodBowl[1]);
      if (hFood) {
        const d = Math.hypot(hFood[0] - sim.foodBowl[0], hFood[2] - sim.foodBowl[2]);
        if (d < 0.085) cands.push({ type: 'food', d });
      }
      const hWater = hitFloor(ray, sim.waterBowl[1]);
      if (hWater) {
        const d = Math.hypot(hWater[0] - sim.waterBowl[0], hWater[2] - sim.waterBowl[2]);
        if (d < 0.085) cands.push({ type: 'water', d });
      }
      const hScr = hitFloor(ray, sim.scratcher[1]);
      if (hScr) {
        const d = Math.hypot(hScr[0] - sim.scratcher[0], hScr[2] - sim.scratcher[2]);
        if (d < 0.22) cands.push({ type: 'scratch', d });
      }
      const hBed = hitFloor(ray, sim.catBed[1]);
      if (hBed) {
        const d = Math.hypot(hBed[0] - sim.catBed[0], hBed[2] - sim.catBed[2]);
        if (d < 0.32) cands.push({ type: 'bed', d });
      }
      if (cands.length) {
        cands.sort((a, b) => a.d - b.d);
        const pick = cands[0].type;
        if (pick === 'food') triggerFeed();
        else if (pick === 'water') triggerWater();
        else if (pick === 'scratch') triggerScratch();
        else { clearToast(); sim.napInBed(); audio.meow(540, 0.28, 0.06); showToast(`${cloud.data.name}准备回猫窝小睡啦`); }
      } else {
        const fl = hitFloor(ray, sim.rugTopY);
        if (fl) {
          clearToast();
          sim.walkTo(fl[0], fl[2], 'sit');
          audio.meow(600, 0.22, 0.065);
        }
      }
    }
    draggingOrbit = false; draggingFur = false; activePointerId = null;
    sim.touch.strength *= 0.35;
    try { if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); } catch {}
  };
  canvas.addEventListener('pointerup', (e) => releasePointer(e, true));
  canvas.addEventListener('pointercancel', (e) => releasePointer(e, false));
  canvas.addEventListener('pointerleave', () => {
    if (!draggingOrbit && !draggingFur) sim.laser.active = false;
  });
  window.addEventListener('blur', () => {
    sim.laser.active = false;
    draggingOrbit = false;
    draggingFur = false;
    activePointerId = null;
    sim.touch.strength = 0;
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    cam.tgtDist = Math.max(0.46, Math.min(2.95, cam.tgtDist + e.deltaY * 0.0014));
  }, { passive: false });

  // UI wiring
  const setActive = (sel, btn) => {
    document.querySelectorAll(sel).forEach((el) => el.classList.remove('active'));
    if (btn) btn.classList.add('active');
  };
  document.querySelectorAll('[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.unlock();
      sim.tool = btn.dataset.tool;
      sim.laser.active = false;
      if (sim.tool === 'laser' || sim.tool === 'yarn') sim.userGoalLock = false;
      // Clicking 炸毛 immediately gives adorable fluffy bottlebrush-tail & puffed-back silhouette!
      if (sim.tool === 'ruffle') { renderer.setGlobalRuffle(0.88); audio.trill(); }
      else if (sim.tool === 'comb' || sim.tool === 'pet') { renderer.setGlobalRuffle(0.0); }
      setActive('[data-tool]', btn);
    });
  });
  const exitLaserMode = () => {
    sim.laser.active = false;
    if (sim.tool === 'laser') {
      sim.tool = 'pet';
      setActive('[data-tool]', document.querySelector('[data-tool="pet"]'));
    }
  };
  document.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.unlock();
      clearToast();
      exitLaserMode();
      sim.setAction(btn.dataset.action);
      if (btn.dataset.action === 'belly' || btn.dataset.action === 'stretch' || btn.dataset.action === 'knead') audio.trill();
      setActive('[data-action]', btn);
      syncUI();
    });
  });
  const triggerFeed = () => {
    audio.unlock();
    exitLaserMode();
    sim.feedCat(audio);
    cloud.data.kibbleLevel = 1.0;
    cloud.data.stats.meals++;
    cloud.markTask('feed');
    cloud.save();
    showToast(`倒好猫粮啦，${cloud.data.name}正在赶来～`);
  };
  const triggerWater = () => {
    audio.unlock();
    exitLaserMode();
    sim.giveWater(audio);
    cloud.data.waterLevel = 1.0;
    cloud.markTask('water');
    cloud.save();
    showToast(`续满清水啦，${cloud.data.name}来喝口水`);
  };
  const triggerScratch = () => {
    audio.unlock();
    exitLaserMode();
    sim.goScratch();
    cloud.data.stats.scratches++;
    cloud.markTask('scratch');
    cloud.save();
    showToast(`${cloud.data.name}去抓板磨爪爪啦`);
  };
  const triggerWatchTV = (ch = null) => {
    audio.unlock();
    exitLaserMode();
    sim.watchTV(ch);
    cloud.data.tvChannel = sim.tvChannel;
    cloud.markTask('tv');
    cloud.save();
    // Cozy over-the-shoulder cinema angle framing FULL 55" TV + oak console + cat!
    cam.tgtYaw = Math.PI + 0.24;
    cam.tgtPitch = 0.05;
    cam.tgtDist = 2.28;
    syncTVButtons();
    const names = ['关机', '飞鸟窗', '暖炉', '金鱼'];
    showToast(`陪${cloud.data.name}看客厅电视：${names[sim.tvChannel] || '飞鸟窗'}`);
  };
  const takePhoto = () => {
    audio.unlock(); audio.shutter();
    renderer.captureCallback = (dataUrl) => {
      cloud.data.stats.photos++;
      cloud.save();
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `${cloud.data.name}-${new Date().toISOString().slice(0,10)}.png`;
      a.click();
      showToast(`已拍下${cloud.data.name}的照片并保存！`);
    };
  };

  document.getElementById('btnBed').addEventListener('click', () => { audio.unlock(); exitLaserMode(); sim.napInBed(); audio.meow(540, 0.28, 0.06); showToast(`${cloud.data.name}准备回猫窝小睡啦`); });
  document.getElementById('btnFeed').addEventListener('click', triggerFeed);
  document.getElementById('btnWater').addEventListener('click', triggerWater);
  document.getElementById('btnScratch').addEventListener('click', triggerScratch);
  document.getElementById('btnTV').addEventListener('click', () => triggerWatchTV());
  document.getElementById('btnPhoto').addEventListener('click', takePhoto);

  const tvBar = document.getElementById('tvBar');
  const syncTVButtons = () => {
    document.querySelectorAll('[data-tv]').forEach((el) => el.classList.toggle('active', Number(el.dataset.tv) === sim.tvChannel));
  };
  document.querySelectorAll('[data-tv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.unlock();
      const ch = Number(btn.dataset.tv);
      sim.tvChannel = ch;
      cloud.data.tvChannel = ch;
      const tvNames = ['电视已关机', '电视已切换：飞鸟窗', '电视已切换：暖炉', '电视已切换：金鱼'];
      if (ch > 0) cloud.markTask('tv');
      else if (sim.action === 'watch_tv') sim.setAction('sit');
      cloud.save();
      syncTVButtons();
      syncUI();
      showToast(tvNames[ch] || '电视已切换');
    });
  });

  // Cloud-Cat profile drawer & Pomodoro wiring
  const drawer = document.getElementById('profileDrawer');
  document.getElementById('btnProfile').addEventListener('click', () => drawer.classList.toggle('open'));
  const nameInput = document.getElementById('catNameInput');
  nameInput.value = cloud.data.name;
  const saveCatName = () => {
    const ok = cloud.rename(nameInput.value);
    nameInput.value = cloud.data.name;
    syncUI();
    showToast(ok ? `以后就叫「${cloud.data.name}」啦！` : '名字不能为空哦，已保留原名');
  };
  document.getElementById('btnSaveName').addEventListener('click', saveCatName);
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); saveCatName(); nameInput.blur(); }
  });
  document.getElementById('btnPomoToggle').addEventListener('click', () => {
    audio.unlock();
    const wasMode = cloud.pomodoro.mode;
    cloud.togglePomodoro();
    if (cloud.pomodoro.running && wasMode === 'focus') {
      sim.napInBed();
      showToast(`专注陪读开始，${cloud.data.name}陪你安静学习`);
    } else if (cloud.pomodoro.running) {
      showToast('继续休息倒计时～');
    } else {
      clearToast();
    }
    syncUI();
  });
  document.getElementById('btnPomoBreak').addEventListener('click', () => {
    audio.unlock();
    cloud.togglePomodoro('break');
    sim.setAction('stretch');
    showToast('休息 5 分钟，伸个懒腰～');
    syncUI();
  });
  document.getElementById('btnPomoReset').addEventListener('click', () => {
    clearToast();
    cloud.resetPomodoro();
    syncUI();
  });

  const moodSvgs = [
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>',
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 10V2"/><path d="m4.93 10.93 1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="m19.07 10.93-1.41 1.41"/><path d="M22 22H2"/><path d="M16 18a4 4 0 0 0-8 0"/></svg>',
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  ];
  const btnMood = document.getElementById('btnMood');
  const applyMood = (m) => {
    renderer.setMood(m);
    btnMood.innerHTML = moodSvgs[renderer.mood];
    btnMood.classList.toggle('active', renderer.mood > 0);
  };
  btnMood.addEventListener('click', () => applyMood(renderer.mood + 1));

  const audioOnSvg = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
  const audioOffSvg = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
  const btnAudio = document.getElementById('btnAudio');
  btnAudio.addEventListener('click', () => {
    audio.enabled = !audio.enabled;
    if (audio.enabled) audio.unlock();
    btnAudio.innerHTML = audio.enabled ? audioOnSvg : audioOffSvg;
    btnAudio.classList.toggle('active', !audio.enabled);
  });
  document.getElementById('btnResetFur').addEventListener('click', () => { clearToast(); renderer.resetFur(); });
  document.getElementById('btnResetCam').addEventListener('click', () => { clearToast(); cam.tgtYaw = 0.42; cam.tgtPitch = 0.20; cam.tgtDist = 1.78; });

  window.addEventListener('resize', () => renderer.resize(window.innerWidth, window.innerHeight));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (drawer && drawer.classList.contains('open')) { drawer.classList.remove('open'); e.preventDefault(); }
      return;
    }
    const tgt = e.target;
    const isTyping = tgt && (/^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName) || tgt.isContentEditable);
    if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'n' || e.key === 'N') applyMood(renderer.mood + 1);
    else if (e.key === 'm' || e.key === 'M') btnAudio.click();
    else if (e.key === '1') { audio.unlock(); clearToast(); sim.setAction('idle'); syncUI(); }
    else if (e.key === '2') { audio.unlock(); clearToast(); sim.setAction('walk'); syncUI(); }
    else if (e.key === '3') { audio.unlock(); clearToast(); sim.setAction('sit'); syncUI(); }
    else if (e.key === '4') { audio.unlock(); clearToast(); sim.setAction('stretch'); syncUI(); }
    else if (e.key === '5') { audio.unlock(); clearToast(); sim.setAction('belly'); syncUI(); }
    else if (e.key === '6') { audio.unlock(); clearToast(); sim.setAction('groom'); syncUI(); }
    else if (e.key === '7') { audio.unlock(); clearToast(); sim.setAction('knead'); syncUI(); }
    else if (e.key === '8') { audio.unlock(); clearToast(); sim.setAction('sleep'); syncUI(); }
    else if (e.key === '9') triggerFeed();
    else if (e.key === '0') triggerWatchTV();
    else if (e.key === 'p' || e.key === 'P') takePhoto();
    else if (e.key === 't' || e.key === 'T') sim.triggerCuriosity();
  });

  const handlePomodoroDone = (finishedFocus) => {
    audio.pomodoroDone();
    audio.meow(620, 0.34, 0.08);
    if (finishedFocus) { sim.setAction('stretch'); showToast(`专注完成啦！${cloud.data.name}起来陪你休息 5 分钟～`); }
    else { showToast('休息结束啦，随时可以开始下一轮专注'); }
    syncUI();
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      cloud.syncWallClock(handlePomodoroDone);
      syncUI();
    }
  });

  const statusEl = document.getElementById('statusPill');
  const heartEl = document.getElementById('heartFill');
  const purrDot = document.getElementById('purrDot');
  const hintBar = document.getElementById('hintBar');
  const labels = {
    idle: '放松发呆', walk: '散步溜达', sit: '乖巧坐姿', stretch: '伸懒腰',
    belly: '翻肚皮求挠', groom: '舔爪洗脸', knead: '幸福踩奶', sleep: '呼噜熟睡', pounce: '追击猎物',
    eat: '香香干饭', drink: '咕嘟喝水', scratch: '抓板磨爪', watch_tv: '陪看电视',
  };
  const syncUI = () => {
    if (statusEl) statusEl.textContent = labels[sim.action] || sim.action;
    if (heartEl) heartEl.style.width = `${Math.round(sim.intimacy)}%`;
    if (purrDot) purrDot.classList.toggle('purring', sim.purr > 0.45);
    const nameLbl = document.getElementById('catNameLabel');
    if (nameLbl) nameLbl.textContent = cloud.data.name;
    const dayEl = document.getElementById('dayBadge');
    if (dayEl) dayEl.textContent = `Day ${cloud.daysTogether}`;
    const setBar = (id, lblId, val) => {
      const r = Math.round(val);
      const b = document.getElementById(id), l = document.getElementById(lblId);
      if (b) b.style.width = `${r}%`;
      if (l) l.textContent = String(r);
    };
    setBar('barHunger', 'lblHunger', cloud.data.hunger);
    setBar('barThirst', 'lblThirst', cloud.data.thirst);
    setBar('barEnergy', 'lblEnergy', cloud.data.energy);
    setBar('barMood', 'lblMood', cloud.data.mood);
    const tc = document.getElementById('lblTaskCount');
    if (tc) tc.textContent = `${cloud.tasksDoneCount}/6`;
    document.querySelectorAll('[data-task]').forEach((el) => el.classList.toggle('done', !!cloud.data.tasks[el.dataset.task]));
    const pt = document.getElementById('pomoTime');
    if (pt) pt.textContent = cloud.formatTimer();
    const pb = document.getElementById('btnPomoToggle');
    if (pb) pb.textContent = cloud.pomodoro.running ? '暂停' : (cloud.pomodoro.mode === 'break' ? '继续休息' : '开始专注');
    const wy = angleWrap(cam.yaw);
    const showTV = (sim.action === 'watch_tv') || (Math.cos(wy) < -0.78);
    if (tvBar) tvBar.classList.toggle('open', showTV);
    if (hintBar) hintBar.classList.toggle('hide-tv', showTV);
    document.querySelectorAll('[data-action]').forEach((el) => el.classList.toggle('active', el.dataset.action === sim.action));
    const btnTV = document.getElementById('btnTV');
    if (btnTV) btnTV.classList.toggle('active', sim.action === 'watch_tv');
    const btnFeed = document.getElementById('btnFeed');
    if (btnFeed) btnFeed.classList.toggle('active', sim.action === 'eat');
    const btnWater = document.getElementById('btnWater');
    if (btnWater) btnWater.classList.toggle('active', sim.action === 'drink');
    const btnScratch = document.getElementById('btnScratch');
    if (btnScratch) btnScratch.classList.toggle('active', sim.action === 'scratch');
    syncTVButtons();
  };

  // Expose strict QA verification hook for Tesla T4 hardware WebGPU capture!
  window.cat3d = {
    setCamera(yaw, pitch, dist) {
      cam.yaw = cam.tgtYaw = yaw;
      cam.pitch = cam.tgtPitch = pitch;
      cam.dist = cam.tgtDist = dist;
      camOffY = (sim.action === 'sleep' || sim.action === 'belly') ? 0.16 : (sim.action === 'watch_tv' ? 0.36 : 0.28);
      camOffZ = (sim.action === 'watch_tv') ? 0.28 : 0.0;
    },
    setAutoMode(on) {
      sim.autoMode = !!on;
      if (!on) {
        sim.targetPos = null;
        sim.waypoints = [];
        sim.speed = 0;
        sim.userGoalLock = false;
        sim.laser.active = false;
      }
    },
    setAction(act, instant = true) {
      sim.setAction(act, instant);
      if (!sim.autoMode && act === 'walk') {
        sim.targetPos = null;
        sim.waypoints = [];
        sim.speed = 0;
      }
      syncUI();
    },
    clearTarget() { sim.targetPos = null; sim.speed = 0; },
    setClipTime(sec) {
      const c = sim.clips[sim.clipName];
      if (!c) return;
      sim.clipTime = ((sec % c.duration) + c.duration) % c.duration;
      sim._evaluateRig(c, 1.0);
    },
    setGazeTarget(mode, pos = null) { sim.setGazeTarget(mode, pos); },
    setHeadAngles(yaw, pitch = 0, roll = 0) { sim.setHeadAngles(yaw, pitch, roll); },
    clearHeadAngles() { sim.clearHeadAngles(); },
    setMood(m) {
      applyMood(m);
      renderer.nightMix = renderer.targetNight;
      renderer.goldenMix = renderer.targetGolden;
    },
    setNight(on) { this.setMood(on ? 2 : 0); },
    resetPosePos() { sim.pos = [0.05, sim.rugTopY, 0.14]; sim.yaw = 0.36; sim.postArriveYaw = null; sim.speed = 0; sim.targetPos = null; },
    setPose(x = 0.0, z = 0.0, yaw = 0.0) {
      sim.pos = [x, sim.getFloorY(x, z), z];
      sim.yaw = Number.isFinite(yaw) ? yaw : 0.0;
      sim.postArriveYaw = null;
      sim.speed = 0;
      sim.targetPos = null;
      sim.waypoints = [];
    },
    setPetting(on) { sim.petting = on ? 1.0 : 0.0; sim.greetingHearts = on ? 1.0 : 0.0; },
    setLaser(x, z, on = true) {
      sim.tool = 'laser';
      if (on) sim.userGoalLock = false;
      sim.laser.pos = [x, sim.rugTopY + 0.003, z];
      sim.laser.active = on;
    },
    ruffleAll(u = 0.5, v = 0.5, r = 0.45) { renderer.applyFurBrush(u, v, -1, 0, 2, r, 1.0, -1.0); },
    setGlobalRuffle(val, instant = true) { renderer.setGlobalRuffle(val, instant); },
    setShellCount(n) { renderer.shellCount = Math.max(8, Math.min(64, n | 0)); },
    combAll() { renderer.setGlobalRuffle(0.0, true); renderer.applyFurBrush(0.5, 0.5, -1, 0, 1, 0.65, 1.0, 1.0); },
    resetFur() { renderer.resetFur(); },
    walkTo(x, z, finish = 'sit', yaw = null) { sim.walkTo(x, z, finish, yaw); },
    feedCat() { triggerFeed(); },
    giveWater() { triggerWater(); },
    goScratch() { triggerScratch(); },
    watchTV(ch = null) { triggerWatchTV(ch); },
    setTVChannel(ch) { sim.tvChannel = ch; cloud.data.tvChannel = ch; syncTVButtons(); },
    tossTreat(x, z) { sim.tossTreat(x, z); },
    tossYarn(vx, vz) { sim.tossYarn(vx, vz); },
    setYarnPos(x, z) { sim.yarn.pos = [x, sim.rugTopY + sim.yarn.radius, z]; sim.yarn.vel = [0, 0, 0]; },
    stepSim(sec = 1.0) {
      const steps = Math.max(1, Math.round(sec * 30));
      const { pos } = getCamPos();
      for (let i = 0; i < steps; i++) {
        sim.step(1/30, null, pos, renderer.nightMix);
        cloud.tick(1/30, sim.action, sim.tvChannel, null, sim.eatingTreat);
      }
      sim.kibbleLevel = cloud.data.kibbleLevel;
      sim.waterLevel = cloud.data.waterLevel;
    },
    stats() {
      return {
        action: sim.action,
        clipName: sim.clipName,
        clipTime: +sim.clipTime.toFixed(3),
        autoMode: sim.autoMode,
        clipsLoaded: Object.keys(catGlb.clips || {}),
        pos: sim.pos.map((v) => +v.toFixed(3)),
        yaw: +sim.yaw.toFixed(3),
        yarnPos: sim.yarn.pos.map((v) => +v.toFixed(3)),
        yarnVel: sim.yarn.vel.map((v) => +v.toFixed(3)),
        treatActive: sim.treat.active,
        eatingTreat: sim.eatingTreat,
        laserActive: sim.laser.active,
        waypointsLen: sim.waypoints.length,
        tvChannel: sim.tvChannel,
        kibbleLevel: +sim.kibbleLevel.toFixed(2),
        waterLevel: +sim.waterLevel.toFixed(2),
        hunger: Math.round(cloud.data.hunger),
        thirst: Math.round(cloud.data.thirst),
        tasksDone: cloud.tasksDoneCount,
        pomoMode: cloud.pomodoro.mode,
        pomoRemain: Math.round(cloud.pomodoro.remainSec),
        touchStrength: +sim.touch.strength.toFixed(3),
        globalRuffle: +renderer.globalRuffle.toFixed(3),
        targetPos: sim.targetPos ? sim.targetPos.map((v) => +v.toFixed(3)) : null,
        bones: sim.bones.length,
        roomParts: roomGlb.parts.length,
        cloudParts: cloudPropsGlb ? cloudPropsGlb.parts.length : 0,
        yarnParts: yarnGlb ? yarnGlb.parts.length : 0,
        whiskerParts: renderer.catWhiskerParts.length,
        eyelidParts: renderer.catEyelidParts.length,
        shells: renderer.shellCount,
        mood: renderer.mood,
        nightMix: +renderer.nightMix.toFixed(2),
        goldenMix: +renderer.goldenMix.toFixed(2),
        pupil: +sim.pupilDilation.toFixed(2),
        blink: +sim.blinkProgress.toFixed(2),
        headYaw: +sim.headYaw.toFixed(3),
        headPitch: +sim.headPitch.toFixed(3),
        headRoll: +sim.headRoll.toFixed(3),
        gazeMode: sim.gazeMode,
        frameIdx: renderer.frameIdx,
        adapterVendor: (adapter.info && adapter.info.vendor) || '',
        adapterArch: (adapter.info && adapter.info.architecture) || '',
        gpuErrors: gpuErrors.slice(0, 8),
      };
    },
  };

  let prev = performance.now();
  function tick(now) {
    const dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    cam.yaw += angleWrap(cam.tgtYaw - cam.yaw) * Math.min(1, dt * 8);
    cam.pitch += (cam.tgtPitch - cam.pitch) * Math.min(1, dt * 8);
    cam.dist += (cam.tgtDist - cam.dist) * Math.min(1, dt * 8);
    const wantOffY = (sim.action === 'sleep' || sim.action === 'belly') ? 0.16 : (sim.action === 'watch_tv' ? 0.36 : 0.28);
    const wantOffZ = (sim.action === 'watch_tv') ? 0.28 : 0.0;
    const camSmooth = 1 - Math.exp(-dt * 5.0);
    camOffY += (wantOffY - camOffY) * camSmooth;
    camOffZ += (wantOffZ - camOffZ) * camSmooth;
    const { pos, tgt } = getCamPos();
    sim.step(dt, audio, pos, renderer.nightMix);
    cloud.tick(dt, sim.action, sim.tvChannel, handlePomodoroDone, sim.eatingTreat);
    sim.kibbleLevel = cloud.data.kibbleLevel;
    sim.waterLevel = cloud.data.waterLevel;
    renderer.render(sim, pos, tgt, dt);
    if (renderer.frameIdx % 16 === 0) syncUI();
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
