// 240 Hz Free-Motion Quadruped Cat Biomechanics, AI State Machine & Interactive Physics
// Actions: idle | walk | sit | stretch | belly | groom | sleep | pounce
// Features:
//  - Smooth spring-damped joint rotations driving the exact fitted CatRig bones (zero snapping!)
//  - Autonomous cozy living-room AI (wander, sit, stretch, occasionally roll belly or nap!)
//  - Click-to-walk target, real-time Laser chase & pounce, physical Yarn Ball toss & batting!
//  - 240 Hz tail sway, ear twitch, head look-at tracking, breathing, intimacy & purring!

function qFromEulerXYZ(rx, ry, rz) {
  const cx = Math.cos(rx * 0.5), sx = Math.sin(rx * 0.5);
  const cy = Math.cos(ry * 0.5), sy = Math.sin(ry * 0.5);
  const cz = Math.cos(rz * 0.5), sz = Math.sin(rz * 0.5);
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ];
}

function qMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

function qConj(q) {
  return [-q[0], -q[1], -q[2], q[3]];
}

function qFromAxisAngle(ax, ay, az, rad) {
  const s = Math.sin(rad * 0.5);
  const len = Math.hypot(ax, ay, az) || 1;
  return [(ax / len) * s, (ay / len) * s, (az / len) * s, Math.cos(rad * 0.5)];
}

function m4FromTRS(t, q, s) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const sx = s[0], sy = s[1], sz = s[2];
  return new Float32Array([
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    t[0], t[1], t[2], 1,
  ]);
}

function m4Mul(a, b, out) {
  const o = out || new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4 + 0], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    o[c * 4 + 0] = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
    o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
    o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return o;
}

function angleWrap(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export class CatSim {
  constructor(glb) {
    this.bones = glb.bones || [];
    this.boneIdx = glb.boneNameToIdx || {};
    this.ibm = glb.inverseBindMatrices;
    this.jointCount = Math.max(1, this.bones.length);
    this.worldMats = Array.from({ length: this.jointCount }, () => new Float32Array(16));
    this.skinData = new Float32Array(this.jointCount * 16);

    // Precompute rest-pose world quaternions for exact world-axis bone deltas (independent of Blender bone roll!)
    this.restWorldQ = Array.from({ length: this.jointCount }, () => [0, 0, 0, 1]);
    for (let i = 0; i < this.bones.length; i++) {
      const b = this.bones[i];
      this.restWorldQ[i] = b.parent >= 0 ? qMul(this.restWorldQ[b.parent], b.rotation) : [...b.rotation];
    }
    this.curWorldQ = this.bones.map(() => [0, 0, 0, 1]);
    this.tgtWorldQ = this.bones.map(() => [0, 0, 0, 1]);
    this.curHipsOff = [0, 0, 0];
    this.tgtHipsOff = [0, 0, 0];

    // Cat world locomotion state (note: glTF hero faces +Z or -Z? Let's verify in Blender export: Blender -Y -> glTF +Z!)
    this.pos = [0.0, 0.005, 0.08];
    this.yaw = 0.25; // facing gently toward front-left camera
    this.speed = 0.0;
    this.gaitPhase = 0.0;
    this.lastStepHalf = 0;

    // Behavior state
    this.action = 'idle';
    this.actionTimer = 0.0;
    this.autoIdleSec = 0.0;
    this.targetPos = null; // [x, z] for click-to-walk / laser / yarn
    this.autoMode = true;

    // Interactive props & mood
    this.time = 0.0;
    this.intimacy = 42.0;
    this.purr = 0.15;
    this.petting = 0.0;
    this.tool = 'pet'; // 'pet' | 'comb' | 'laser' | 'yarn'
    this.earTwitchL = 0.0;
    this.earTwitchR = 0.0;
    this.headYaw = 0.0;
    this.headPitch = 0.0;
    this.meowCooldown = 0.0;

    // Yarn ball rigid-body physics
    this.yarn = { pos: [0.55, 0.055, 0.42], vel: [0, 0, 0], radius: 0.055, active: true };
    // Laser dot state
    this.laser = { pos: [0.2, 0.006, 0.2], active: false };
    // Touch hit state
    this.touch = { pos: [0, 0.28, 0], dir: [0, 0, 0], strength: 0, uv: [0.5, 0.5] };
  }

  setAction(name) {
    this.action = name;
    this.actionTimer = 0.0;
    if (name === 'walk') {
      if (!this.targetPos) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 0.35 + Math.random() * 0.45;
        this.targetPos = [Math.cos(ang) * rad, Math.sin(ang) * rad * 0.72 + 0.08];
      }
    } else if (name !== 'pounce') {
      this.targetPos = null;
      this.speed = 0.0;
      this.laser.active = false;
    }
  }

  walkTo(x, z) {
    const cx = Math.max(-0.98, Math.min(0.98, x));
    const cz = Math.max(-0.68, Math.min(0.76, z));
    this.targetPos = [cx, cz];
    if (this.action === 'sleep' || this.action === 'belly' || this.action === 'sit' || this.action === 'stretch' || this.action === 'groom') {
      this.action = 'walk';
      this.actionTimer = 0;
    }
  }

  tossYarn(vx, vz) {
    this.yarn.vel[0] = Math.max(-2.6, Math.min(2.6, vx));
    this.yarn.vel[2] = Math.max(-2.6, Math.min(2.6, vz));
    this.yarn.vel[1] = 0.65;
    this.action = 'pounce';
    this.actionTimer = 0;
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

  step(dt, audio, camPos) {
    const clampedDt = Math.min(0.05, Math.max(0.001, dt));
    this.time += clampedDt;
    this.actionTimer += clampedDt;
    this.meowCooldown = Math.max(0, this.meowCooldown - clampedDt);

    // Random subtle ear twitches
    if (Math.random() < clampedDt * 0.45) {
      if (Math.random() < 0.5) this.earTwitchL = 1.0;
      else this.earTwitchR = 1.0;
    }
    this.earTwitchL = Math.max(0, this.earTwitchL - clampedDt * 5.2);
    this.earTwitchR = Math.max(0, this.earTwitchR - clampedDt * 5.2);

    // Yarn ball physics on the wool rug
    const y = this.yarn;
    y.pos[0] += y.vel[0] * clampedDt;
    y.pos[1] += y.vel[1] * clampedDt;
    y.pos[2] += y.vel[2] * clampedDt;
    y.vel[1] -= 9.8 * clampedDt;
    if (y.pos[1] < y.radius + 0.004) {
      y.pos[1] = y.radius + 0.004;
      if (Math.abs(y.vel[1]) > 0.28) {
        if (audio) audio.yarnBounce(Math.abs(y.vel[1]));
        y.vel[1] = -y.vel[1] * 0.42;
      } else {
        y.vel[1] = 0;
      }
      const fric = Math.exp(-clampedDt * 2.8);
      y.vel[0] *= fric;
      y.vel[2] *= fric;
    }
    // Keep yarn inside rug/floor view bounds
    if (y.pos[0] < -1.25) { y.pos[0] = -1.25; y.vel[0] = Math.abs(y.vel[0]) * 0.65; }
    if (y.pos[0] >  1.15) { y.pos[0] =  1.15; y.vel[0] = -Math.abs(y.vel[0]) * 0.65; }
    if (y.pos[2] < -0.78) { y.pos[2] = -0.78; y.vel[2] = Math.abs(y.vel[2]) * 0.65; }
    if (y.pos[2] >  1.15) { y.pos[2] =  1.15; y.vel[2] = -Math.abs(y.vel[2]) * 0.65; }

    // Chase laser dot or yarn ball automatically!
    if (this.tool === 'laser' && this.laser.active) {
      this.targetPos = [this.laser.pos[0], this.laser.pos[2]];
      this.action = 'pounce';
    } else if (this.tool === 'yarn' && Math.hypot(y.vel[0], y.vel[2]) > 0.08) {
      this.targetPos = [y.pos[0], y.pos[2]];
      this.action = 'pounce';
    }

    // Bat yarn ball when cat catches up to it!
    const distYarn = Math.hypot(this.pos[0] - y.pos[0], this.pos[2] - y.pos[2]);
    if (this.action === 'pounce' && distYarn < 0.24 && this.tool !== 'laser') {
      const ang = this.yaw + (Math.random() - 0.5) * 0.7;
      y.vel[0] += Math.sin(ang) * 1.15;
      y.vel[2] += Math.cos(ang) * 1.15;
      y.vel[1] += 0.35;
      if (audio) audio.yarnBounce(1.1);
    }

    // Locomotion toward targetPos
    let wantSpeed = 0.0;
    if (this.targetPos && (this.action === 'walk' || this.action === 'pounce')) {
      const dx = this.targetPos[0] - this.pos[0];
      const dz = this.targetPos[1] - this.pos[2];
      const d = Math.hypot(dx, dz);
      const stopDist = this.action === 'pounce' ? 0.14 : 0.06;
      if (d > stopDist) {
        const tgtYaw = Math.atan2(dx, dz);
        const dyaw = angleWrap(tgtYaw - this.yaw);
        this.yaw += dyaw * Math.min(1.0, clampedDt * (this.action === 'pounce' ? 8.5 : 4.2));
        wantSpeed = this.action === 'pounce' ? Math.min(0.95, d * 1.9) : Math.min(0.42, d * 1.2);
        // Slow down while making tight turns
        wantSpeed *= Math.max(0.25, Math.cos(dyaw * 0.7));
      } else {
        wantSpeed = 0.0;
        if (this.action === 'walk') {
          this.targetPos = null;
          this.action = 'sit';
          this.actionTimer = 0;
        }
      }
    }

    this.speed += (wantSpeed - this.speed) * Math.min(1.0, clampedDt * 8.0);
    if (this.speed > 0.015) {
      this.pos[0] += Math.sin(this.yaw) * this.speed * clampedDt;
      this.pos[2] += Math.cos(this.yaw) * this.speed * clampedDt;
      this.pos[0] = Math.max(-1.05, Math.min(1.05, this.pos[0]));
      this.pos[2] = Math.max(-0.72, Math.min(0.82, this.pos[2]));
      const cycleFreq = this.action === 'pounce' ? 11.5 : 7.8;
      this.gaitPhase += clampedDt * cycleFreq * (0.4 + this.speed * 1.45);
      const half = Math.floor(this.gaitPhase / Math.PI);
      if (half !== this.lastStepHalf) {
        this.lastStepHalf = half;
        if (audio) audio.pawStep(Math.abs(this.pos[0]) < 1.25 && Math.abs(this.pos[2]) < 0.98);
      }
    }

    // Gentle autonomous life loop when untouched
    if (this.petting < 0.05 && this.tool !== 'laser') {
      this.autoIdleSec += clampedDt;
      if (this.autoMode && this.autoIdleSec > 10.0) {
        this.autoIdleSec = 0.0;
        const r = Math.random();
        if (r < 0.25) this.setAction('walk');
        else if (r < 0.45) this.setAction('sit');
        else if (r < 0.62) this.setAction('stretch');
        else if (r < 0.78) this.setAction('groom');
        else if (r < 0.90) this.setAction('belly');
        else this.setAction('idle');
      }
    } else {
      this.autoIdleSec = 0.0;
    }

    // Mood / purr dynamics
    const targetPurr = this.petting > 0.05 ? 0.95 : (this.action === 'sleep' ? 0.45 : (this.action === 'belly' ? 0.62 : 0.14));
    this.purr += (targetPurr - this.purr) * Math.min(1.0, clampedDt * 2.5);
    this.petting = Math.max(0, this.petting - clampedDt * 1.6);

    // Subtle look-at tracking toward camera or laser!
    const lookTgt = (this.tool === 'laser' && this.laser.active) ? this.laser.pos : (camPos || [0.4, 0.5, 1.3]);
    const lx = lookTgt[0] - this.pos[0];
    const lz = lookTgt[2] - this.pos[2];
    const relYaw = angleWrap(Math.atan2(lx, lz) - this.yaw);
    this.headYaw += (Math.max(-0.55, Math.min(0.55, relYaw)) - this.headYaw) * Math.min(1.0, clampedDt * 5.0);
    const dyHead = (lookTgt[1] - 0.34);
    this.headPitch += (Math.max(-0.32, Math.min(0.32, -dyHead * 0.45)) - this.headPitch) * Math.min(1.0, clampedDt * 4.5);

    this._computeTargetPose();
    this._blendAndUpdateMatrices(clampedDt);

    if (audio && camPos) {
      const dist = Math.hypot(camPos[0] - this.pos[0], camPos[1] - 0.3, camPos[2] - this.pos[2]);
      const rubLvl = this.touch.strength > 0.08 ? Math.min(1.0, this.touch.strength * 0.9) : 0.0;
      const rubFreq = this.tool === 'comb' ? 420 : (this.tool === 'pet' ? 620 : 880);
      audio.update(this.time, this.purr, rubLvl, rubFreq, dist);
    }
  }

  // Set character-space Euler delta around X (pitch: +X tilts nose/paws backward/down), Y (yaw), Z (roll: +Z rolls belly up!)
  // Character rest frame in glTF: +X = left, +Y = up, +Z = nose/forward!
  _set(name, rx, ry, rz) {
    const i = this.boneIdx[name];
    if (i !== undefined) {
      const qx = qFromAxisAngle(1, 0, 0, rx);
      const qy = qFromAxisAngle(0, 1, 0, ry);
      const qz = qFromAxisAngle(0, 0, 1, rz);
      this.tgtWorldQ[i] = qMul(qz, qMul(qy, qx));
    }
  }

  _computeTargetPose() {
    for (let i = 0; i < this.tgtWorldQ.length; i++) {
      this.tgtWorldQ[i][0] = 0; this.tgtWorldQ[i][1] = 0; this.tgtWorldQ[i][2] = 0; this.tgtWorldQ[i][3] = 1;
    }
    this.tgtHipsOff = [0, 0, 0];

    const t = this.time;
    const p = this.gaitPhase;
    const breath = Math.sin(t * 2.15);

    const tailBaseSway = Math.sin(t * 1.45) * 0.14;
    const tailTipSway = Math.sin(t * 1.45 - 0.9) * 0.20;
    this._set('Spine', breath * 0.018, 0, 0);
    this._set('Chest', -breath * 0.022, 0, 0);
    this._set('Head', this.headPitch * 0.55 + breath * 0.025, this.headYaw * 0.55, Math.sin(t * 0.8) * 0.035);
    this._set('Neck', this.headPitch * 0.30, this.headYaw * 0.32, 0);
    this._set('Ear_L', -this.earTwitchL * 0.32, 0, this.earTwitchL * 0.20);
    this._set('Ear_R', -this.earTwitchR * 0.32, 0, -this.earTwitchR * 0.20);

    for (let k = 1; k <= 6; k++) {
      const w = k / 6;
      this._set(`Tail_${k}`, Math.sin(t * 1.2 + k * 0.5) * 0.045 * w, 0, tailBaseSway * (0.4 + 0.6 * w) + tailTipSway * w * 0.40);
    }

    if (this.speed > 0.025) {
      const amp = Math.min(1.0, this.speed * 2.1) * (this.action === 'pounce' ? 0.50 : 0.34);
      const bob = Math.abs(Math.sin(p)) * 0.014 * amp * 2.0;
      this.tgtHipsOff = [0, -bob, 0];
      const fL = Math.sin(p), fR = Math.sin(p + Math.PI);
      const rL = Math.sin(p + Math.PI * 0.85), rR = Math.sin(p - Math.PI * 0.15);

      this._set('FrontUpper_L', -fL * amp, 0, 0);
      this._set('FrontLower_L', Math.max(0, -fL) * amp * 0.72, 0, 0);
      this._set('FrontUpper_R', -fR * amp, 0, 0);
      this._set('FrontLower_R', Math.max(0, -fR) * amp * 0.72, 0, 0);
      this._set('RearUpper_L', -rL * amp * 0.90, 0, 0);
      this._set('RearLower_L', Math.max(0, rL) * amp * 0.65, 0, 0);
      this._set('RearUpper_R', -rR * amp * 0.90, 0, 0);
      this._set('RearLower_R', Math.max(0, rR) * amp * 0.65, 0, 0);
      this._set('Spine', Math.cos(p) * 0.04 * amp, Math.sin(p) * 0.06 * amp, 0);
      this._set('Head', -0.05, this.headYaw * 0.45, 0);
      return;
    }

    if (this.action === 'sit') {
      // Exact glTF world axes (+X left, +Y up, +Z nose):
      this.tgtHipsOff = [0, -0.025, 0];
      this._set('Hips', -0.34, 0, 0);
      this._set('Spine', 0.14, 0, 0);
      this._set('Chest', 0.10, 0, 0);
      this._set('Neck', 0.10, this.headYaw * 0.35, 0);
      this._set('Head', this.headPitch * 0.5, this.headYaw * 0.55, Math.sin(t * 0.9) * 0.045);
      this._set('RearUpper_L', -0.52, 0, 0);
      this._set('RearLower_L', 0.92, 0, 0);
      this._set('RearHock_L', -0.22, 0, 0);
      this._set('RearUpper_R', -0.52, 0, 0);
      this._set('RearLower_R', 0.92, 0, 0);
      this._set('RearHock_R', -0.22, 0, 0);
      this._set('FrontUpper_L', 0.12, 0, 0);
      this._set('FrontUpper_R', 0.12, 0, 0);
      for (let k = 1; k <= 6; k++) this._set(`Tail_${k}`, 0.14 * (k / 6), 0, Math.sin(t * 1.1 + k * 0.4) * 0.10);
    } else if (this.action === 'stretch') {
      const ph = Math.sin(Math.min(Math.PI, Math.max(0.35, this.actionTimer * 1.3)));
      const amt = 0.55 + 0.45 * ph;
      this.tgtHipsOff = [0, -0.012 * amt, 0];
      this._set('Hips', 0.16 * amt, 0, 0);
      this._set('Chest', 0.28 * amt, 0, 0);
      this._set('Neck', -0.36 * amt, 0, 0);
      this._set('Head', -0.14 * amt, 0, 0);
      this._set('FrontUpper_L', -0.68 * amt, 0, 0);
      this._set('FrontUpper_R', -0.68 * amt, 0, 0);
      this._set('FrontLower_L', 0.18 * amt, 0, 0);
      this._set('FrontLower_R', 0.18 * amt, 0, 0);
      for (let k = 1; k <= 6; k++) this._set(`Tail_${k}`, -0.05, 0, Math.sin(t * 2.4 + k) * 0.06);
    } else if (this.action === 'belly') {
      // Adorable rolled-on-back kitty resting snugly ON the wool rug!
      const wiggle = Math.sin(t * 2.4) * (0.05 + this.petting * 0.10);
      this.tgtHipsOff = [0, -0.065, 0];
      this._set('Hips', 0, 0, 2.75 + wiggle);
      this._set('Head', -0.18, this.headYaw * 0.3, -0.35 + wiggle);
      this._set('FrontUpper_L', -0.42 + Math.sin(t * 2.9) * 0.10, 0, 0.22);
      this._set('FrontLower_L', 0.72 + Math.sin(t * 2.9 + 0.5) * 0.12, 0, 0);
      this._set('FrontUpper_R', -0.36 + Math.cos(t * 2.9) * 0.10, 0, -0.22);
      this._set('FrontLower_R', 0.68 + Math.cos(t * 2.9 + 0.5) * 0.12, 0, 0);
      this._set('RearUpper_L', 0.35, 0, 0.18);
      this._set('RearLower_L', 0.55, 0, 0);
      this._set('RearUpper_R', 0.28, 0, -0.18);
      this._set('RearLower_R', 0.50, 0, 0);
      for (let k = 1; k <= 6; k++) this._set(`Tail_${k}`, 0.12, 0, 0.10);
    } else if (this.action === 'groom') {
      const lick = Math.sin(t * 4.2);
      this.tgtHipsOff = [0, -0.055, 0];
      this._set('Hips', -0.42, 0, 0);
      this._set('Spine', 0.18, 0.08, 0);
      this._set('Chest', 0.16, 0.10, 0);
      this._set('Neck', 0.32, 0.22, 0);
      this._set('Head', 0.25 + lick * 0.10, 0.18, -0.16);
      this._set('FrontUpper_L', -0.92 + lick * 0.08, 0.10, -0.18);
      this._set('FrontLower_L', 1.15 - lick * 0.10, 0, 0);
      this._set('RearUpper_L', -0.60, 0, 0);
      this._set('RearLower_L', 1.12, 0, 0);
      this._set('RearUpper_R', -0.60, 0, 0);
      this._set('RearLower_R', 1.12, 0, 0);
    } else if (this.action === 'sleep') {
      // Cozy curled-up loaf nap resting squarely on the wool rug!
      this.tgtHipsOff = [0, -0.12, 0];
      this._set('Hips', 0.0, 0.18, 0.12);
      this._set('Spine', -0.06 + breath * 0.02, 0.26, 0);
      this._set('Chest', 0.06, 0.24, 0);
      this._set('Neck', 0.18, 0.22, 0);
      this._set('Head', 0.28 + breath * 0.025, 0.26, 0.14);
      this._set('FrontUpper_L', -0.95, 0, 0.14);
      this._set('FrontLower_L', 1.40, 0, 0);
      this._set('FrontUpper_R', -0.95, 0, -0.14);
      this._set('FrontLower_R', 1.40, 0, 0);
      this._set('RearUpper_L', -0.82, 0, 0.16);
      this._set('RearLower_L', 1.45, 0, 0);
      this._set('RearUpper_R', -0.82, 0, -0.16);
      this._set('RearLower_R', 1.45, 0, 0);
      for (let k = 1; k <= 6; k++) this._set(`Tail_${k}`, 0.18, 0.20, 0.08);
    } else if (this.action === 'pounce') {
      this.tgtHipsOff = [0, -0.045, 0];
      this._set('Chest', 0.16, 0, 0);
      this._set('Head', -0.12, this.headYaw * 0.85, 0);
      this._set('FrontUpper_L', -0.26, 0, 0);
      this._set('FrontLower_L', 0.44, 0, 0);
      this._set('FrontUpper_R', -0.26, 0, 0);
      this._set('FrontLower_R', 0.44, 0, 0);
      const wiggle = Math.sin(t * 14.0) * 0.08;
      for (let k = 1; k <= 6; k++) this._set(`Tail_${k}`, 0.04, 0, wiggle * (k / 4));
    }

    if (this.petting > 0.08 && this.action !== 'sleep') {
      this._set('Tail_1', 0, 0, Math.sin(t * 3.8) * 0.20 * this.petting);
    }
  }

  _blendAndUpdateMatrices(dt) {
    const k = Math.min(1.0, dt * 7.5);
    for (let i = 0; i < 3; i++) this.curHipsOff[i] += (this.tgtHipsOff[i] - this.curHipsOff[i]) * k;

    for (let i = 0; i < this.bones.length; i++) {
      const b = this.bones[i];
      const cq = this.curWorldQ[i], tq = this.tgtWorldQ[i];
      // Shortest-arc nlerp
      const dot = cq[0] * tq[0] + cq[1] * tq[1] + cq[2] * tq[2] + cq[3] * tq[3];
      const sgn = dot < 0 ? -1 : 1;
      for (let a = 0; a < 4; a++) cq[a] += (tq[a] * sgn - cq[a]) * k;
      const len = Math.hypot(cq[0], cq[1], cq[2], cq[3]) || 1;
      cq[0] /= len; cq[1] /= len; cq[2] /= len; cq[3] /= len;

      // Convert character-space world rotation delta cq into bone's local rest frame:
      // localQ = conj(restWorldQ) * cq * restWorldQ * b.rotation
      const rw = this.restWorldQ[i];
      const localDelta = qMul(qConj(rw), qMul(cq, rw));
      const q = qMul(b.rotation, localDelta);

      const t = b.name === 'Hips'
        ? [b.translation[0] + this.curHipsOff[0], b.translation[1] + this.curHipsOff[1], b.translation[2] + this.curHipsOff[2]]
        : b.translation;
      const localM = m4FromTRS(t, q, b.scale);
      if (b.parent >= 0) {
        m4Mul(this.worldMats[b.parent], localM, this.worldMats[i]);
      } else {
        this.worldMats[i].set(localM);
      }
      const ibmSlice = this.ibm.subarray(i * 16, i * 16 + 16);
      m4Mul(this.worldMats[i], ibmSlice, this.skinData.subarray(i * 16, i * 16 + 16));
    }
  }
}
