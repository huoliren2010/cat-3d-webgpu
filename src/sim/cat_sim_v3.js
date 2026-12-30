// True-3D Free-Motion Cat Simulation & glTF AnimationClip Engine v3.0
// - Plays REAL Blender-verified, vertex-grounded glTF AnimationClips (idle, walk, trot, sit, stretch, belly, groom, sleep, knead)
// - Smooth shortest-arc slerp crossfading between ANY two clips (zero popping/snapping!)
// - Additive gentle head/neck Look-At tracking toward camera/laser/yarn, spontaneous ear twitches & slow-blinks!
// - Dynamic pupil dilation (narrow slits in sunlit day, wide adorable circles chasing laser/yarn or at night!)
// Autonomous cozy living-room AI (alternates strolling to sunny rug / napping in cat bed / stretching / grooming / kneading!)
// - Physical yarn ball rolling, rug friction, wall bounce & cat paw batting!
// - v11.1: World-space foot-anchored 4-beat slow walk, stopping foot-settling, and pelvis-back-down sit/stand IK (QuadrupedGaitIK)

import { QuadrupedGaitIK } from './quadruped_gait_ik.js';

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
  if (!Number.isFinite(a)) return 0;
  return Math.atan2(Math.sin(a), Math.cos(a));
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

function m4ToDualQuat(m, out, off) {
  // Exact column-major rigid mat4 -> unit dual quaternion (qr, qd) at out[off..off+8]
  const m00 = m[0], m10 = m[1], m20 = m[2];
  const m01 = m[4], m11 = m[5], m21 = m[6];
  const m02 = m[8], m12 = m[9], m22 = m[10];
  const trace = m00 + m11 + m22;
  let qx, qy, qz, qw;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1.0) * 2.0;
    qw = 0.25 * s;
    qx = (m21 - m12) / s;
    qy = (m02 - m20) / s;
    qz = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(Math.max(1e-8, 1.0 + m00 - m11 - m22)) * 2.0;
    qw = (m21 - m12) / s;
    qx = 0.25 * s;
    qy = (m01 + m10) / s;
    qz = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(Math.max(1e-8, 1.0 + m11 - m00 - m22)) * 2.0;
    qw = (m02 - m20) / s;
    qx = (m01 + m10) / s;
    qy = 0.25 * s;
    qz = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(Math.max(1e-8, 1.0 + m22 - m00 - m11)) * 2.0;
    qw = (m10 - m01) / s;
    qx = (m02 + m20) / s;
    qy = (m12 + m21) / s;
    qz = 0.25 * s;
  }
  const ql = Math.hypot(qx, qy, qz, qw) || 1.0;
  qx /= ql; qy /= ql; qz /= ql; qw /= ql;
  const tx = m[12], ty = m[13], tz = m[14];
  out[off + 0] = qx; out[off + 1] = qy; out[off + 2] = qz; out[off + 3] = qw;
  out[off + 4] = 0.5 * ( tx * qw + ty * qz - tz * qy);
  out[off + 5] = 0.5 * (-tx * qz + ty * qw + tz * qx);
  out[off + 6] = 0.5 * ( tx * qy - ty * qx + tz * qw);
  out[off + 7] = 0.5 * (-tx * qx - ty * qy - tz * qz);
}

export class CatSimV3 {
  constructor(glb, roomMeta = {}, cloudMeta = {}) {
    this.bones = glb.bones || [];
    this.boneIdx = glb.boneNameToIdx || {};
    this.ibm = glb.inverseBindMatrices;
    this.clips = glb.clips || {};
    this.jointCount = Math.max(1, this.bones.length);
    this.worldMats = Array.from({ length: this.jointCount }, () => new Float32Array(16));
    this.skinData = new Float32Array(this.jointCount * 16);
    this.skinDQ = new Float32Array(this.jointCount * 8);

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
    // Cloud-Cat companion props (from cloud_props_meta.json!)
    this.foodBowl = cloudMeta.foodBowlCenter || [-0.862, this.rugTopY + 0.028, 0.28];
    this.waterBowl = cloudMeta.waterBowlCenter || [-0.698, this.rugTopY + 0.052, 0.28];
    this.bowlMatBox = cloudMeta.bowlMatBox || { minX: -0.98, maxX: -0.58, minZ: 0.16, maxZ: 0.40 };
    this.bowlEatStand = cloudMeta.bowlEatStandPos || [-0.862, 0.57];
    this.bowlDrinkStand = cloudMeta.bowlDrinkStandPos || [-0.698, 0.57];
    this.scratcher = cloudMeta.scratcherCenter || [0.90, this.rugTopY + 0.06, 0.62];
    this.scratcherBox = cloudMeta.scratcherBox || { minX: 0.65, maxX: 1.15, minZ: 0.46, maxZ: 0.78 };
    // Position cat centered in front of the corrugated pad so both extended front paws rake directly ON the cardboard!
    this.scratchStand = [this.scratcherBox.minX - 0.135, this.scratcher[2]];
    this.tvCenter = cloudMeta.tvCenter || [0.0, 0.87, 2.921];
    this.tvConsoleBox = cloudMeta.tvConsoleBox || { minX: -0.82, maxX: 0.82, minZ: 2.67, maxZ: 3.11 };
    this.tvWatchStand = cloudMeta.tvWatchStandPos || [0.02, 1.04];

    this.tvChannel = 1; // 0=off, 1=birds, 2=fireplace, 3=fish
    this.kibbleLevel = 0.72;
    this.waterLevel = 0.85;
    this.drinkRipple = 0.0;
    this.finishAction = 'sit';
    this.finishYaw = null;
    this.postArriveYaw = null;
    this.waypoints = [];
    this.userGoalLock = false;
    this.eatingTreat = false;
    this.treatEatEndTimer = 0.0;
    this._stuckTimer = 0.0;
    this._stuckRefPos = null;
    this.propSfxTimer = 0.0;
    this.treat = { pos: [0.18, this.rugTopY + 0.012, 0.52], vel: [0, 0, 0], yaw: 0.4, active: false };

    // World locomotion state (cat rests squarely ON top of the 1.2cm wool rug!)
    this.pos = [0.05, this.rugTopY, 0.14];
    this.yaw = 0.36; // cute 3/4 view toward hero camera
    this.speed = 0.0;
    this.lastStepPhase = 0;
    this.freeStroll = false;          // Continuous free-walk mode when user clicks '散步' button
    this._pendingFinishYaw = null;    // Preserved target yaw across stopping foot-settling phase
    this._pendingWasTreat = false;    // Preserved treat-eating flag across stopping phase

    // World-space foot-anchored 4-beat gait, stopping foot-plant & pelvis-back-down sit/stand IK controller
    this.gaitIK = new QuadrupedGaitIK(this.bones, this.boneIdx);
    this.gaitIK.resetAnchorsToPose(this, false);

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
    // Compute exact rest world quaternion inverse per bone so head-turn axes work cleanly on ANY glTF rig (55-bone MC or 32-bone)!
    this.restWorldQ = this.bones.map(() => [0, 0, 0, 1]);
    for (let i = 0; i < this.bones.length; i++) {
      const p = this.bones[i].parent;
      const rq = this.bones[i].rotation;
      this.restWorldQ[i] = p >= 0 ? qNorm(qMul(this.restWorldQ[p], rq)) : qNorm(rq);
    }
    this.restWorldQInv = this.restWorldQ.map((q) => qConj(q));
    this.boneAlias = {
      Chest: 'Chest',
      Neck1: this.boneIdx.Neck1 !== undefined ? 'Neck1' : null,
      Neck2: this.boneIdx.Neck2 !== undefined ? 'Neck2' : null,
      Neck: this.boneIdx.Neck !== undefined ? 'Neck' : null,
      Head: 'Head',
      Ear_L: 'Ear_L',
      Ear_R: 'Ear_R',
    };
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
    if (name === 'drink') return this.clips.eat ? 'eat' : 'idle';
    if (name === 'watch_tv') return this.clips.watch_tv ? 'watch_tv' : (this.clips.sit ? 'sit' : 'idle');
    if (name === 'scratch') return this.clips.scratch ? 'scratch' : (this.clips.knead ? 'knead' : 'idle');
    if (name === 'eat') return this.clips.eat ? 'eat' : (this.clips.idle ? 'idle' : Object.keys(this.clips)[0]);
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

  // Pick a calm forward stroll waypoint on the rug so clicking '散步' walks forward naturally instead of in-place
  _pickForwardStrollTarget() {
    const tryAngles = [0.0, 0.45, -0.45, 0.95, -0.95, 1.55, -1.55, Math.PI];
    for (const da of tryAngles) {
      const ang = this.yaw + da;
      const dist = da === 0.0 ? 0.68 : 0.62;
      const rawX = this.pos[0] + Math.sin(ang) * dist;
      const rawZ = this.pos[2] + Math.cos(ang) * dist;
      const [cx, cz] = this._clampCatWalk(rawX, rawZ);
      if (Math.hypot(cx - this.pos[0], cz - this.pos[2]) > 0.26 && this._pointClearOfObstacles(cx, cz)) {
        return [cx, cz];
      }
    }
    return [0.02, 0.18];
  }

  // Smooth walk-to-stop transition ('停步落足衔接'):
  // Decelerates forward motion while keeping grounded paws locked to the rug and landing any airborne paw
  // into neutral 4-paw standing alignment before settling into afterAction ('idle' | 'sit' | prop action).
  stopWalk(afterAction = 'idle') {
    this.freeStroll = false;
    this.targetPos = null;
    this.waypoints = [];
    this._stuckTimer = 0.0;
    this._stuckRefPos = null;
    this.laser.active = false;
    if (afterAction === 'idle' || afterAction === 'sit') {
      this.userGoalLock = false;
    }
    if (this.gaitIK && this.gaitIK.enabled && (this.action === 'walk' || this.speed > 0.015 || this.gaitIK._anyFootMidAir())) {
      this.gaitIK.requestStop(this, afterAction);
      return;
    }
    this.setAction(afterAction, false);
  }

  setAction(name, instant = false) {
    // Route walk -> idle/sit through smooth stopping foot-plant settling instead of snapping speed=0 mid-stride!
    if (!instant && this.action === 'walk' && (name === 'idle' || name === 'sit') &&
        this.gaitIK && this.gaitIK.enabled && (this.speed > 0.015 || this.gaitIK._anyFootMidAir())) {
      this._pendingFinishYaw = null;
      this._pendingWasTreat = false;
      this.stopWalk(name);
      return;
    }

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
      if (this.gaitIK) {
        this.gaitIK.onActionCommand(this, name, instant);
      }
      if (instant) {
        if (name === 'sleep') this.blinkProgress = 1.0;
        else if (name === 'knead') this.blinkProgress = 0.58;
        else if (name === 'groom') this.blinkProgress = 0.45;
        else if (name === 'belly' || name === 'eat' || name === 'drink') this.blinkProgress = 0.36;
        else this.blinkProgress = 0.0;
        this._evaluateRig(this.clips[this.clipName], 1.0);
      }
    } else if (this.gaitIK && (name === 'idle' || name === 'sit' || name === 'walk')) {
      this.gaitIK.onActionCommand(this, name, instant);
    }

    if (name === 'walk') {
      if (!instant && !this.targetPos) {
        // Direct '散步' trigger: stroll calmly forward across the rug until user stops or switches action
        this.freeStroll = true;
        const [sx, sz] = this._pickForwardStrollTarget();
        this.waypoints = this._computeDetourWaypoints(this.pos[0], this.pos[2], sx, sz);
        this.targetPos = this.waypoints[0];
        this.finishAction = 'walk';
      }
    } else if (name !== 'pounce') {
      this.freeStroll = false;
      this.targetPos = null;
      this.waypoints = [];
      this.finishAction = 'sit';
      this.finishYaw = null;
      this.postArriveYaw = null;
      this._stuckTimer = 0.0;
      this._stuckRefPos = null;
      this.speed = 0.0;
      this.laser.active = false;
      this.userGoalLock = false;
      if (name !== 'eat') { this.eatingTreat = false; this.treatEatEndTimer = 0.0; }
    } else if (name === 'pounce') {
      this.freeStroll = false;
      this.waypoints = [];
      this.finishAction = 'sit';
      this.finishYaw = null;
      this.postArriveYaw = null;
      this.userGoalLock = false;
      this.eatingTreat = false;
      this.treatEatEndTimer = 0.0;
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

  _pushOutBox(box, x, z, pad) {
    const mnX = box.minX - pad, mxX = box.maxX + pad;
    const mnZ = box.minZ - pad, mxZ = box.maxZ + pad;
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

  _pushOutTable(x, z, pad) {
    return this._pushOutBox(this.tableBox, x, z, pad);
  }

  _segmentIntersectsBox(ax, az, bx, bz, box, pad) {
    const mnX = box.minX - pad, mxX = box.maxX + pad;
    const mnZ = box.minZ - pad, mxZ = box.maxZ + pad;
    const dx = bx - ax, dz = bz - az;
    let t0 = 0.0, t1 = 1.0;
    const clip = (p, q) => {
      if (Math.abs(p) < 1e-8) return q >= 0;
      const r = q / p;
      if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
      else { if (r < t0) return false; if (r < t1) t1 = r; }
      return true;
    };
    if (!clip(-dx, ax - mnX) || !clip(dx, mxX - ax) || !clip(-dz, az - mnZ) || !clip(dz, mxZ - az)) return false;
    // Only treat genuine interior crossings (ignore grazing an endpoint on the box rim)
    return (t1 - t0) > 1e-3 && t0 < 0.995 && t1 > 0.005;
  }

  _navObstacles() {
    return [
      { box: this.tableBox, pad: 0.19 },
      { box: this.bowlMatBox, pad: 0.10 },
      { box: this.scratcherBox, pad: 0.11 },
      { box: this.tvConsoleBox, pad: 0.20 },
    ];
  }

  _pointClearOfObstacles(x, z, skipIdx = -1) {
    if (x < -1.16 || x > 1.02 || z < -0.86 || z > 1.08) return false;
    const obs = this._navObstacles();
    for (let i = 0; i < obs.length; i++) {
      if (i === skipIdx) continue;
      const { box, pad } = obs[i];
      if (x > box.minX - pad + 0.002 && x < box.maxX + pad - 0.002 &&
          z > box.minZ - pad + 0.002 && z < box.maxZ + pad - 0.002) return false;
    }
    return true;
  }

  _computeDetourWaypoints(sx, sz, tx, tz) {
    const obs = this._navObstacles();
    const pickDetour = (ax, az, bx, bz, depth = 0) => {
      if (depth >= 3) return [];
      let hitIdx = -1;
      for (let i = 0; i < obs.length; i++) {
        if (this._segmentIntersectsBox(ax, az, bx, bz, obs[i].box, obs[i].pad)) {
          hitIdx = i;
          break;
        }
      }
      if (hitIdx < 0) return [];
      const { box, pad } = obs[hitIdx];
      const eps = 0.045;
      const cands = [
        [box.minX - pad - eps, box.minZ - pad - eps],
        [box.maxX + pad + eps, box.minZ - pad - eps],
        [box.minX - pad - eps, box.maxZ + pad + eps],
        [box.maxX + pad + eps, box.maxZ + pad + eps],
      ].filter(([cx, cz]) => this._pointClearOfObstacles(cx, cz));
      if (!cands.length) return [];

      // Try single-corner routes first (prefer zero further collisions, then shortest total length)
      let best = null;
      let bestScore = Infinity;
      for (const [cx, cz] of cands) {
        let hits = 0;
        for (const o of obs) {
          if (this._segmentIntersectsBox(ax, az, cx, cz, o.box, o.pad)) hits++;
          if (this._segmentIntersectsBox(cx, cz, bx, bz, o.box, o.pad)) hits++;
        }
        const len = Math.hypot(cx - ax, cz - az) + Math.hypot(bx - cx, bz - cz);
        const score = hits * 10 + len;
        if (score < bestScore) { bestScore = score; best = [[cx, cz], hits]; }
      }
      if (best && best[1] === 0) return [best[0]];

      // Try two-corner side wrap (e.g. catBed -> east of bowlMat -> south of bowlMat -> bowlEatStand!)
      let bestPair = null;
      let bestPairScore = Infinity;
      for (let i = 0; i < cands.length; i++) {
        for (let j = 0; j < cands.length; j++) {
          if (i === j) continue;
          const [c1x, c1z] = cands[i], [c2x, c2z] = cands[j];
          let hits = 0;
          for (const o of obs) {
            if (this._segmentIntersectsBox(ax, az, c1x, c1z, o.box, o.pad)) hits++;
            if (this._segmentIntersectsBox(c1x, c1z, c2x, c2z, o.box, o.pad)) hits++;
            if (this._segmentIntersectsBox(c2x, c2z, bx, bz, o.box, o.pad)) hits++;
          }
          const len = Math.hypot(c1x - ax, c1z - az) + Math.hypot(c2x - c1x, c2z - c1z) + Math.hypot(bx - c2x, bz - c2z);
          const score = hits * 10 + len;
          if (score < bestPairScore) { bestPairScore = score; bestPair = [[c1x, c1z], [c2x, c2z], hits]; }
        }
      }
      if (bestPair && bestPair[2] === 0) return [bestPair[0], bestPair[1]];
      if (best) {
        const mid = best[0];
        return [...pickDetour(ax, az, mid[0], mid[1], depth + 1), mid, ...pickDetour(mid[0], mid[1], bx, bz, depth + 1)];
      }
      return [];
    };
    const wps = pickDetour(sx, sz, tx, tz, 0);
    wps.push([tx, tz]);
    return wps;
  }

  _clampCatWalk(x, z) {
    const fx = Number.isFinite(x) ? x : (Number.isFinite(this.pos?.[0]) ? this.pos[0] : 0.05);
    const fz = Number.isFinite(z) ? z : (Number.isFinite(this.pos?.[2]) ? this.pos[2] : 0.14);
    let cx = Math.max(-1.16, Math.min(1.02, fx));
    let cz = Math.max(-0.86, Math.min(1.08, fz)); // Allow strolling forward onto front rug edge to watch TV!
    const txIn = cx, tzIn = cz;
    const [tx, tz] = this._pushOutBox(this.tableBox, cx, cz, 0.19);
    cx = tx; cz = tz;
    if (cx > 1.02 || cz < -0.86) {
      const leftX = this.tableBox.minX - 0.19;
      const frontZ = this.tableBox.maxZ + 0.19;
      const dLeft = Math.abs(txIn - leftX);
      const dFront = Math.abs(tzIn - frontZ);
      if (dLeft <= dFront) { cx = leftX; cz = tzIn; }
      else { cx = Math.min(1.02, txIn); cz = Math.min(1.08, frontZ); }
    }
    // Keep cat clear of ceramic bowls & cardboard scratcher base (stand right beside them cleanly!)
    [cx, cz] = this._pushOutBox(this.bowlMatBox, cx, cz, 0.10);
    const sxIn = cx, szIn = cz;
    [cx, cz] = this._pushOutBox(this.scratcherBox, cx, cz, 0.11);
    if (cx > 1.02) {
      // Mirror tableBox fallback so the right wall clamp (1.02) never pushes the cat back into scratcherBox!
      const mx = this.scratcherBox.minX - 0.11;
      const mnz = this.scratcherBox.minZ - 0.11;
      const mxz = this.scratcherBox.maxZ + 0.11;
      const dL = Math.abs(sxIn - mx), dB = Math.abs(szIn - mnz), dF = Math.abs(szIn - mxz);
      const m = Math.min(dL, dB, dF);
      if (m === dL) { cx = mx; cz = szIn; }
      else if (m === dB) { cx = Math.min(1.02, sxIn); cz = Math.max(-0.86, mnz); }
      else { cx = Math.min(1.02, sxIn); cz = Math.min(1.08, mxz); }
    }
    [cx, cz] = this._pushOutBox(this.tvConsoleBox, cx, cz, 0.20);
    return [Math.max(-1.16, Math.min(1.02, cx)), Math.max(-0.86, Math.min(1.08, cz))];
  }

  _pushYarnOutBox(box, x, z, pad) {
    const [px, pz, nx, nz] = this._pushOutBox(box, x, z, pad);
    if (nx === 0 && nz === 0) return [px, pz, 0, 0];
    // If the shortest push-out face lands outside yarn wall bounds, pick the nearest IN-BOUNDS face!
    if (px < -1.25 || px > 1.05 || pz < -0.92 || pz > 0.96) {
      const cands = [
        [box.minX - pad, z, -1, 0],
        [box.maxX + pad, z, 1, 0],
        [x, box.minZ - pad, 0, -1],
        [x, box.maxZ + pad, 0, 1],
      ].filter(([cx, cz]) => cx >= -1.25 && cx <= 1.05 && cz >= -0.92 && cz <= 0.96);
      if (cands.length) {
        cands.sort((a, b) => Math.hypot(a[0] - x, a[1] - z) - Math.hypot(b[0] - x, b[1] - z));
        return cands[0];
      }
    }
    return [Math.max(-1.25, Math.min(1.05, px)), Math.max(-0.92, Math.min(0.96, pz)), nx, nz];
  }

  // Turn head FIRST toward destination before steering body forward!
  walkTo(x, z, finishAction = 'sit', finishYaw = null) {
    this.freeStroll = false;
    const [cx, cz] = this._clampCatWalk(x, z);
    const wps = this._computeDetourWaypoints(this.pos[0], this.pos[2], cx, cz);
    this.waypoints = wps;
    this.targetPos = wps[0];
    this.finishAction = finishAction;
    this.finishYaw = Number.isFinite(finishYaw) ? finishYaw : null;
    this.postArriveYaw = null;
    this._pendingFinishYaw = null;
    this._pendingWasTreat = false;
    this.laser.active = false;
    this.userGoalLock = true;
    this.eatingTreat = false;
    this.treatEatEndTimer = 0.0;
    this._stuckTimer = 0.0;
    this._stuckRefPos = [this.pos[0], this.pos[2]];
    this.gazeMode = 'custom';
    this.gazeCustomPos = [cx, this.rugTopY + 0.14, cz];
    this.gazeTimer = 2.8;
    if (this.action !== 'walk') {
      this.setAction('walk');
    } else if (this.gaitIK && this.gaitIK.phaseName === 'stopping') {
      this.gaitIK.onActionCommand(this, 'walk', false);
    }
  }

  napInBed() {
    this.walkTo(this.catBed[0], this.catBed[2], 'sleep', 0.55);
  }

  feedCat(audio = null) {
    this.kibbleLevel = 1.0;
    if (audio) audio.kibblePour();
    this.walkTo(this.bowlEatStand[0], this.bowlEatStand[1], 'eat', Math.PI);
  }

  giveWater(audio = null) {
    this.waterLevel = 1.0;
    if (audio) audio.lapWater();
    this.walkTo(this.bowlDrinkStand[0], this.bowlDrinkStand[1], 'drink', Math.PI);
  }

  goScratch() {
    const yaw = Math.atan2(this.scratcher[0] - this.scratchStand[0], this.scratcher[2] - this.scratchStand[1]);
    this.walkTo(this.scratchStand[0], this.scratchStand[1], 'scratch', yaw);
  }

  watchTV(channel = null) {
    if (channel !== null) this.tvChannel = ((channel % 4) + 4) % 4;
    else if (this.tvChannel === 0) this.tvChannel = 1;
    this.walkTo(this.tvWatchStand[0], this.tvWatchStand[1], 'watch_tv', 0.0);
  }

  tossTreat(x, z) {
    const [tx, tz] = this._clampCatWalk(x, z);
    this.treat.pos = [tx, this.rugTopY + 0.22, tz];
    this.treat.vel = [(Math.random() - 0.5) * 0.25, 0.9, (Math.random() - 0.5) * 0.25];
    this.treat.yaw = Math.random() * Math.PI * 2;
    this.treat.active = true;
    this.walkTo(tx, tz, 'eat', null);
    this.eatingTreat = true;
    this.treatEatEndTimer = 0.0;
  }

  getTreatWorldMatrix() {
    const c = Math.cos(this.treat.yaw), s = Math.sin(this.treat.yaw);
    return new Float32Array([
       c, 0, -s, 0,
       0, 1,  0, 0,
       s, 0,  c, 0,
      this.treat.pos[0], this.treat.pos[1], this.treat.pos[2], 1,
    ]);
  }

  tossYarn(vx, vz) {
    const fvx = Number.isFinite(vx) ? vx : 0;
    const fvz = Number.isFinite(vz) ? vz : 0;
    this.yarn.vel[0] = Math.max(-2.6, Math.min(2.6, fvx));
    this.yarn.vel[2] = Math.max(-2.6, Math.min(2.6, fvz));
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
    } else if (this.action === 'belly' || this.action === 'eat' || this.action === 'drink') {
      this.blinkProgress += (0.36 - this.blinkProgress) * Math.min(1, cdt * 3.5);
    } else if (this.action === 'pounce' || this.action === 'watch_tv') {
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
    const [ytx, ytz, ynx, ynz] = this._pushYarnOutBox(this.tableBox, y.pos[0], y.pos[2], y.radius + 0.03);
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
    // Keep yarn clear of food bowls & corrugated scratcher (with right-wall in-bounds face fallback!)
    for (const bx of [this.bowlMatBox, this.scratcherBox]) {
      const [bxp, bzp, bnx, bnz] = this._pushYarnOutBox(bx, y.pos[0], y.pos[2], y.radius + 0.02);
      if (bnx !== 0 || bnz !== 0) {
        y.pos[0] = bxp; y.pos[2] = bzp;
        if (bnx !== 0 && y.vel[0] * bnx < 0) y.vel[0] = -y.vel[0] * 0.55;
        if (bnz !== 0 && y.vel[2] * bnz < 0) y.vel[2] = -y.vel[2] * 0.55;
      }
    }

    // Mini salmon fish treat physics + eating consumption!
    if (this.treat.active) {
      const tr = this.treat;
      const tFloor = this.getFloorY(tr.pos[0], tr.pos[2]) + 0.010;
      if (tr.pos[1] > tFloor + 1e-4 || tr.vel[1] > 0.01) {
        tr.vel[1] -= 9.8 * cdt;
        tr.pos[1] += tr.vel[1] * cdt;
        tr.pos[0] += tr.vel[0] * cdt;
        tr.pos[2] += tr.vel[2] * cdt;
        if (tr.pos[1] <= tFloor) {
          tr.pos[1] = tFloor;
          if (tr.vel[1] < -0.5) tr.vel[1] = -tr.vel[1] * 0.25;
          else { tr.vel[1] = 0; tr.vel[0] *= 0.2; tr.vel[2] *= 0.2; }
        }
      }
      const dTreat = Math.hypot(this.pos[0] - tr.pos[0], this.pos[2] - tr.pos[2]);
      if (this.action === 'eat' && dTreat < 0.28 && this.actionTimer > 1.8) {
        tr.active = false;
        this.treatEatEndTimer = 1.2;
        this.greetingHearts = 1.0;
        this.intimacy = Math.min(100, this.intimacy + 4.0);
        if (audio) audio.trill();
      }
    } else if (this.eatingTreat && this.action === 'eat' && this.treatEatEndTimer > 0) {
      this.treatEatEndTimer -= cdt;
      if (this.treatEatEndTimer <= 0) {
        this.eatingTreat = false;
        this.setAction('sit');
      }
    }

    // Periodic cozy prop ASMR sounds & water ripples while eating/drinking/scratching/watching TV!
    this.drinkRipple = Math.max(0, this.drinkRipple - cdt * 1.4);
    this.propSfxTimer += cdt;
    if (this.action === 'eat' && (!this.eatingTreat || this.treat.active) && this.propSfxTimer > 0.52) {
      this.propSfxTimer = 0;
      if (audio) audio.crunch();
    } else if (this.action === 'drink') {
      this.drinkRipple = 1.0;
      if (this.propSfxTimer > 0.45) { this.propSfxTimer = 0; if (audio) audio.lapWater(); }
    } else if (this.action === 'scratch' && this.propSfxTimer > 0.42) {
      this.propSfxTimer = 0;
      if (audio) audio.cardboardScratch();
    } else if (this.action === 'watch_tv' && this.tvChannel > 0 && this.propSfxTimer > 2.2) {
      this.propSfxTimer = 0;
      if (audio) audio.tvCrackle(this.tvChannel);
    }

    // Chase laser dot or moving yarn ball automatically (unless an explicit user command holds lock!)
    const yarnSpeed = Math.hypot(y.vel[0], y.vel[2]);
    if (!this.userGoalLock && this.tool === 'laser' && this.laser.active) {
      this.targetPos = this._clampCatWalk(this.laser.pos[0], this.laser.pos[2]);
      if (this.action !== 'pounce') this.setAction('pounce');
    } else if (!this.userGoalLock && this.tool === 'yarn' && yarnSpeed > 0.14) {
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

    // Smooth ground locomotion (supports multi-waypoint detour routing + stopping foot-settling + sit->stand rise!)
    let wantSpeed = 0.0;
    const risingFromSit = this.gaitIK && this.gaitIK.isRisingBeforeWalk();
    const inStoppingSettle = this.gaitIK && this.gaitIK.phaseName === 'stopping';

    if (!inStoppingSettle && this.targetPos && (this.action === 'walk' || this.action === 'pounce')) {
      const dx = this.targetPos[0] - this.pos[0];
      const dz = this.targetPos[1] - this.pos[2];
      const d = Math.hypot(dx, dz);
      const isFinalWp = this.waypoints.length <= 1;
      const stopDist = this.action === 'pounce' ? 0.15 : (isFinalWp ? 0.052 : 0.09);
      if (d > stopDist) {
        const tgtYaw = Math.atan2(dx, dz);
        const dyaw = angleWrap(tgtYaw - this.yaw);
        // Wait until hind legs finish lifting pelvis out of Sit before translating forward across the rug!
        if (!risingFromSit) {
          this.yaw += dyaw * Math.min(1.0, cdt * (this.action === 'pounce' ? 8.2 : 4.2));
          // Calm ~0.24 m/s domestic slow walk on normal strolls; smoothly scales up to 0.38 m/s on long >1.1m cross-room calls
          let remDist = d;
          for (let wi = 0; wi + 1 < this.waypoints.length; wi++) {
            remDist += Math.hypot(this.waypoints[wi + 1][0] - this.waypoints[wi][0], this.waypoints[wi + 1][1] - this.waypoints[wi][1]);
          }
          const maxWalkV = remDist > 1.05 ? Math.min(0.38, 0.24 + (remDist - 1.05) * 0.16) : 0.24;
          const approachV = isFinalWp ? Math.min(maxWalkV, Math.max(0.09, d * 1.15)) : maxWalkV;
          wantSpeed = this.action === 'pounce' ? Math.min(0.88, d * 1.85) : approachV;
          wantSpeed *= Math.max(0.26, Math.cos(dyaw * 0.7));
        } else {
          this.yaw += dyaw * Math.min(1.0, cdt * 2.4);
          wantSpeed = 0.0;
        }
      } else {
        if (this.action === 'walk' && this.waypoints.length > 1) {
          this.waypoints.shift();
          this.targetPos = this.waypoints[0];
          this._stuckTimer = 0.0;
          this._stuckRefPos = [this.pos[0], this.pos[2]];
        } else if (this.action === 'walk' && this.freeStroll) {
          // Continuous '散步' mode: pick next smooth rug waypoint without stopping unless user commands stop/sit!
          const [sx, sz] = this._pickForwardStrollTarget();
          this.waypoints = this._computeDetourWaypoints(this.pos[0], this.pos[2], sx, sz);
          this.targetPos = this.waypoints[0];
          this._stuckTimer = 0.0;
          this._stuckRefPos = [this.pos[0], this.pos[2]];
        } else if (this.action === 'walk') {
          wantSpeed = 0.0;
          const nextAct = this.finishAction || 'sit';
          let nextYaw = this.finishYaw;
          if (nextAct === 'eat' && !this.eatingTreat && Math.hypot(this.pos[0] - this.foodBowl[0], this.pos[2] - this.foodBowl[2]) < 0.45) {
            nextYaw = Math.atan2(this.foodBowl[0] - this.pos[0], this.foodBowl[2] - this.pos[2]);
          } else if (nextAct === 'drink') {
            nextYaw = Math.atan2(this.waterBowl[0] - this.pos[0], this.waterBowl[2] - this.pos[2]);
          }
          const wasTreat = this.eatingTreat;
          this.targetPos = null;
          this.waypoints = [];
          this._pendingFinishYaw = Number.isFinite(nextYaw) ? nextYaw : null;
          this._pendingWasTreat = !!(wasTreat && nextAct === 'eat');
          // Enter stopping foot-plant settling ('停步落足衔接') for stand/sit arrivals;
          // for prop interactions (eat/drink/scratch/sleep/watch_tv) settle quickly if mid-air, else transition directly
          if (this.gaitIK && this.gaitIK.enabled && (nextAct === 'idle' || nextAct === 'sit')) {
            this.postArriveYaw = this._pendingFinishYaw;
            this.userGoalLock = false;
            this.gaitIK.requestStop(this, nextAct);
          } else {
            this.setAction(nextAct);
            if (this._pendingWasTreat) this.eatingTreat = true;
            this.postArriveYaw = this._pendingFinishYaw;
            this.userGoalLock = (nextAct !== 'sit' && nextAct !== 'idle');
          }
        } else {
          wantSpeed = 0.0;
        }
      }
    } else if (this.postArriveYaw !== null) {
      if (!Number.isFinite(this.postArriveYaw)) {
        this.postArriveYaw = null;
      } else {
        const dy = angleWrap(this.postArriveYaw - this.yaw);
        if (Math.abs(dy) < 0.025) {
          this.yaw = this.postArriveYaw;
          this.postArriveYaw = null;
        } else {
          this.yaw += dy * Math.min(1.0, cdt * 5.2);
        }
      }
    }
    if (!Number.isFinite(this.yaw)) this.yaw = 0;

    const accelGain = inStoppingSettle ? 10.5 : 7.5;
    this.speed += (wantSpeed - this.speed) * Math.min(1.0, cdt * accelGain);
    if (inStoppingSettle && this.speed < 0.006) this.speed = 0.0;

    if (this.speed > 0.006) {
      const nx = this.pos[0] + Math.sin(this.yaw) * this.speed * cdt;
      const nz = this.pos[2] + Math.cos(this.yaw) * this.speed * cdt;
      const [cx, cz] = this._clampCatWalk(nx, nz);
      this.pos[0] = cx;
      this.pos[2] = cz;
      // Fallback detour refresh if physically pinned against an obstacle rim for >0.65s
      if (this.action === 'walk' && this.waypoints.length > 0 && !inStoppingSettle) {
        if (!this._stuckRefPos) this._stuckRefPos = [this.pos[0], this.pos[2]];
        this._stuckTimer += cdt;
        if (this._stuckTimer > 0.65) {
          const moved = Math.hypot(this.pos[0] - this._stuckRefPos[0], this.pos[2] - this._stuckRefPos[1]);
          if (moved < 0.025) {
            const goal = this.waypoints[this.waypoints.length - 1];
            const re = this._computeDetourWaypoints(this.pos[0], this.pos[2], goal[0], goal[1]);
            this.waypoints = re;
            this.targetPos = re[0];
          }
          this._stuckTimer = 0.0;
          this._stuckRefPos = [this.pos[0], this.pos[2]];
        }
      }
      // Only fire legacy clip-phase step audio during pounce (QuadrupedGaitIK fires exact 4-beat touchdown steps in walk!)
      if (!this.gaitIK || this.gaitIK.ikWeight < 0.5) {
        const phaseIdx = Math.floor(this.clipTime * 4.0);
        if (phaseIdx !== this.lastStepPhase) {
          this.lastStepPhase = phaseIdx;
          if (audio) audio.pawStep(this.getFloorY(this.pos[0], this.pos[2]) > 0.005);
        }
      }
    }
    // Always keep cat clear of coffee table even after instant pose/walk swaps!
    const [scx, scz] = this._clampCatWalk(this.pos[0], this.pos[2]);
    this.pos[0] = scx; this.pos[2] = scz;
    // Track exact rug / cat-bed surface height smoothly!
    const targetFloorY = this.getFloorY(this.pos[0], this.pos[2]);
    this.pos[1] += (targetFloorY - this.pos[1]) * Math.min(1.0, cdt * 9.0);

    // Advance world-space foot-anchored 4-beat gait, stopping settle, and sit/stand pelvis biomechanics
    if (this.gaitIK) {
      this.gaitIK.updateState(this, cdt, audio);
    }

    // Gentle autonomous cozy living-room loop when untouched (sleep/watch_tv hold longer!)
    if (this.petting < 0.05 && this.tool !== 'laser') {
      this.autoIdleSec += cdt;
      const idleLimit = this.action === 'sleep' ? 36.0 : (this.action === 'watch_tv' ? 45.0 : (this.action === 'eat' ? 7.5 : (this.action === 'drink' ? 5.8 : (this.action === 'scratch' ? 5.2 : 12.0))));
      if (this.autoMode && this.autoIdleSec > idleLimit) {
        this.autoIdleSec = 0.0;
        if (this.action === 'eat' || this.action === 'drink' || this.action === 'scratch') {
          this.setAction('sit');
        } else {
          const r = Math.random();
          if (r < 0.20) this.walkTo((Math.random() - 0.5) * 0.9, -0.25 + Math.random() * 0.65, 'sit');
          else if (r < 0.34) this.napInBed();
          else if (r < 0.46) this.setAction('stretch');
          else if (r < 0.58) this.setAction('groom');
          else if (r < 0.70) this.setAction('belly');
          else if (r < 0.80) this.setAction('knead');
          else if (r < 0.90 && this.tvChannel > 0) this.watchTV();
          else this.setAction('idle');
        }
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
    const catHeadOrigin = [this.pos[0], this.pos[1] + 0.38, this.pos[2]];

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
      } else if (this.action === 'eat' || this.action === 'drink' || this.action === 'scratch') {
        yawLim = 0.10; pitchLim = 0.08; rollLim = 0.05;
        tgtYaw = 0.0; tgtPitch = 0.0; tgtRoll = 0.0;
      } else if (this.action === 'watch_tv') {
        yawLim = 0.45; pitchLim = 0.24; rollLim = 0.15;
        tgtYaw = 0.24 * Math.sin(this.time * 1.1);
        tgtPitch = -0.10 + 0.08 * Math.sin(this.time * 1.7);
        tgtRoll = tgtYaw * 0.22;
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

    // 3. Crossfade smoothly from previous pose (with strict finite guard!)
    for (let i = 0; i < this.bones.length; i++) {
      const b = this.bones[i];
      if (blendAlpha < 0.999) {
        for (let k = 0; k < 3; k++) {
          const nt = this.prevPoseT[i][k] + (tgtT[i][k] - this.prevPoseT[i][k]) * blendAlpha;
          const ns = this.prevPoseS[i][k] + (tgtS[i][k] - this.prevPoseS[i][k]) * blendAlpha;
          this.curT[i][k] = Number.isFinite(nt) ? nt : b.translation[k];
          this.curS[i][k] = Number.isFinite(ns) && Math.abs(ns) > 1e-4 ? ns : b.scale[k];
        }
        const nq = qSlerp(this.prevPoseQ[i], tgtQ[i], blendAlpha);
        this.curQ[i] = nq.every(Number.isFinite) ? nq : [...b.rotation];
      } else {
        this.curT[i] = tgtT[i].every(Number.isFinite) ? tgtT[i] : [...b.translation];
        this.curQ[i] = tgtQ[i].every(Number.isFinite) ? tgtQ[i] : [...b.rotation];
        this.curS[i] = tgtS[i].every(Number.isFinite) ? tgtS[i] : [...b.scale];
      }
    }

    // 3b. World-space foot-anchored 4-beat gait, stopping settle, and pelvis-back-down sit/stand IK
    if (this.gaitIK && this.gaitIK.ikWeight > 0.001) {
      this.gaitIK.applyToRig(this, this.curT, this.curQ);
    }

    // 4. Universal axis-agnostic biological head-turning & ear swivel using exact parent-world conjugation!
    // Works identically on BOTH the 32-bone shorthair rig and the 55-bone artist-rigged Maine Coon!
    const refreshWorldQ = () => {
      for (let i = 0; i < this.bones.length; i++) {
        const p = this.bones[i].parent;
        const wq = p >= 0 ? qNorm(qMul(this.curWorldQ[p], this.curQ[i])) : qNorm(this.curQ[i]);
        this.curWorldQ[i] = wq.every(Number.isFinite) ? wq : [...this.restWorldQ[i]];
      }
    };
    const applyCatSpaceDelta = (aliasName, yawRad, pitchRad, rollRad, useBoneUp = false) => {
      const bname = (this.boneAlias && this.boneAlias[aliasName]) || aliasName;
      const idx = this.boneIdx[bname];
      if (idx === undefined) return;
      if (!Number.isFinite(yawRad) || !Number.isFinite(pitchRad) || !Number.isFinite(rollRad)) return;
      refreshWorldQ();
      const p = this.bones[idx].parent;
      const qp = p >= 0 ? this.curWorldQ[p] : [0, 0, 0, 1];
      let dqWorld;
      if (useBoneUp) {
        const hName = (this.boneAlias && this.boneAlias.Head) || 'Head';
        const hIdx = this.boneIdx[hName] !== undefined ? this.boneIdx[hName] : idx;
        // Delta rotation from rest world frame -> current world frame maps universal cat-local axes (+X=left, +Y=UP, +Z=nose)!
        const qDelta = qMul(this.curWorldQ[hIdx], this.restWorldQInv[hIdx]);
        const axUp = qToVec(qDelta, [0, 1, 0]);
        const axLeft = qToVec(qDelta, [1, 0, 0]);
        const axFwd = qToVec(qDelta, [0, 0, 1]);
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
      const nextQ = qNorm(qMul(dqLocal, this.curQ[idx]));
      if (nextQ.every(Number.isFinite)) this.curQ[idx] = nextQ;
    };

    const curledPose = (this.action === 'belly' || this.action === 'sleep');
    const ikAnchoringPaws = !!(this.gaitIK && this.gaitIK.ikWeight > 0.5);
    // When QuadrupedGaitIK is anchoring front paws to world space, Chest stays locked to solved support column
    // and live gaze rotation distributes smoothly across Neck1 -> Neck2 -> Head -> Ears (zero paw perturbation!)
    const allowChestTurn = !curledPose && !ikAnchoringPaws && (
      this.action === 'pounce' || this.action === 'knead' || this.action === 'watch_tv'
    );
    const neckBoost = ikAnchoringPaws ? 1.11 : 1.0;
    if (this.boneAlias.Neck1 && this.boneAlias.Neck2) {
      if (allowChestTurn) {
        applyCatSpaceDelta('Chest', this.headYaw * 0.10, this.headPitch * 0.08, 0, false);
      }
      applyCatSpaceDelta('Neck1', this.headYaw * 0.24 * neckBoost, this.headPitch * 0.22 * neckBoost, this.headRoll * 0.16, curledPose);
      applyCatSpaceDelta('Neck2', this.headYaw * 0.28 * neckBoost, this.headPitch * 0.26 * neckBoost, this.headRoll * 0.24, curledPose);
      applyCatSpaceDelta('Head', this.headYaw * 0.38 * neckBoost, this.headPitch * 0.44 * neckBoost, this.headRoll * 0.60, curledPose);
    } else {
      if (allowChestTurn) {
        applyCatSpaceDelta('Chest', this.headYaw * 0.12, this.headPitch * 0.08, 0, false);
      }
      applyCatSpaceDelta('Neck', this.headYaw * 0.34, this.headPitch * 0.32, this.headRoll * 0.24, curledPose);
      applyCatSpaceDelta('Head', this.headYaw * 0.54, this.headPitch * 0.60, this.headRoll * 0.76, curledPose);
    }

    // Ears swivel subtly toward the active gaze side + spontaneous ear twitches!
    const earLeadL = Math.max(0, this.headYaw) * 0.28 + this.earTwitchL * 0.26;
    const earLeadR = Math.max(0, -this.headYaw) * 0.28 + this.earTwitchR * 0.26;
    applyCatSpaceDelta('Ear_L', earLeadL, -this.earTwitchL * 0.18, this.earTwitchL * 0.12, curledPose);
    applyCatSpaceDelta('Ear_R', -earLeadR, -this.earTwitchR * 0.18, -this.earTwitchR * 0.12, curledPose);

    // 5. Compute hierarchical skin matrices & volume-preserving Dual Quaternions (DQS)
    // Hard anti-NaN firewall: NO non-finite float or zero-length quaternion can EVER reach the GPU!
    for (let i = 0; i < this.bones.length; i++) {
      const b = this.bones[i];
      const localM = m4FromTRS(this.curT[i], this.curQ[i], this.curS[i]);
      if (b.parent >= 0) m4Mul(this.worldMats[b.parent], localM, this.worldMats[i]);
      else this.worldMats[i].set(localM);
      let wmOk = true;
      for (let k = 0; k < 16; k++) { if (!Number.isFinite(this.worldMats[i][k])) { wmOk = false; break; } }
      if (!wmOk) {
        this.worldMats[i].set([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
      }
      const sm = this.skinData.subarray(i * 16, i * 16 + 16);
      m4Mul(this.worldMats[i], this.ibm.subarray(i * 16, i * 16 + 16), sm);
      m4ToDualQuat(sm, this.skinDQ, i * 8);
      let dqOk = true;
      for (let k = 0; k < 8; k++) { if (!Number.isFinite(this.skinDQ[i * 8 + k])) { dqOk = false; break; } }
      if (!dqOk) {
        this.skinDQ[i*8+0] = 0; this.skinDQ[i*8+1] = 0; this.skinDQ[i*8+2] = 0; this.skinDQ[i*8+3] = 1;
        this.skinDQ[i*8+4] = 0; this.skinDQ[i*8+5] = 0; this.skinDQ[i*8+6] = 0; this.skinDQ[i*8+7] = 0;
      }
    }
  }
}
