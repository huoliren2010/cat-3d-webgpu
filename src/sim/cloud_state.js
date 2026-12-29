// Cloud-Cat Persistent Companion State & Pomodoro Focus Timer (v8.2)
// Pure healing design: gentle localStorage persistence with strict type/range guards,
// wall-clock Pomodoro (never freezes in background tabs), NO death/punishment/stress!

const STORAGE_KEY = 'cat3d_cloud_profile_v8';
const TASK_KEYS = ['feed', 'water', 'treat', 'tv', 'scratch', 'pet'];

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function clampNum(v, lo, hi, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
}

export class CloudCatState {
  constructor() {
    this.data = this._load();
    this._applyOfflineElapsed();
    this._ensureTodayTasks();
    this.pomodoro = { running: false, mode: 'focus', remainSec: 25 * 60, totalSec: 25 * 60, endAt: 0 };
    this._saveTimer = 0;
    this._dayCheckTimer = 0;
  }

  _defaultData() {
    return {
      name: '橘宝',
      adoptedAt: Date.now(),
      lastSeenAt: Date.now(),
      hunger: 74,
      thirst: 76,
      energy: 82,
      mood: 80,
      kibbleLevel: 0.72,
      waterLevel: 0.85,
      tvChannel: 1,
      dayKey: todayKey(),
      tasks: { feed: false, water: false, treat: false, tv: false, scratch: false, pet: false },
      stats: { meals: 0, treats: 0, scratches: 0, focusSessions: 0, photos: 0 },
    };
  }

  _load() {
    const def = this._defaultData();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return def;
      const p = JSON.parse(raw);
      if (!p || typeof p !== 'object') return def;
      const cleanName = String(p.name || '').trim().slice(0, 12) || def.name;
      const tasks = {};
      for (const k of TASK_KEYS) tasks[k] = !!(p.tasks && p.tasks[k] === true);
      const stIn = (p.stats && typeof p.stats === 'object') ? p.stats : {};
      const stats = {};
      for (const k of Object.keys(def.stats)) stats[k] = Math.max(0, Math.floor(clampNum(stIn[k], 0, 1e9, 0)));
      const now = Date.now();
      return {
        name: cleanName,
        adoptedAt: clampNum(p.adoptedAt, 1e12, now + 86400000, def.adoptedAt),
        lastSeenAt: clampNum(p.lastSeenAt, 1e12, now + 86400000, now),
        hunger: clampNum(p.hunger, 18, 100, def.hunger),
        thirst: clampNum(p.thirst, 22, 100, def.thirst),
        energy: clampNum(p.energy, 22, 100, def.energy),
        mood: clampNum(p.mood, 25, 100, def.mood),
        kibbleLevel: clampNum(p.kibbleLevel, 0.08, 1.0, def.kibbleLevel),
        waterLevel: clampNum(p.waterLevel, 0.25, 1.0, def.waterLevel),
        tvChannel: Math.max(0, Math.min(3, Math.round(clampNum(p.tvChannel, 0, 3, def.tvChannel)))),
        dayKey: typeof p.dayKey === 'string' && p.dayKey.length === 10 ? p.dayKey : def.dayKey,
        tasks,
        stats,
      };
    } catch {
      return def;
    }
  }

  save() {
    try {
      this.data.lastSeenAt = Date.now();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {}
  }

  _applyOfflineElapsed() {
    const dtHours = Math.max(0, Math.min(48, (Date.now() - (this.data.lastSeenAt || Date.now())) / 3600000));
    if (dtHours > 0.05) {
      this.data.hunger = Math.max(24, this.data.hunger - dtHours * 2.8);
      this.data.thirst = Math.max(28, this.data.thirst - dtHours * 2.4);
      this.data.energy = Math.min(100, this.data.energy + dtHours * 4.0);
      this.data.mood = Math.max(38, this.data.mood - dtHours * 1.4);
    }
  }

  _ensureTodayTasks() {
    const tk = todayKey();
    if (this.data.dayKey !== tk) {
      this.data.dayKey = tk;
      this.data.tasks = { feed: false, water: false, treat: false, tv: false, scratch: false, pet: false };
      this.save();
    }
  }

  get daysTogether() {
    const ms = Math.max(0, Date.now() - (this.data.adoptedAt || Date.now()));
    return Math.max(1, Math.floor(ms / 86400000) + 1);
  }

  get tasksDoneCount() {
    return TASK_KEYS.reduce((acc, k) => acc + (this.data.tasks[k] ? 1 : 0), 0);
  }

  rename(nextName) {
    const clean = String(nextName || '').trim().slice(0, 12);
    if (!clean) return false;
    this.data.name = clean;
    this.save();
    return true;
  }

  markTask(key) {
    this._ensureTodayTasks();
    if (TASK_KEYS.includes(key)) this.data.tasks[key] = true;
  }

  syncWallClock(onPomodoroComplete = null) {
    if (!this.pomodoro.running) return;
    this.pomodoro.remainSec = (this.pomodoro.endAt - Date.now()) / 1000;
    if (this.pomodoro.remainSec <= 0) {
      this.pomodoro.running = false;
      this.pomodoro.endAt = 0;
      const finishedFocus = this.pomodoro.mode === 'focus';
      if (finishedFocus) this.data.stats.focusSessions++;
      this.pomodoro.mode = finishedFocus ? 'break' : 'focus';
      this.pomodoro.totalSec = (finishedFocus ? 5 : 25) * 60;
      this.pomodoro.remainSec = this.pomodoro.totalSec;
      if (onPomodoroComplete) onPomodoroComplete(finishedFocus);
      this.save();
    }
  }

  tick(dt, simAction, tvChannel, onPomodoroComplete, eatingTreat = false) {
    const d = this.data;
    this._dayCheckTimer += dt;
    if (this._dayCheckTimer > 30.0) {
      this._dayCheckTimer = 0;
      this._ensureTodayTasks();
    }
    if (simAction === 'sleep') {
      d.energy = Math.min(100, d.energy + dt * 0.55);
    } else if (simAction === 'walk' || simAction === 'pounce' || simAction === 'scratch') {
      d.energy = Math.max(22, d.energy - dt * 0.16);
      d.hunger = Math.max(18, d.hunger - dt * 0.08);
      d.thirst = Math.max(22, d.thirst - dt * 0.09);
    } else {
      d.hunger = Math.max(18, d.hunger - dt * 0.025);
      d.thirst = Math.max(22, d.thirst - dt * 0.022);
    }
    if (simAction === 'eat') {
      d.hunger = Math.min(100, d.hunger + dt * (eatingTreat ? 6.0 : 9.5));
      d.mood = Math.min(100, d.mood + dt * 2.5);
      // Only drain ceramic bowl kibble when actually eating from the bowl (never on rug fish treat!)
      if (!eatingTreat) d.kibbleLevel = Math.max(0.08, d.kibbleLevel - dt * 0.09);
    } else if (simAction === 'drink') {
      d.thirst = Math.min(100, d.thirst + dt * 11.0);
      d.mood = Math.min(100, d.mood + dt * 1.8);
      d.waterLevel = Math.max(0.25, d.waterLevel - dt * 0.04);
    } else if (simAction === 'watch_tv' && tvChannel > 0) {
      d.mood = Math.min(100, d.mood + dt * 1.6);
    } else if (simAction === 'scratch') {
      d.mood = Math.min(100, d.mood + dt * 2.2);
    }

    this.syncWallClock(onPomodoroComplete);

    this._saveTimer += dt;
    if (this._saveTimer > 8.0) {
      this._saveTimer = 0;
      this.save();
    }
  }

  togglePomodoro(mode = null) {
    if (mode === 'break') {
      this.pomodoro.mode = 'break';
      this.pomodoro.totalSec = 5 * 60;
      this.pomodoro.remainSec = this.pomodoro.totalSec;
      this.pomodoro.running = true;
      this.pomodoro.endAt = Date.now() + this.pomodoro.remainSec * 1000;
      return true;
    }
    if (mode === 'focus') {
      this.pomodoro.mode = 'focus';
      this.pomodoro.totalSec = 25 * 60;
      this.pomodoro.remainSec = this.pomodoro.totalSec;
      this.pomodoro.running = true;
      this.pomodoro.endAt = Date.now() + this.pomodoro.remainSec * 1000;
      return true;
    }
    this.pomodoro.running = !this.pomodoro.running;
    if (this.pomodoro.running) {
      this.pomodoro.endAt = Date.now() + this.pomodoro.remainSec * 1000;
    } else if (this.pomodoro.endAt > 0) {
      this.pomodoro.remainSec = Math.max(0, (this.pomodoro.endAt - Date.now()) / 1000);
      this.pomodoro.endAt = 0;
    }
    return this.pomodoro.running;
  }

  resetPomodoro() {
    this.pomodoro.running = false;
    this.pomodoro.mode = 'focus';
    this.pomodoro.totalSec = 25 * 60;
    this.pomodoro.remainSec = this.pomodoro.totalSec;
    this.pomodoro.endAt = 0;
  }

  formatTimer() {
    const s = Math.max(0, Math.ceil(this.pomodoro.remainSec));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }
}
