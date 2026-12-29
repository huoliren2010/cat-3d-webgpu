// True-3D Free-Motion Cat Simulation & glTF AnimationClip Engine v3.0
// - Plays REAL Blender-verified, vertex-grounded glTF AnimationClips (idle, walk, trot, sit, stretch, belly, groom, sleep, knead)
// - Smooth shortest-arc slerp crossfading between ANY two clips (zero popping/snapping!)
// - Additive gentle head/neck Look-At tracking toward camera/laser/yarn, spontaneous ear twitches & slow-blinks!
// - Dynamic pupil dilation (narrow slits in sunlit day, wide adorable circles chasing laser/yarn or at night!)
// - Autonomous cozy living-room AI (alternates strolling to sunny rug / napping in cat bed / stretching / grooming / kneading!)
// - Physical yarn ball rolling, rug friction, wall bounce & cat paw batting!

function qMul(a, b) {
  return [
    a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1],
    a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0],
    a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3],
    a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2],
  ];
}

function qNorm(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0]/l, q[1]/l, q[2]/l, q[3]/l];
}

function qSlerp(a, b, t) {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let cos = a[0]*bx + a[1]*by + a[2]*bz + a[3]*bw;
  if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  if (cos > 0.9995) {
    return qNorm([a[0]+(bx-a[0])*t, a[1]+(by-a[1])*t, a[2]+(bz-a[2])*t, a[3]+(bw-a[3])*t]);
  }
  const theta = Math.acos(Math.min(1, cos));
  const sn = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sn;
  const wb = Math.sin(t * theta) / sn;
  return [a[0]*wa + bx*wb, a[1]*wa + by*wb, a[2]*wa + bz*wb, a[3]*wa + bw*wb];
}

function qConj(q) {
  return [-q[0], -q[1], -q[2], q[3]];
}

function qToVec(q, v) {
  // Rotate v by unit quaternion q
  const tx = 2 * (q[1]*v[2] - q[2]*v[1]);
  const ty = 2 * (q[2]*v[0] - q[0]*v[2]);
  const tz = 2 * (q[0]*v[1] - q[1]*v[0]);
  return [
    v[0] + q[3]*tx + (q[1]*tz - q[2]*ty),
    v[1] + q[3]*ty + (q[2]*tx - q[0]*tz),
    v[2] + q[3]*tz + (q[0]*ty - q[1]*tx),
  ];
}

function qFromAxisAngle(ax, ay, az, rad) {
  const s = Math.sin(rad * 0.5);
  const l = Math.hypot(ax, ay, az) || 1;
  return [(ax/l)*s, (ay/l)*s, (az/l)*s, Math.cos(rad * 0.5)];
}

function m4FromTRS(t, q, s) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const x2=x+x, y2=y+y, z2=z+z;
  const xx=x*x2, xy=x*y2, xz=x*z2, yy=y*y2, yz=y*z2, zz=z*z2;
  const wx=w*x2, wy=w*y2, wz=w*z2;
  const sx=s[0], sy=s[1], sz=s[2];
  return new Float32Array([
    (1-(yy+zz))*sx, (xy+wz)*sx, (xz-wy)*sx, 0,
    (xy-wz)*sy, (1-(xx+zz))*sy, (yz+wx)*sy, 0,
    (xz+wy)*sz, (yz-wx)*sz, (1-(xx+yy))*sz, 0,
    t[0], t[1], t[2], 1,
  ]);
}

function m4Mul(a, b, out) {
  const o = out || new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    const b0 = b[c*4+0], b1 = b[c*4+1], b2 = b[c*4+2], b3 = b[c*4+3];
    o[c*4+0] = a[0]*b0 + a[4]*b1 + a[8]*b2  + a[12]*b3;
    o[c*4+1] = a[1]*b0 + a[5]*b1 + a[9]*b2  + a[13]*b3;
    o[c*4+2] = a[2]*b0 + a[6]*b1 + a[10]*b2 + a[14]*b3;
    o[c*4+3] = a[3]*b0 + a[7]*b1 + a[11]*b2 + a[15]*b3;
  }
  return o;
}

function angleWrap(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function sampleClipChannel(ch, timeSec) {
  const times = ch.times;
  const vals = ch.values;
  const n = times.length;
  const nc = ch.compCount;
  if (n === 0) return null;
  if (n === 1 || timeSec <= times[0]) {
    const off = ch.interp === 'CUBICSPLINE' ? nc : 0;
    return nc === 4 ? [vals[off], vals[off+1], vals[off+2], vals[off+3]] : [vals[off], vals[off+1], vals[off+2]];
  }
  if (timeSec >= times[n - 1]) {
    const base = ch.interp === 'CUBICSPLINE' ? (n - 1) * nc * 3 + nc : (n - 1) * nc;
    return nc === 4 ? [vals[base], vals[base+1], vals[base+2], vals[base+3]] : [vals[base], vals[base+1], vals[base+2]];
  }
  // Binary search key interval
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= timeSec) lo = mid; else hi = mid;
  }
  const t0 = times[lo], t1 = times[hi];
  const f = Math.max(0, Math.min(1, (timeSec - t0) / Math.max(1e-6, t1 - t0)));
  if (ch.interp === 'STEP') {
    const b = lo * nc;
    return nc === 4 ? [vals[b], vals[b+1], vals[b+2], vals[b+3]] : [vals[b], vals[b+1], vals[b+2]];
  }
  const stride = ch.interp === 'CUBICSPLINE' ? nc * 3 : nc;
  const off = ch.interp === 'CUBICSPLINE' ? nc : 0;
  const i0 = lo * stride + off;
  const i1 = hi * stride + off;
  if (nc === 4) {
    return qSlerp(
      [vals[i0], vals[i0+1], vals[i0+2], vals[i0+3]],
      [vals[i1], vals[i1+1], vals[i1+2], vals[i1+3]],
      f
    );
  }
  return [
    vals[i0] + (vals[i1] - vals[i0]) * f,
    vals[i0+1] + (vals[i1+1] - vals[i0+1]) * f,
    vals[i0+2] + (vals[i1+2] - vals[i0+2]) * f,
  ];
}

export class CatSimV3 {
  constructor(glb, roomMeta = {}) {
    this.bones = glb.bones || [];
    this.boneIdx = glb.boneNameToIdx || {};
    this.ibm = glb.inverseBindMatrices;
    this.clips = glb.clips || {};
    this.jointCount = Math.max(1, this.bones.length);
    this.worldMats = Array.from({ length: this.jointCount }, () => new Float32Array(16));
    this.skinData = new Float32Array(this.jointCount * 16);

    // Local TRS scratch buffers per bone (supports clean crossfading!)
    this.curT = this.bones.map((b) => [...b.translation]);
    this.curQ = this.bones.map((b) => [...b.rotation]);
    this.curS = this.bones.map((b) => [...b.scale]);

    this.prevPoseT = this.bones.map((b) => [...b.translation]);
    this.prevPoseQ = this.bones.map((b) => [...b.rotation]);
    this.prevPoseS = this.bones.map((b) => [...b.scale]);

    this.rugTopY = typeof roomMeta.rugTopY === 'number' ? roomMeta.rugTopY : 0.012;
    this.rugBounds = roomMeta.rugBounds || { minX: -1.475, maxX: 1.475, minZ: -1.225, maxZ: 1.125 };
    this.catBed = roomMeta.catBedCenter || [-0.98, 0.064, -0.72]; // glTF Y-up
    this.catBedOuterR = typeof roomMeta.catBedOuterRadius === 'number' ? roomMeta.catBedOuterRadius : 0.30;
    const tb = roomMeta.coffeeTableBounds;
    this.tableBox = (tb && tb.min && tb.max)
      ? { minX: tb.min[0], maxX: tb.max[0], minZ: tb.min[2], maxZ: tb.max[2] }
      : { minX: 0.745, maxX: 1.424, minZ: -0.920, maxZ: 0.0 };

    // World locomotion state (cat rests squarely ON top of the 1.2cm wool rug!)
    this.pos = [0.05, this.rugTopY, 0.14];
    this.yaw = 0.36; // cute 3/4 view toward hero camera
    this.speed = 0.0;
    this.lastStepPhase = 0;

    // Animation clip crossfade state
    this.action = 'idle';
    this.clipName = this._resolveClip('idle');
    this.clipTime = 0.0;
    this.blendSec = 0.35;
    this.blendTimer = 1.0;
    this.actionTimer = 0.0;
    this.autoIdleSec = 0.0;
    this.autoMode = true;
    this.targetPos = null;

    // Mood, petting, eyelids & interactive life!
    this.time = 0.0;
    this.intimacy = 48.0;
    this.purr = 0.18;
    this.petting = 0.0;
    this.tool = 'pet'; // 'pet' | 'ruffle' | 'comb' | 'laser' | 'yarn'
    this.pupilDilation = 0.25;
    this.blinkTimer = 2.6;
    this.blinkProgress = 0.0; // 0=open, 1=closed
    this.earTwitchL = 0.0;
    this.earTwitchR = 0.0;
    this.headYaw = 0.0;
    this.headPitch = 0.0;
    this.headRoll = 0.0;
    this.headYawVel = 0.0;
    this.headPitchVel = 0.0;
    this.headRollVel = 0.0;
    this.gazeTimer = 1.6;
    this.gazeMode = 'camera'; // 'camera' | 'left' | 'right' | 'window' | 'yarn' | 'bed' | 'floor' | 'custom' | 'hover'
    this.gazeCustomPos = null;
    this.gazeManualAngles = null; // optional [yaw, pitch, roll] for QA / direct cues
    this.hoverPos = null;
    this.hoverTimer = 0.0;
    this.curWorldQ = this.bones.map(() => [0, 0, 0, 1]);
    this.meowCooldown = 0.0;
    this.greetingHearts = 0.0;

    // Realistic wool yarn ball physics
    this.yarn = {
      pos: [0.58, this.rugTopY + 0.055, 0.44],
      vel: [0, 0, 0],
      rot: [0, 0, 0],
      radius: 0.055,
      active: true,
    };
    this.yarnBatCooldown = 0.0;
    this.yarnBatsLeft = 0;
    this.laser = { pos: [0.22, this.rugTopY + 0.002, 0.24], active: false };
    this.touch = { pos: [0, 0.28, 0], dir: [0, 0, 0], strength: 0, uv: [0.5, 0.5] };
  }

  _resolveClip(name) {
    if (this.clips[name]) return name;
    if (name === 'pounce') return this.clips.trot ? 'trot' : (this.clips.walk ? 'walk' : Object.keys(this.clips)[0]);
    if (name === 'knead') return this.clips.knead ? 'knead' : (this.clips.sit ? 'sit' : 'idle');
    const keys = Object.keys(this.clips);
    return keys[0] || '';
  }

  getFloorY(x, z) {
    const rb = this.rugBounds;
    const onRug = x >= rb.minX && x <= rb.maxX && z >= rb.minZ && z <= rb.maxZ;
    const distBed = Math.hypot(x - this.catBed[0], z - this.catBed[2]);
    if (distBed < 0.24) return this.catBed[1];
    return onRug ? this.rugTopY : 0.0;
  }

  setAction(name, instant = false) {
    const nextClip = this._resolveClip(name);
    if (name !== this.action || nextClip !== this.clipName || instant) {
      // Snapshot current local TRS as crossfade starting pose
      for (let i = 0; i < this.bones.length; i++) {
        this.prevPoseT[i] = [...this.curT[i]];
        this.prevPoseQ[i] = [...this.curQ[i]];
        this.prevPoseS[i] = [...this.curS[i]];
      }
      this.action = name;
      this.clipName = nextClip;
      this.clipTime = 0.0;
      this.actionTimer = 0.0;
      this.autoIdleSec = 0.0;
      this.blendSec = instant ? 0.001 : (name === 'sleep' ? 0.58 : (name === 'belly' ? 0.52 : 0.34));
      this.blendTimer = instant ? 1.0 : 0.0;
      if (instant) {
        if (name === 'sleep') this.blinkProgress = 1.0;
        else if (name === 'knead') this.blinkProgress = 0.58;
        else if (name === 'groom') this.blinkProgress = 0.45;
        else if (name === 'belly') this.blinkProgress = 0.38;
        else this.blinkProgress = 0.0;
        this._evaluateRig(this.clips[this.clipName], 1.0);
      }
    }
    if (name === 'walk' && !this.targetPos) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 0.36 + Math.random() * 0.44;
      this.targetPos = [Math.cos(ang) * rad, Math.sin(ang) * rad * 0.65 + 0.14];
    } else if (name !== 'walk' && name !== 'pounce') {
      this.targetPos = null;
      this.speed = 0.0;
      if (name !== 'pounce') this.laser.active = false;
    }
  }

  setHoverTarget(pt) {
    if (pt) {
      this.hoverPos = pt;
      this.hoverTimer = 1.8;
    }
  }

  triggerCuriosity() {
    const pick = ['left', 'right', 'window', 'camera'][Math.floor(Math.random() * 4)];
    this.gazeMode = pick;
    this.gazeTimer = 2.6 + Math.random() * 1.4;
    this.gazeManualAngles = null;
    if (pick === 'left') this.earTwitchL = 1.0;
    else if (pick === 'right') this.earTwitchR = 1.0;
  }

  setGazeTarget(mode, pos = null) {
    this.gazeMode = mode;
    this.gazeCustomPos = pos;
    this.gazeManualAngles = null;
    this.gazeTimer = 8.0;
  }

  setHeadAngles(yawRad, pitchRad = 0, rollRad = 0) {
    this.gazeManualAngles = [yawRad, pitchRad, rollRad];
    this.headYaw = yawRad; this.headPitch = pitchRad; this.headRoll = rollRad;
    this.headYawVel = 0; this.headPitchVel = 0; this.headRollVel = 0;
    this._evaluateRig(this.clips[this.clipName], 1.0);
  }

  clearHeadAngles() {
    this.gazeManualAngles = null;
  }

  _pickNextGaze() {
    const r = Math.random();
    if (r < 0.24) this.gazeMode = 'forward';
    else if (r < 0.44) this.gazeMode = 'camera';
    else if (r < 0.60) this.gazeMode = 'left';
    else if (r < 0.76) this.gazeMode = 'right';
    else if (r < 0.86) this.gazeMode = 'yarn';
    else if (r < 0.93) this.gazeMode = 'window';
    else if (r < 0.97) this.gazeMode = 'bed';
    else this.gazeMode = 'floor';
    this.gazeTimer = 2.2 + Math.random() * 2.4;
    if (this.gazeMode === 'left' || this.gazeMode === 'window') this.earTwitchL = Math.max(this.earTwitchL, 0.75);
    else if (this.gazeMode === 'right' || this.gazeMode === 'yarn') this.earTwitchR = Math.max(this.earTwitchR, 0.75);
  }

  _pushOutTable(x, z, pad) {
    const t = this.tableBox;
    const mnX = t.minX - pad, mxX = t.maxX + pad;
    const mnZ = t.minZ - pad, mxZ = t.maxZ + pad;
    if (x > mnX && x < mxX && z > mnZ && z < mxZ) {
      const dL = x - mnX, dR = mxX - x, dB = z - mnZ, dF = mxZ - z;
      const m = Math.min(dL, dR, dB, dF);
      if (m === dL) return [mnX, z, -1, 0];
      if (m === dF) return [x, mxZ, 0, 1];
      if (m === dB) return [x, mnZ, 0, -1];
      return [mxX, z, 1, 0];
    }
    return [x, z, 0, 0];
  }

  _clampCatWalk(x, z) {
    let cx = Math.max(-1.16, Math.min(1.02, x));
    let cz = Math.max(-0.86, Math.min(0.86, z));
    const [tx, tz] = this._pushOutTable(cx, cz, 0.19);
    // Keep pushed position inside room bounds (if pushed past maxX=1.02, snap to front/left edge!)
    if (tx > 1.02) {
      const dFront = Math.abs(cz - (this.tableBox.maxZ + 0.19));
      const dLeft = Math.abs(cx - (this.tableBox.minX - 0.19));
      if (dLeft <= dFront) return [this.tableBox.minX - 0.19, cz];
      return [Math.min(1.02, cx), Math.min(0.86, this.tableBox.maxZ + 0.19)];
    }
    return [Math.max(-1.16, Math.min(1.02, tx)), Math.max(-0.86, Math.min(0.86, tz))];
  }

  // Turn head FIRST toward destination before steering body forward!
  walkTo(x, z, finishAction = 'sit') {
    const [cx, cz] = this._clampCatWalk(x, z);
    this.targetPos = [cx, cz];
    this.finishAction = finishAction;
    this.gazeMode = 'custom';
    this.gazeCustomPos = [cx, this.rugTopY + 0.14, cz];
    this.gazeTimer = 2.8;
    if (this.action !== 'walk') this.setAction('walk');
  }

  napInBed() {
    this.walkTo(this.catBed[0], this.catBed[2], 'sleep');
  }

  tossYarn(vx, vz) {
    this.yarn.vel[0] = Math.max(-2.6, Math.min(2.6, vx));
    this.yarn.vel[2] = Math.max(-2.6, Math.min(2.6, vz));
    this.yarn.vel[1] = 0.68;
    this.yarnBatCooldown = 0.35;
    this.yarnBatsLeft = 2; // playfully bat up to twice, then let the ball settle naturally!
    this.setAction('pounce');
  }

  getCatWorldMatrix() {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return new Float32Array([
       c, 0, -s, 0,
       0, 1,  0, 0,
       s, 0,  c, 0,
      this.pos[0], this.pos[1], this.pos[2], 1,
    ]);
  }

  getYarnWorldMatrix() {
    const rx = this.yarn.rot[0], rz = this.yarn.rot[2];
    const cx = Math.cos(rx), sx = Math.sin(rx);
    const cz = Math.cos(rz), sz = Math.sin(rz);
    return new Float32Array([
       cz, sz*cx, sz*sx, 0,
      -sz, cz*cx, cz*sx, 0,
        0,   -sx,    cx, 0,
      this.yarn.pos[0], this.yarn.pos[1], this.yarn.pos[2], 1,
    ]);
  }

  step(dt, audio, camPos, nightMix = 0) {
    const cdt = Math.min(0.05, Math.max(0.001, dt));
    this.time += cdt;
    this.actionTimer += cdt;
    this.meowCooldown = Math.max(0, this.meowCooldown - cdt);
    this.greetingHearts = Math.max(0, this.greetingHearts - cdt * 0.45);

    // Random soft ear twitches
    if (Math.random() < cdt * 0.42) {
      if (Math.random() < 0.5) this.earTwitchL = 1.0; else this.earTwitchR = 1.0;
    }
    this.earTwitchL = Math.max(0, this.earTwitchL - cdt * 5.0);
    this.earTwitchR = Math.max(0, this.earTwitchR - cdt * 5.0);

    // Authentic feline slow-blink cycle & blissful squinting during sleep/knead/groom/belly
    if (this.action === 'sleep') {
      this.blinkProgress += (1.0 - this.blinkProgress) * Math.min(1, cdt * 5.0);
    } else if (this.action === 'knead') {
      this.blinkProgress += (0.58 - this.blinkProgress) * Math.min(1, cdt * 3.5);
    } else if (this.action === 'groom') {
      this.blinkProgress += (0.45 - this.blinkProgress) * Math.min(1, cdt * 3.5);
    } else if (this.action === 'belly') {
      this.blinkProgress += (0.38 - this.blinkProgress) * Math.min(1, cdt * 3.5);
    } else if (this.action === 'pounce') {
      this.blinkProgress += (0.0 - this.blinkProgress) * Math.min(1, cdt * 12.0);
    } else {
      this.blinkTimer -= cdt;
      if (this.blinkTimer <= 0) {
        this.blinkTimer = 3.2 + Math.random() * 4.5;
        this._blinkDur = this.petting > 0.25 ? 0.65 : 0.22; // affectionate slow blink when petted!
        this._blinkElapsed = 0.0;
      }
      if (this._blinkElapsed !== undefined && this._blinkElapsed < this._blinkDur) {
        this._blinkElapsed += cdt;
        const u = this._blinkElapsed / this._blinkDur;
        this.blinkProgress = Math.sin(Math.min(1, u) * Math.PI);
      } else {
        this.blinkProgress += (0.0 - this.blinkProgress) * Math.min(1, cdt * 12.0);
      }
    }

    // Dynamic pupil dilation (night + playful hunting/petting expand eyes wide & adorable!)
    const excited = (this.action === 'pounce' || this.laser.active || this.petting > 0.2) ? 0.72 : 0.0;
    const tgtPupil = Math.min(1.0, Math.max(0.14, 0.20 + nightMix * 0.65 + excited * 0.52));
    this.pupilDilation += (tgtPupil - this.pupilDilation) * Math.min(1, cdt * 4.5);

    // Yarn ball rolling & bounce physics (zero idle jitter at ANY framerate 15..240 FPS!)
    const y = this.yarn;
    this.yarnBatCooldown = Math.max(0, this.yarnBatCooldown - cdt);
    const yarnFloor = this.getFloorY(y.pos[0], y.pos[2]);
    const restY = yarnFloor + y.radius;
    const airborne = y.pos[1] > restY + 1e-4 || y.vel[1] > 0.01;
    if (airborne) {
      y.vel[1] -= 9.8 * cdt;
      y.pos[1] += y.vel[1] * cdt;
    } else {
      y.pos[1] = restY;
      y.vel[1] = 0;
    }
    y.pos[0] += y.vel[0] * cdt;
    y.pos[2] += y.vel[2] * cdt;
    if (y.pos[1] <= restY) {
      y.pos[1] = restY;
      if (y.vel[1] < -0.55) {
        if (audio) audio.yarnBounce(Math.abs(y.vel[1]));
        y.vel[1] = -y.vel[1] * 0.38;
        if (y.vel[1] < 0.22) y.vel[1] = 0;
      } else {
        y.vel[1] = 0;
      }
      const fric = Math.exp(-cdt * 2.8);
      y.vel[0] *= fric; y.vel[2] *= fric;
      if (Math.hypot(y.vel[0], y.vel[2]) < 0.012) { y.vel[0] = 0; y.vel[2] = 0; }
      y.rot[0] += (y.vel[2] / y.radius) * cdt;
      y.rot[2] -= (y.vel[0] / y.radius) * cdt;
    }
    if (y.pos[0] < -1.25) { y.pos[0] = -1.25; y.vel[0] = Math.abs(y.vel[0]) * 0.65; }
    if (y.pos[0] >  1.05) { y.pos[0] =  1.05; y.vel[0] = -Math.abs(y.vel[0]) * 0.65; }
    if (y.pos[2] < -0.92) { y.pos[2] = -0.92; y.vel[2] = Math.abs(y.vel[2]) * 0.65; }
    if (y.pos[2] >  0.96) { y.pos[2] =  0.96; y.vel[2] = -Math.abs(y.vel[2]) * 0.65; }
    // Bounce yarn cleanly off coffee table legs/perimeter & cat bed bolster rim!
    const [ytx, ytz, ynx, ynz] = this._pushOutTable(y.pos[0], y.pos[2], y.radius + 0.03);
    if (ynx !== 0 || ynz !== 0) {
      y.pos[0] = ytx; y.pos[2] = ytz;
      if (ynx !== 0 && y.vel[0] * ynx < 0) y.vel[0] = -y.vel[0] * 0.60;
      if (ynz !== 0 && y.vel[2] * ynz < 0) y.vel[2] = -y.vel[2] * 0.60;
      if (audio && Math.hypot(y.vel[0], y.vel[2]) > 0.18) audio.yarnBounce(0.45);
    }
    const dbx = y.pos[0] - this.catBed[0], dbz = y.pos[2] - this.catBed[2];
    const dbl = Math.hypot(dbx, dbz);
    const bedBlockR = this.catBedOuterR + y.radius * 0.7;
    if (dbl > 1e-4 && dbl < bedBlockR && y.pos[1] < this.rugTopY + 0.16) {
      const rx = dbx / dbl, rz = dbz / dbl;
      y.pos[0] = this.catBed[0] + rx * bedBlockR;
      y.pos[2] = this.catBed[2] + rz * bedBlockR;
      const vn = y.vel[0] * rx + y.vel[2] * rz;
      if (vn < 0) { y.vel[0] -= 1.55 * vn * rx; y.vel[2] -= 1.55 * vn * rz; }
    }

    // Chase laser dot or moving yarn ball automatically
    const yarnSpeed = Math.hypot(y.vel[0], y.vel[2]);
    if (this.tool === 'laser' && this.laser.active) {
      this.targetPos = this._clampCatWalk(this.laser.pos[0], this.laser.pos[2]);
      if (this.action !== 'pounce') this.setAction('pounce');
    } else if (this.tool === 'yarn' && yarnSpeed > 0.14) {
      this.targetPos = this._clampCatWalk(y.pos[0], y.pos[2]);
      if (this.action !== 'pounce') this.setAction('pounce');
    }

    // Bat yarn ball playfully on catch (with cooldown & finite bat count so it never loops forever!)
    const distYarn = Math.hypot(this.pos[0] - y.pos[0], this.pos[2] - y.pos[2]);
    if (this.action === 'pounce' && this.tool !== 'laser') {
      if (distYarn < 0.25 && this.yarnBatCooldown <= 0 && this.yarnBatsLeft > 0) {
        const ang = this.yaw + (Math.random() - 0.5) * 0.8;
        y.vel[0] = Math.sin(ang) * 0.95;
        y.vel[2] = Math.cos(ang) * 0.95;
        y.vel[1] = 0.26;
        this.yarnBatCooldown = 0.95;
        this.yarnBatsLeft--;
        if (audio) audio.yarnBounce(0.8);
      } else if (yarnSpeed < 0.04 && y.vel[1] === 0 && distYarn < 0.30) {
        this.targetPos = null;
        this.setAction('sit');
      }
    }

    // Smooth ground locomotion
    let wantSpeed = 0.0;
    if (this.targetPos && (this.action === 'walk' || this.action === 'pounce')) {
      const dx = this.targetPos[0] - this.pos[0];
      const dz = this.targetPos[1] - this.pos[2];
      const d = Math.hypot(dx, dz);
      const stopDist = this.action === 'pounce' ? 0.15 : 0.055;
      if (d > stopDist) {
        const tgtYaw = Math.atan2(dx, dz);
        const dyaw = angleWrap(tgtYaw - this.yaw);
        this.yaw += dyaw * Math.min(1.0, cdt * (this.action === 'pounce' ? 8.2 : 4.4));
        wantSpeed = this.action === 'pounce' ? Math.min(0.88, d * 1.85) : Math.min(0.40, d * 1.25);
        wantSpeed *= Math.max(0.24, Math.cos(dyaw * 0.7));
      } else {
        wantSpeed = 0.0;
        if (this.action === 'walk') {
          this.targetPos = null;
          this.setAction(this.finishAction || 'sit');
          this.finishAction = 'sit';
        }
      }
    }

    this.speed += (wantSpeed - this.speed) * Math.min(1.0, cdt * 7.5);
    if (this.speed > 0.015) {
      const nx = this.pos[0] + Math.sin(this.yaw) * this.speed * cdt;
      const nz = this.pos[2] + Math.cos(this.yaw) * this.speed * cdt;
      const [cx, cz] = this._clampCatWalk(nx, nz);
      this.pos[0] = cx;
      this.pos[2] = cz;
      const phaseIdx = Math.floor(this.clipTime * 4.0);
      if (phaseIdx !== this.lastStepPhase) {
        this.lastStepPhase = phaseIdx;
        if (audio) audio.pawStep(this.getFloorY(this.pos[0], this.pos[2]) > 0.005);
      }
    }
    // Always keep cat clear of coffee table even after instant pose/walk swaps!
    const [scx, scz] = this._clampCatWalk(this.pos[0], this.pos[2]);
    this.pos[0] = scx; this.pos[2] = scz;
    // Track exact rug / cat-bed surface height smoothly!
    const targetFloorY = this.getFloorY(this.pos[0], this.pos[2]);
    this.pos[1] += (targetFloorY - this.pos[1]) * Math.min(1.0, cdt * 9.0);

    // Gentle autonomous cozy living-room loop when untouched (let sleeping cats nap peacefully longer!)
    if (this.petting < 0.05 && this.tool !== 'laser') {
      this.autoIdleSec += cdt;
      const idleLimit = this.action === 'sleep' ? 36.0 : 12.0;
      if (this.autoMode && this.autoIdleSec > idleLimit) {
        this.autoIdleSec = 0.0;
        const r = Math.random();
        if (r < 0.22) this.walkTo((Math.random() - 0.5) * 0.9, -0.25 + Math.random() * 0.65, 'sit');
        else if (r < 0.36) this.napInBed();
        else if (r < 0.52) this.setAction('stretch');
        else if (r < 0.68) this.setAction('groom');
        else if (r < 0.82) this.setAction('belly');
        else if (r < 0.92) this.setAction('knead');
        else this.setAction('idle');
      }
    } else {
      this.autoIdleSec = 0.0;
    }

    // Purr & mood
    const tgtPurr = this.petting > 0.05 ? 0.96 : (this.action === 'sleep' || this.action === 'knead' ? 0.58 : (this.action === 'belly' ? 0.68 : 0.14));
    this.purr += (tgtPurr - this.purr) * Math.min(1.0, cdt * 2.4);
    this.petting = Math.max(0, this.petting - cdt * 1.45);
    if (this.petting > 0.45) this.greetingHearts = Math.min(1.0, this.greetingHearts + cdt * 0.8);

    // Autonomous Feline Attention & Natural Head-Turning AI (never frozen at camera!)
    // Uses true spring-damper physics + world-axis conjugation so Chest -> Neck -> Head -> Ears turn cleanly!
    this.hoverTimer = Math.max(0, this.hoverTimer - cdt);
    let tgtYaw = 0.0, tgtPitch = 0.0, tgtRoll = 0.0;
    const catHeadOrigin = [this.pos[0], this.pos[1] + 0.34, this.pos[2]];

    if (this.gazeManualAngles) {
      [tgtYaw, tgtPitch, tgtRoll] = this.gazeManualAngles;
    } else {
      let yawLim = 0.68, pitchLim = 0.30, rollLim = 0.21;
      let lookAtPos = null;
      if (this.action === 'sleep') {
        yawLim = 0.12; pitchLim = 0.08; rollLim = 0.08;
        tgtYaw = 0.10 * Math.sin(this.time * 0.45);
        tgtPitch = 0.06 * Math.sin(this.time * 0.35 + 0.5);
      } else if (this.action === 'groom') {
        // Gentle head freedom during pause phase between cheek wipes!
        const gPh = (this.clipTime / 3.2) % 1.0;
        const inPause = (gPh > 0.34 && gPh < 0.58) ? 1.0 : 0.18;
        yawLim = 0.34 * inPause; pitchLim = 0.16 * inPause; rollLim = 0.12 * inPause;
        lookAtPos = (camPos || [0.6, 0.55, 1.4]);
      } else if (this.action === 'knead') {
        yawLim = 0.40; pitchLim = 0.20; rollLim = 0.16;
        tgtYaw = 0.26 * Math.sin(this.time * 0.82);
        tgtRoll = 0.12 * Math.sin(this.time * 0.62 + 0.7);
        if (this.petting > 0.2 && camPos) lookAtPos = camPos;
      } else if (this.action === 'belly') {
        yawLim = 0.42; pitchLim = 0.20; rollLim = 0.18;
        lookAtPos = this.hoverTimer > 0.1 && this.hoverPos ? this.hoverPos : (camPos || [0.6, 0.55, 1.4]);
      } else if (this.action === 'stretch') {
        yawLim = 0.28; pitchLim = 0.16; rollLim = 0.12;
        tgtYaw = 0.18 * Math.sin(this.time * 1.1);
      } else {
        // idle / sit / walk / pounce: natural forward focus + curious left-right room scanning!
        if (this.tool === 'laser' && this.laser.active) {
          lookAtPos = this.laser.pos;
        } else if (this.action === 'pounce' && this.targetPos) {
          lookAtPos = [this.targetPos[0], this.rugTopY + 0.14, this.targetPos[1]];
        } else if (this.action === 'walk') {
          // Real strolling cat: naturally looks AHEAD along path AND gently glances LEFT/RIGHT observing room!
          const scanWave = Math.sin(this.time * 1.15);
          const scanYaw = 0.28 * scanWave;
          if (this.targetPos) {
            // CRITICAL FIX: targetPos is 2D [x, z] (NOT [x, y, z]!) — targetPos[2] was undefined -> NaN poisoned Chest/Head/FrontLegs!
            const steer = angleWrap(Math.atan2(this.targetPos[0] - catHeadOrigin[0], this.targetPos[1] - catHeadOrigin[2]) - this.yaw);
            tgtYaw = Math.max(-yawLim, Math.min(yawLim, steer * 0.50 + scanYaw * 0.65));
          } else {
            tgtYaw = Math.max(-yawLim, Math.min(yawLim, scanYaw));
          }
          tgtPitch = -0.05 * Math.cos(this.time * 2.3);
          tgtRoll = tgtYaw * 0.18;
        } else if (this.hoverTimer > 0.15 && this.hoverPos) {
          lookAtPos = this.hoverPos;
        } else {
          this.gazeTimer -= cdt;
          if (this.gazeTimer <= 0) this._pickNextGaze();
          if (this.gazeMode === 'forward') { tgtYaw = 0.0; tgtPitch = -0.02; tgtRoll = 0.03 * Math.sin(this.time * 0.7); }
          else if (this.gazeMode === 'camera') lookAtPos = camPos || [0.6, 0.55, 1.4];
          else if (this.gazeMode === 'yarn') lookAtPos = this.yarn.pos;
          else if (this.gazeMode === 'bed') lookAtPos = this.catBed;
          else if (this.gazeMode === 'window') lookAtPos = [-1.6, 1.15, -0.4];
          else if (this.gazeMode === 'custom' && this.gazeCustomPos) lookAtPos = this.gazeCustomPos;
          else if (this.gazeMode === 'left') { tgtYaw = 0.48 + 0.08 * Math.sin(this.time * 0.9); tgtPitch = -0.04; tgtRoll = 0.13; }
          else if (this.gazeMode === 'right') { tgtYaw = -0.48 + 0.08 * Math.sin(this.time * 0.9); tgtPitch = -0.04; tgtRoll = -0.13; }
          else { tgtYaw = 0.14 * Math.sin(this.time * 0.8); tgtPitch = 0.22; tgtRoll = 0.05; } // sniff floor
        }
      }

      if (lookAtPos) {
        const relYaw = angleWrap(Math.atan2(lookAtPos[0] - catHeadOrigin[0], lookAtPos[2] - catHeadOrigin[2]) - this.yaw);
        const horiz = Math.max(0.15, Math.hypot(lookAtPos[0] - catHeadOrigin[0], lookAtPos[2] - catHeadOrigin[2]));
        const relPitch = -Math.atan2(lookAtPos[1] - catHeadOrigin[1], horiz) * 0.72;
        tgtYaw = Math.max(-yawLim, Math.min(yawLim, relYaw));
        tgtPitch = Math.max(-pitchLim, Math.min(pitchLim, relPitch));
        // Charming subtle feline head tilt proportional to side curiosity!
        tgtRoll = Math.max(-rollLim, Math.min(rollLim, tgtYaw * 0.24 + 0.05 * Math.sin(this.time * 0.7)));
      } else {
        tgtYaw = Math.max(-yawLim, Math.min(yawLim, tgtYaw));
        tgtPitch = Math.max(-pitchLim, Math.min(pitchLim, tgtPitch));
        tgtRoll = Math.max(-rollLim, Math.min(rollLim, tgtRoll));
      }
    }

    // Finite-value guard + critically-damped smooth spring (prevents any NaN from ever poisoning skeleton!)
    if (!Number.isFinite(tgtYaw)) tgtYaw = 0.0;
    if (!Number.isFinite(tgtPitch)) tgtPitch = 0.0;
    if (!Number.isFinite(tgtRoll)) tgtRoll = 0.0;
    if (!Number.isFinite(this.headYaw) || !Number.isFinite(this.headYawVel)) { this.headYaw = 0.0; this.headYawVel = 0.0; }
    if (!Number.isFinite(this.headPitch) || !Number.isFinite(this.headPitchVel)) { this.headPitch = 0.0; this.headPitchVel = 0.0; }
    if (!Number.isFinite(this.headRoll) || !Number.isFinite(this.headRollVel)) { this.headRoll = 0.0; this.headRollVel = 0.0; }
    const k = 28.0, damp = 10.6;
    this.headYawVel += ((tgtYaw - this.headYaw) * k - this.headYawVel * damp) * cdt;
    this.headPitchVel += ((tgtPitch - this.headPitch) * k - this.headPitchVel * damp) * cdt;
    this.headRollVel += ((tgtRoll - this.headRoll) * k - this.headRollVel * damp) * cdt;
    this.headYaw += this.headYawVel * cdt;
    this.headPitch += this.headPitchVel * cdt;
    this.headRoll += this.headRollVel * cdt;

    // Advance glTF AnimationClip clock & evaluate crossfade
    const clip = this.clips[this.clipName];
    if (clip) {
      const rate = this.action === 'walk' ? Math.max(0.55, this.speed * 1.45) : (this.action === 'pounce' ? Math.max(0.85, this.speed * 2.4) : 1.0);
      this.clipTime = (this.clipTime + cdt * rate) % Math.max(0.05, clip.duration);
    }
    this.blendTimer = Math.min(1.0, this.blendTimer + cdt / Math.max(0.01, this.blendSec));
    const blendAlpha = this.blendTimer * this.blendTimer * (3.0 - 2.0 * this.blendTimer);

    this._evaluateRig(clip, blendAlpha);

    if (audio && camPos) {
      const dist = Math.hypot(camPos[0] - this.pos[0], camPos[1] - 0.3, camPos[2] - this.pos[2]);
      const rubLvl = this.touch.strength > 0.08 ? Math.min(1.0, this.touch.strength * 0.92) : 0.0;
      const rubFreq = this.tool === 'comb' ? 410 : (this.tool === 'pet' ? 580 : 840);
      audio.update(this.time, this.purr, rubLvl, rubFreq, dist, nightMix);
    }
  }

  _evaluateRig(clip, blendAlpha) {
    // 1. Start from rest pose TRS
    const tgtT = this.bones.map((b) => [b.translation[0], b.translation[1], b.translation[2]]);
    const tgtQ = this.bones.map((b) => [b.rotation[0], b.rotation[1], b.rotation[2], b.rotation[3]]);
    const tgtS = this.bones.map((b) => [b.scale[0], b.scale[1], b.scale[2]]);

    // 2. Sample active Blender-verified glTF AnimationClip directly!
    if (clip) {
      for (const ch of clip.channels) {
        const v = sampleClipChannel(ch, this.clipTime);
        if (!v) continue;
        if (ch.path === 'translation') tgtT[ch.boneIndex] = v;
        else if (ch.path === 'rotation') tgtQ[ch.boneIndex] = v;
        else if (ch.path === 'scale') tgtS[ch.boneIndex] = v;
      }
    }

    // 3. Crossfade smoothly from previous pose
    for (let i = 0; i < this.bones.length; i++) {
      if (blendAlpha < 0.999) {
        for (let k = 0; k < 3; k++) {
          this.curT[i][k] = this.prevPoseT[i][k] + (tgtT[i][k] - this.prevPoseT[i][k]) * blendAlpha;
          this.curS[i][k] = this.prevPoseS[i][k] + (tgtS[i][k] - this.prevPoseS[i][k]) * blendAlpha;
        }
        this.curQ[i] = qSlerp(this.prevPoseQ[i], tgtQ[i], blendAlpha);
      } else {
        this.curT[i] = tgtT[i];
        this.curQ[i] = tgtQ[i];
        this.curS[i] = tgtS[i];
      }
    }

    // 4. Additive biological head-turning & ear swivel using EXACT parent-world quaternion conjugation!
    // Fixes the v4 bug where Neck's diagonal rest axes & Head's local-Y (=nose!) turned yaw into sideways roll!
    const refreshWorldQ = () => {
      for (let i = 0; i < this.bones.length; i++) {
        const p = this.bones[i].parent;
        this.curWorldQ[i] = p >= 0 ? qNorm(qMul(this.curWorldQ[p], this.curQ[i])) : qNorm(this.curQ[i]);
      }
    };
    const applyCatSpaceDelta = (bname, yawRad, pitchRad, rollRad, useBoneUp = false) => {
      const idx = this.boneIdx[bname];
      if (idx === undefined) return;
      refreshWorldQ();
      const p = this.bones[idx].parent;
      const qp = p >= 0 ? this.curWorldQ[p] : [0, 0, 0, 1];
      let dqWorld;
      if (useBoneUp) {
        // Always derive anatomical UP/LEFT/NOSE from Head's exact rest basis (avoid Neck's diagonal local axes!)
        const hIdx = this.boneIdx.Head !== undefined ? this.boneIdx.Head : idx;
        const qw = this.curWorldQ[hIdx];
        const axUp = qToVec(qw, [0, 0, -1]);     // Head anatomical UP (+Y rest)
        const axLeft = qToVec(qw, [1, 0, 0]);    // Head anatomical LEFT (+X rest)
        const axFwd = qToVec(qw, [0, 1, 0]);     // Head anatomical NOSE forward (+Z rest)
        dqWorld = qMul(
          qFromAxisAngle(axUp[0], axUp[1], axUp[2], yawRad),
          qMul(
            qFromAxisAngle(axLeft[0], axLeft[1], axLeft[2], pitchRad),
            qFromAxisAngle(axFwd[0], axFwd[1], axFwd[2], rollRad)
          )
        );
      } else {
        // Upright cat-local frame: +X=cat left, +Y=UP, +Z=nose forward!
        dqWorld = qMul(
          qFromAxisAngle(0, 1, 0, yawRad),
          qMul(qFromAxisAngle(1, 0, 0, pitchRad), qFromAxisAngle(0, 0, 1, rollRad))
        );
      }
      const dqLocal = qMul(qConj(qp), qMul(dqWorld, qp));
      this.curQ[idx] = qNorm(qMul(dqLocal, this.curQ[idx]));
    };

    const curledPose = (this.action === 'sleep' || this.action === 'belly');
    if (!curledPose && (this.action === 'idle' || this.action === 'sit' || this.action === 'walk' || this.action === 'pounce' || this.action === 'knead')) {
      applyCatSpaceDelta('Chest', this.headYaw * 0.12, this.headPitch * 0.08, 0, false);
    }
    applyCatSpaceDelta('Neck', this.headYaw * 0.34, this.headPitch * 0.32, this.headRoll * 0.24, curledPose);
    applyCatSpaceDelta('Head', this.headYaw * 0.54, this.headPitch * 0.60, this.headRoll * 0.76, curledPose);

    // Ears swivel subtly toward the active gaze side + spontaneous ear twitches!
    const earLeadL = Math.max(0, this.headYaw) * 0.28 + this.earTwitchL * 0.26;
    const earLeadR = Math.max(0, -this.headYaw) * 0.28 + this.earTwitchR * 0.26;
    applyCatSpaceDelta('Ear_L', earLeadL, -this.earTwitchL * 0.18, this.earTwitchL * 0.12, curledPose);
    applyCatSpaceDelta('Ear_R', -earLeadR, -this.earTwitchR * 0.18, -this.earTwitchR * 0.12, curledPose);

    // Eyelids are now rendered seamlessly inside cat_v3.wgsl fsBase (skip bone rotation on hidden CatEyelids mesh)
    if (false && this.boneIdx.Eyelid_L !== undefined) {
      const lidIdxL = this.boneIdx.Eyelid_L;
      const lidIdxR = this.boneIdx.Eyelid_R;
      const bp = this.blinkProgress;
      // Rotate eyelid shell downward across cornea (+X in local glTF Y-up? Verified during T4 QA!)
      const dq = qFromAxisAngle(1, 0, 0, bp * 0.95);
      this.curQ[lidIdxL] = qNorm(qMul(this.curQ[lidIdxL], dq));
      if (lidIdxR !== undefined) this.curQ[lidIdxR] = qNorm(qMul(this.curQ[lidIdxR], dq));
      // Gently reveal scale from resting slight tuck if Blender closed via rotation/scale
      this.curS[lidIdxL] = [1.0, 1.0, 1.0];
      if (lidIdxR !== undefined) this.curS[lidIdxR] = [1.0, 1.0, 1.0];
    }

    // 5. Compute hierarchical skin matrices
    for (let i = 0; i < this.bones.length; i++) {
      const b = this.bones[i];
      const localM = m4FromTRS(this.curT[i], this.curQ[i], this.curS[i]);
      if (b.parent >= 0) m4Mul(this.worldMats[b.parent], localM, this.worldMats[i]);
      else this.worldMats[i].set(localM);
      m4Mul(this.worldMats[i], this.ibm.subarray(i * 16, i * 16 + 16), this.skinData.subarray(i * 16, i * 16 + 16));
    }
  }
}
