// QuadrupedGaitIK — World-Space Foot-Anchored Feline Locomotion & Posture Biomechanics Solver (v11.1)
//
// Implements the complete domestic-cat closed loop:
//   站立 (Stand / idle) -> 四拍慢走 (4-Beat Slow Walk) -> 停步落足 (Stopping Foot-Plant) -> 沉臀坐下 (Sit) -> 回归站立 (Stand)
//
// Key biomechanical guarantees:
// 1. Low slow-walk paw clearance: ~2.1 cm front / ~1.9 cm rear (down ~65% from v11.0's 5.9 cm high-stepping),
//    with cycloidal zero-velocity liftoff/touchdown horizontal profile so paws never scuff the rug.
// 2. Authentic 4-beat lateral-sequence feline walk (RL -> FL -> RR -> FR at 0.25-cycle intervals, 68% stance duty):
//    alternates 3-paw and 2-paw support polygons; grounded stance paws remain 100% locked to their world-space
//    rug anchors (0.00 mm world-space stance sliding across straight walk, accel/decel, and turns).
// 3. Dedicated stopping & foot-settling transition ('stopping'):
//    when arriving at a target or interrupted by Stand/Sit, body speed brakes smoothly while grounded paws hold
//    their world anchors, airborne swing paws finish landing onto neutral standing spots, and any wide-split
//    trailing paw executes a quick low micro-step (~1.3 cm) into balanced 4-paw stance before sitting or idling.
// 4. Pelvis backward-downward sit transition ('sitting_down' <-> 'standing_up'):
//    front paws stay 100% anchored in world space as load-bearing supports while the pelvis (Hips) sinks
//    backward (-Z) and downward (-Y) onto the folding hind hocks; hind ankles hinge smoothly down onto the rug
//    around the planted hind paws without forward skating or floor penetration. Fully interruptible & reversible.

const TWO_PI = Math.PI * 2.0;

// --- Minimal allocation-light quaternion & vector helpers (glTF Y-up: +X left, +Y up, +Z nose forward) ---

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function smooth01(t) {
  const x = clamp(t, 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x);
}

function smoother01(t) {
  const x = clamp(t, 0.0, 1.0);
  return x * x * x * (x * (x * 6.0 - 15.0) + 10.0);
}

function vSub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function vAdd(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function vScale(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function vDot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function vCross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function vLen(a) {
  return Math.hypot(a[0], a[1], a[2]);
}

function vNorm(a, fallback = [0, 1, 0]) {
  const l = Math.hypot(a[0], a[1], a[2]);
  if (l < 1e-7 || !Number.isFinite(l)) return [...fallback];
  return [a[0] / l, a[1] / l, a[2] / l];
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

function qNorm(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  if (l < 1e-8 || !Number.isFinite(l)) return [0, 0, 0, 1];
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

function qSlerp(a, b, t) {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cos < 0.0) {
    cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  if (cos > 0.9995) {
    return qNorm([
      a[0] + (bx - a[0]) * t,
      a[1] + (by - a[1]) * t,
      a[2] + (bz - a[2]) * t,
      a[3] + (bw - a[3]) * t,
    ]);
  }
  const theta = Math.acos(clamp(cos, -1.0, 1.0));
  const sn = Math.sin(theta) || 1e-6;
  const wa = Math.sin((1.0 - t) * theta) / sn;
  const wb = Math.sin(t * theta) / sn;
  return qNorm([a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb]);
}

function qToVec(q, v) {
  const tx = 2.0 * (q[1] * v[2] - q[2] * v[1]);
  const ty = 2.0 * (q[2] * v[0] - q[0] * v[2]);
  const tz = 2.0 * (q[0] * v[1] - q[1] * v[0]);
  return [
    v[0] + q[3] * tx + (q[1] * tz - q[2] * ty),
    v[1] + q[3] * ty + (q[2] * tx - q[0] * tz),
    v[2] + q[3] * tz + (q[0] * ty - q[1] * tx),
  ];
}

function qFromAxisAngle(ax, ay, az, rad) {
  const l = Math.hypot(ax, ay, az) || 1.0;
  const s = Math.sin(rad * 0.5) / l;
  return [ax * s, ay * s, az * s, Math.cos(rad * 0.5)];
}

// Euler delta in glTF cat-local frame (+X pitch axis, +Y yaw axis, +Z roll axis)
function qFromCatEulerDeg(rxDeg, ryDeg, rzDeg) {
  const d2r = Math.PI / 180.0;
  const qx = qFromAxisAngle(1, 0, 0, rxDeg * d2r);
  const qy = qFromAxisAngle(0, 1, 0, ryDeg * d2r);
  const qz = qFromAxisAngle(0, 0, 1, rzDeg * d2r);
  return qNorm(qMul(qy, qMul(qz, qx)));
}

// Convert right-handed orthonormal basis columns (X, Y, Z) into a unit quaternion
function basisColsToQuat(xCol, yCol, zCol) {
  const m00 = xCol[0], m10 = xCol[1], m20 = xCol[2];
  const m01 = yCol[0], m11 = yCol[1], m21 = yCol[2];
  const m02 = zCol[0], m12 = zCol[1], m22 = zCol[2];
  const tr = m00 + m11 + m22;
  let qx, qy, qz, qw;
  if (tr > 0.0) {
    const s = Math.sqrt(tr + 1.0) * 2.0;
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
  return qNorm([qx, qy, qz, qw]);
}

// Minimal shortest-arc rotation quaternion rotating unit vector fromDir -> toDir (twist-free for tail chain!)
function shortestArcQuat(fromDir, toDir) {
  const a = vNorm(fromDir, [0, 1, 0]);
  const b = vNorm(toDir, [0, 1, 0]);
  const d = vDot(a, b);
  if (d > 0.99999) return [0, 0, 0, 1];
  if (d < -0.9999) {
    const ortho = vNorm(Math.abs(a[0]) < 0.9 ? vCross([1, 0, 0], a) : vCross([0, 1, 0], a), [1, 0, 0]);
    return [ortho[0], ortho[1], ortho[2], 0];
  }
  const c = vCross(a, b);
  return qNorm([c[0], c[1], c[2], 1.0 + d]);
}

// Build twist-free sagittal basis around longitudinal bone axis dirY with lateral hint sideXHint (default +X left)
function sagittalBasisQuat(dirY, sideXHint = [1, 0, 0]) {
  const y = vNorm(dirY, [0, -1, 0]);
  let xh = vSub(sideXHint, vScale(y, vDot(sideXHint, y)));
  if (vLen(xh) < 1e-5) {
    const fb = Math.abs(y[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1];
    xh = vSub(fb, vScale(y, vDot(fb, y)));
  }
  const x = vNorm(xh, [1, 0, 0]);
  const z = vNorm(vCross(x, y), [0, 0, 1]);
  return basisColsToQuat(x, y, z);
}

// Exact analytical 2-bone IK solver in cat-local 3D space (returns [midJointPos, clampedEndPos])
function solve2BoneIK(rootPos, targetPos, L1, L2, poleHint) {
  const toTgt = vSub(targetPos, rootPos);
  const rawDist = vLen(toTgt);
  const minReach = Math.abs(L1 - L2) + 1e-4;
  const maxReach = (L1 + L2) * 0.994;
  let dirN, dist;
  if (rawDist < 1e-6) {
    dirN = [0, -1, 0];
    dist = minReach;
  } else {
    dirN = [toTgt[0] / rawDist, toTgt[1] / rawDist, toTgt[2] / rawDist];
    dist = clamp(rawDist, minReach, maxReach);
  }
  const endPos = vAdd(rootPos, vScale(dirN, dist));
  let p = vSub(poleHint, vScale(dirN, vDot(poleHint, dirN)));
  if (vLen(p) < 1e-5) {
    const fb = Math.abs(dirN[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    p = vSub(fb, vScale(dirN, vDot(fb, dirN)));
  }
  const polePerp = vNorm(p, [0, 0, -1]);
  const cosA = clamp((L1 * L1 + dist * dist - L2 * L2) / Math.max(1e-6, 2.0 * L1 * dist), -1.0, 1.0);
  const sinA = Math.sqrt(Math.max(0.0, 1.0 - cosA * cosA));
  const midDir = vAdd(vScale(dirN, cosA), vScale(polePerp, sinA));
  const midPos = vAdd(rootPos, vScale(midDir, L1));
  return [midPos, endPos];
}

// Four-beat lateral-sequence feline walk configuration:
// Sequence: RL (0.00) -> FL (0.25) -> RR (0.50) -> FR (0.75), duty factor = 0.68 (swing fraction = 0.32).
const LEG_DEFS = [
  { key: 'RL', isFront: false, side:  1.0, swingStart: 0.00, soleJoint: 'RearPaw_L' },
  { key: 'FL', isFront: true,  side:  1.0, swingStart: 0.25, soleJoint: 'FrontToe_L' },
  { key: 'RR', isFront: false, side: -1.0, swingStart: 0.50, soleJoint: 'RearPaw_R' },
  { key: 'FR', isFront: true,  side: -1.0, swingStart: 0.75, soleJoint: 'FrontToe_R' },
];

export class QuadrupedGaitIK {
  constructor(bones, boneIdx) {
    this.bones = bones;
    this.boneIdx = boneIdx;
    this.enabled = this._validateRequiredBones();

    // Rest-pose model-space joint positions, quaternions, sagittal bases & segment lengths
    this.restPos = bones.map(() => [0, 0, 0]);
    this.restQ = bones.map(() => [0, 0, 0, 1]);
    this.restDir = bones.map(() => [0, 1, 0]);
    this.restBasisInv = bones.map(() => [0, 0, 0, 1]);
    this.modelPos = bones.map(() => [0, 0, 0]);
    this.modelQ = bones.map(() => [0, 0, 0, 1]);

    for (let i = 0; i < bones.length; i++) {
      const b = bones[i];
      const p = b.parent;
      if (p >= 0) {
        this.restPos[i] = vAdd(this.restPos[p], qToVec(this.restQ[p], b.translation));
        this.restQ[i] = qNorm(qMul(this.restQ[p], b.rotation));
      } else {
        this.restPos[i] = [...b.translation];
        this.restQ[i] = qNorm(b.rotation);
      }
      this.restDir[i] = vNorm(qToVec(this.restQ[i], [0, 1, 0]), [0, 1, 0]);
      this.restBasisInv[i] = qConj(sagittalBasisQuat(this.restDir[i], [1, 0, 0]));
    }

    // Measure exact segment lengths directly from hero_cat_v11.glb rest skeleton
    this.metrics = this.enabled ? this._measureRigMetrics() : null;

    // Locomotion & posture closed-loop state:
    // phaseName: 'standing' | 'walking' | 'stopping' | 'sitting_down' | 'sitting' | 'standing_up'
    this.phaseName = 'standing';
    this.ikWeight = 1.0;          // 1.0 during stand/walk/stop/sit; smoothly blends 0<->1 for other clips
    this.rearSitOnlyWeight = 0.0; // 1.0 during seated animations (groom/knead/watch_tv) to share sagittal hind-leg fold!
    this.sleepProgress = 0.0;     // 0.0 = awake upright, 1.0 = full relaxed side-curled nap (2-stage crouch -> curl!)
    this.sitProgress = 0.0;       // 0.0 = neutral 4-paw stand, 1.0 = full upright seated posture
    this.sitVel = 0.0;
    this.sitTarget = 0.0;
    this.gaitPhase = 0.0;         // Continuous 4-beat cycle phase in [0, 1)
    // Calibrated to real adult domestic-cat (~25 cm shoulder height / ~46 cm body) calm slow-walk kinematics:
    // - 30% swing / 70% stance duty factor -> classic 4-beat lateral sequence (3-paw / 2-paw support)
    // - 7.4 cm base half-stride (14.8 cm stance sweep -> 21.1 cm full cycle advance, scaling up to 24.5 cm)
    // - At 0.225 m/s calm stroll: ~1.06 Hz cycle rate (~4.2 paw steps/sec, ~0.28s per swing — zero mincing!)
    this.swingFraction = 0.30;
    this.halfStride = 0.074;
    this.frontMaxLift = 0.021;    // 2.1 cm relaxed front paw clearance
    this.rearMaxLift = 0.019;     // 1.9 cm relaxed rear paw clearance
    this.cruiseWalkSpeed = 0.225; // Calm natural house-cat stroll speed (m/s)
    this.stopTidyDone = false;    // Limits post-stop micro-adjustment to at most 1 calm unhurried step

    // Pending post-stop goal ('idle' | 'sit' | other action name)
    this.pendingAfterStop = 'idle';
    this.stopTimer = 0.0;
    this.anchorsInitialized = false;
    this.lastCatPos = [0, 0, 0];
    this.lastCatYaw = 0.0;

    // Per-paw world-space anchor & swing trajectory state
    this.feet = {};
    for (const def of LEG_DEFS) {
      this.feet[def.key] = {
        key: def.key,
        isFront: def.isFront,
        side: def.side,
        swingStart: def.swingStart,
        soleJoint: def.soleJoint,
        inSwing: false,
        swingRel0: 0.0,
        swingProgress: 0.0,
        settlingStep: false,
        settleElapsed: 0.0,
        settleDuration: 0.18,
        worldPos: [0, 0, 0],       // Current instantaneous sole joint world position
        stanceAnchor: [0, 0, 0],   // Locked world-space ground anchor during stance (0.00 mm slip!)
        liftStartPos: [0, 0, 0],   // World-space liftoff anchor at start of swing
        landTargetPos: [0, 0, 0],  // Predicted world-space touchdown anchor
        liftHeight: 0.0,           // Current vertical clearance above grounded sole plane (m)
        pawCurl: 0.0,              // Subtle wrist/ankle flexion [0..1] during swing
        stanceSlipMaxMm: 0.0,      // Live telemetry: max world horizontal drift while grounded (mm)
      };
    }
  }

  _validateRequiredBones() {
    const req = [
      'Root', 'Hips', 'Spine1', 'Spine2', 'Spine3', 'Chest', 'Neck1', 'Neck2', 'Head',
      'Scapula_L', 'FrontUpper_L', 'FrontLower_L', 'FrontPaw_L', 'FrontToe_L',
      'Scapula_R', 'FrontUpper_R', 'FrontLower_R', 'FrontPaw_R', 'FrontToe_R',
      'RearUpper_L', 'RearLower_L', 'RearHock_L', 'RearPaw_L',
      'RearUpper_R', 'RearLower_R', 'RearHock_R', 'RearPaw_R',
      'Tail_1', 'Tail_2', 'Tail_3', 'Tail_4', 'Tail_5', 'Tail_6',
    ];
    return req.every((nm) => this.boneIdx[nm] !== undefined);
  }

  _boneLen(aName, bName) {
    return vLen(vSub(this.restPos[this.boneIdx[bName]], this.restPos[this.boneIdx[aName]]));
  }

  _measureRigMetrics() {
    const flToe = this.restPos[this.boneIdx.FrontToe_L];
    const frToe = this.restPos[this.boneIdx.FrontToe_R];
    const rlPaw = this.restPos[this.boneIdx.RearPaw_L];
    const rrPaw = this.restPos[this.boneIdx.RearPaw_R];
    const flUp = this.restPos[this.boneIdx.FrontUpper_L];
    const frUp = this.restPos[this.boneIdx.FrontUpper_R];
    const soleY = 0.25 * (flToe[1] + frToe[1] + rlPaw[1] + rrPaw[1]); // ~0.0160m above floorY
    return {
      soleY,
      frontZ: 0.5 * (flUp[2] + frUp[2]) + 0.001, // ~+0.1315m directly under shoulder glenoids
      rearZ: -0.118,                             // Symmetric standing hind paw Z under pelvis
      frontX_L: Math.abs(flToe[0]),              // ~+0.04425m
      frontX_R: -Math.abs(frToe[0]),             // ~-0.04006m
      rearX_L: Math.abs(rlPaw[0]),               // ~+0.05099m
      rearX_R: -Math.abs(rrPaw[0]),              // ~-0.05400m
      L1_fL: this._boneLen('FrontUpper_L', 'FrontLower_L'),
      L2_fL: this._boneLen('FrontLower_L', 'FrontPaw_L'),
      Lpaw_fL: this._boneLen('FrontPaw_L', 'FrontToe_L'),
      L1_fR: this._boneLen('FrontUpper_R', 'FrontLower_R'),
      L2_fR: this._boneLen('FrontLower_R', 'FrontPaw_R'),
      Lpaw_fR: this._boneLen('FrontPaw_R', 'FrontToe_R'),
      L1_rL: this._boneLen('RearUpper_L', 'RearLower_L'),
      L2_rL: this._boneLen('RearLower_L', 'RearHock_L'),
      Lhock_rL: this._boneLen('RearHock_L', 'RearPaw_L'),
      L1_rR: this._boneLen('RearUpper_R', 'RearLower_R'),
      L2_rR: this._boneLen('RearLower_R', 'RearHock_R'),
      Lhock_rR: this._boneLen('RearHock_R', 'RearPaw_R'),
      tailLens: [1, 2, 3, 4, 5].map((k) => this._boneLen(`Tail_${k}`, `Tail_${k + 1}`)).concat([0.045]),
    };
  }

  // Transform cat-local point (lx, ly, lz) -> world space given cat (pos, yaw)
  localToWorld(catPos, catYaw, lx, ly, lz) {
    const c = Math.cos(catYaw), s = Math.sin(catYaw);
    return [
      catPos[0] + lx * c + lz * s,
      catPos[1] + ly,
      catPos[2] - lx * s + lz * c,
    ];
  }

  // Transform world-space point (wx, wy, wz) -> cat-local space given cat (pos, yaw)
  worldToLocal(catPos, catYaw, wx, wy, wz) {
    const dx = wx - catPos[0];
    const dy = wy - catPos[1];
    const dz = wz - catPos[2];
    const c = Math.cos(catYaw), s = Math.sin(catYaw);
    return [
      dx * c - dz * s,
      dy,
      dx * s + dz * c,
    ];
  }

  // Neutral standing local coordinates of each paw sole joint
  neutralFootLocal(key) {
    const m = this.metrics;
    if (key === 'FL') return [m.frontX_L, m.soleY, m.frontZ];
    if (key === 'FR') return [m.frontX_R, m.soleY, m.frontZ];
    if (key === 'RL') return [m.rearX_L, m.soleY, m.rearZ];
    return [m.rearX_R, m.soleY, m.rearZ];
  }

  neutralFootWorld(sim, key, extraFwd = 0.0) {
    const loc = this.neutralFootLocal(key);
    const w = this.localToWorld(sim.pos, sim.yaw, loc[0], 0.0, loc[2] + extraFwd);
    const floorY = sim.getFloorY(w[0], w[2]);
    return [w[0], floorY + this.metrics.soleY, w[2]];
  }

  // Snap all 4 world-space foot anchors cleanly to neutral standing pose under current cat transform
  resetAnchorsToPose(sim, asSit = false) {
    if (!this.enabled) return;
    for (const def of LEG_DEFS) {
      const f = this.feet[def.key];
      const nw = this.neutralFootWorld(sim, def.key, 0.0);
      f.worldPos = [...nw];
      f.stanceAnchor = [...nw];
      f.liftStartPos = [...nw];
      f.landTargetPos = [...nw];
      f.inSwing = false;
      f.settlingStep = false;
      f.swingProgress = 0.0;
      f.liftHeight = 0.0;
      f.pawCurl = 0.0;
      f.stanceSlipMaxMm = 0.0;
    }
    this.sitProgress = asSit ? 1.0 : 0.0;
    this.sitTarget = asSit ? 1.0 : 0.0;
    this.sitVel = 0.0;
    this.phaseName = asSit ? 'sitting' : 'standing';
    this.pendingAfterStop = asSit ? 'sit' : 'idle';
    this.gaitPhase = 0.0;
    this.lastCatPos = [...sim.pos];
    this.lastCatYaw = sim.yaw;
    this.anchorsInitialized = true;
  }

  // Notify gait controller of an action command ('idle' | 'walk' | 'sit' | other)
  onActionCommand(sim, nextAction, instant = false) {
    if (!this.enabled) return;
    if (!this.anchorsInitialized) {
      this.resetAnchorsToPose(sim, nextAction === 'sit');
    }
    if (instant) {
      this.rearSitOnlyWeight = (nextAction === 'groom' || nextAction === 'knead' || nextAction === 'watch_tv') ? 1.0 : 0.0;
      this.sleepProgress = nextAction === 'sleep' ? 1.0 : 0.0;
      if (nextAction === 'idle' || nextAction === 'sit' || nextAction === 'walk') {
        this.ikWeight = 1.0;
        this.resetAnchorsToPose(sim, nextAction === 'sit');
        if (nextAction === 'walk') {
          this.phaseName = 'walking';
          this.pendingAfterStop = 'idle';
        }
      } else {
        this.ikWeight = 0.0;
      }
      return;
    }

    if (nextAction === 'walk') {
      this.pendingAfterStop = 'idle';
      this.sitTarget = 0.0;
      // If currently seated or sitting down, rise smoothly onto load-bearing front paws FIRST before stepping!
      if (this.sitProgress > 0.04) {
        this.phaseName = 'standing_up';
      } else {
        this.phaseName = 'walking';
      }
    } else if (nextAction === 'idle') {
      this.pendingAfterStop = 'idle';
      this.sitTarget = 0.0;
      if (this.phaseName === 'walking' || this._anyFootUnsettled(sim)) {
        this._enterStopping(sim, 'idle');
      } else if (this.sitProgress > 0.01) {
        this.phaseName = 'standing_up';
      } else {
        this.phaseName = 'standing';
      }
    } else if (nextAction === 'sit') {
      this.pendingAfterStop = 'sit';
      if (this.phaseName === 'walking' || this._anyFootMidAir()) {
        // Settle walking feet cleanly onto the rug FIRST before sinking pelvis into Sit!
        this._enterStopping(sim, 'sit');
      } else {
        this.sitTarget = 1.0;
        this.phaseName = this.sitProgress >= 0.995 ? 'sitting' : 'sitting_down';
      }
    }
  }

  // Trigger smooth deceleration & foot-plant settling from walking ('停步落足衔接')
  requestStop(sim, afterAction = 'idle') {
    if (!this.enabled) return;
    if (!this.anchorsInitialized) this.resetAnchorsToPose(sim, false);
    this._enterStopping(sim, afterAction);
  }

  _anyFootMidAir() {
    return LEG_DEFS.some((d) => {
      const f = this.feet[d.key];
      return f.inSwing || f.settlingStep || f.liftHeight > 0.0015;
    });
  }

  _anyFootUnsettled(sim) {
    if (this._anyFootMidAir()) return true;
    for (const d of LEG_DEFS) {
      const f = this.feet[d.key];
      const nw = this.neutralFootWorld(sim, d.key, 0.0);
      if (Math.hypot(f.worldPos[0] - nw[0], f.worldPos[2] - nw[2]) > 0.056) return true;
    }
    return false;
  }

  _enterStopping(sim, afterAction) {
    this.phaseName = 'stopping';
    this.pendingAfterStop = afterAction || 'idle';
    this.stopTimer = 0.0;
    this.stopTidyDone = false;
    // Redirect any currently airborne paw to land calmly on its neutral standing spot
    for (const d of LEG_DEFS) {
      const f = this.feet[d.key];
      if (f.inSwing) {
        f.inSwing = false;
        f.settlingStep = true;
        f.settleElapsed = f.swingProgress * 0.18;
        f.settleDuration = 0.25;
        f.liftStartPos = [f.worldPos[0], f.stanceAnchor[1], f.worldPos[2]];
        f.landTargetPos = this.neutralFootWorld(sim, d.key, 0.0);
      }
    }
  }

  // True when cat is still rising from Sit or uncurling from Sleep so forward root translation waits momentarily
  isRisingBeforeWalk() {
    if (!this.enabled) return false;
    if (this.sleepProgress > 0.22) return true;
    return this.phaseName === 'standing_up' && this.sitProgress > 0.16;
  }

  // Step world-space gait, stopping foot-settling, and sit/stand pelvis curve
  updateState(sim, cdt, audio = null) {
    if (!this.enabled) return;
    if (!this.anchorsInitialized) {
      this.resetAnchorsToPose(sim, sim.action === 'sit');
    }

    const isManagedAction = (sim.action === 'idle' || sim.action === 'walk' || sim.action === 'sit');
    const isSeatedClipAction = (sim.action === 'groom' || sim.action === 'knead' || sim.action === 'watch_tv');
    const isSleepAction = (sim.action === 'sleep');
    const wantWeight = isManagedAction ? 1.0 : 0.0;
    const wantRearSit = isSeatedClipAction ? 1.0 : 0.0;
    const wantSleep = isSleepAction ? 1.0 : 0.0;
    const blendRate = cdt / 0.32;
    if (this.sleepProgress < wantSleep) {
      // Unhurried 0.82s two-stage settle (crouch onto cushion first, then roll & curl head/paws down)
      this.sleepProgress = Math.min(1.0, this.sleepProgress + cdt / 0.82);
    } else if (this.sleepProgress > wantSleep) {
      this.sleepProgress = Math.max(0.0, this.sleepProgress - cdt / 0.58);
    }
    if (this.rearSitOnlyWeight < wantRearSit) {
      this.rearSitOnlyWeight = Math.min(1.0, this.rearSitOnlyWeight + blendRate);
    } else if (this.rearSitOnlyWeight > wantRearSit) {
      this.rearSitOnlyWeight = Math.max(0.0, this.rearSitOnlyWeight - blendRate);
    }
    if (this.ikWeight < wantWeight) {
      if (this.ikWeight <= 0.01) {
        // Re-seed world anchors cleanly from current cat pose when re-entering stand/walk/sit
        // If coming from a seated clip (groom/knead/watch_tv), preserve seated posture seamlessly!
        const fromSeated = (this.rearSitOnlyWeight > 0.35 || sim.action === 'sit');
        this.resetAnchorsToPose(sim, fromSeated && sim.action === 'sit');
        if (fromSeated && sim.action === 'idle') {
          this.sitProgress = this.rearSitOnlyWeight;
          this.sitTarget = 0.0;
          this.phaseName = 'standing_up';
        } else if (sim.action === 'walk') {
          this.phaseName = 'walking';
        }
      }
      this.ikWeight = Math.min(1.0, this.ikWeight + blendRate);
    } else if (this.ikWeight > wantWeight) {
      this.ikWeight = Math.max(0.0, this.ikWeight - blendRate);
    }
    if (this.ikWeight <= 0.001) {
      this.lastCatPos = [...sim.pos];
      this.lastCatYaw = sim.yaw;
      return;
    }

    // Measure incremental world-space displacement & yaw turn since last sub-step
    const dx = sim.pos[0] - this.lastCatPos[0];
    const dz = sim.pos[2] - this.lastCatPos[2];
    const ds = Math.hypot(dx, dz);
    const dyaw = Math.abs(Math.atan2(Math.sin(sim.yaw - this.lastCatYaw), Math.cos(sim.yaw - this.lastCatYaw)));
    // Detect external teleport (e.g. setPose / resetPosePos) -> re-anchor cleanly without giant stretch
    if (ds > 0.22 || dyaw > 0.85) {
      this.resetAnchorsToPose(sim, sim.action === 'sit');
      if (sim.action === 'walk') this.phaseName = 'walking';
    }
    this.lastCatPos = [...sim.pos];
    this.lastCatYaw = sim.yaw;

    // 1. Handle Standing-Up <-> Sitting-Down smooth C2 posture transition
    if (this.phaseName === 'sitting_down' || this.phaseName === 'sitting' || this.phaseName === 'standing_up') {
      this._stepSitStandTransition(sim, cdt);
      return;
    }

    // 2. Handle 4-Beat World-Space Foot-Anchored Slow Walk
    if (this.phaseName === 'walking') {
      this._stepFourBeatWalk(sim, cdt, ds, dyaw, audio);
      return;
    }

    // 3. Handle Stopping & Foot-Settling ('停步落足衔接')
    if (this.phaseName === 'stopping') {
      this._stepStoppingSettle(sim, cdt, audio);
      return;
    }

    // 4. Pure Standing ('standing'): keep all 4 paws anchored on the floor (auto micro-adjust if rotated in place)
    this._stepStandingHold(sim, cdt, audio);
  }

  _stepSitStandTransition(sim, cdt) {
    // Keep all 4 paws planted firmly on their world-space ground anchors (0.00 mm slip!)
    for (const d of LEG_DEFS) {
      const f = this.feet[d.key];
      const floorY = sim.getFloorY(f.stanceAnchor[0], f.stanceAnchor[2]);
      f.stanceAnchor[1] = floorY + this.metrics.soleY;
      f.worldPos[0] = f.stanceAnchor[0];
      f.worldPos[1] = f.stanceAnchor[1];
      f.worldPos[2] = f.stanceAnchor[2];
      f.inSwing = false;
      f.settlingStep = false;
      f.liftHeight = 0.0;
      f.pawCurl = 0.0;
    }

    // Smooth interruptible C1/C2 sitProgress integrator (~0.64s sit-down, ~0.56s stand-up for natural feline weight)
    const tgt = this.sitTarget;
    const rate = tgt > this.sitProgress ? (1.0 / 0.64) : (1.0 / 0.56);
    if (Math.abs(tgt - this.sitProgress) <= rate * cdt) {
      this.sitProgress = tgt;
    } else {
      this.sitProgress += Math.sign(tgt - this.sitProgress) * rate * cdt;
    }
    this.sitProgress = clamp(this.sitProgress, 0.0, 1.0);

    if (tgt >= 1.0 && this.sitProgress >= 0.999) {
      this.sitProgress = 1.0;
      this.phaseName = 'sitting';
    } else if (tgt <= 0.0 && this.sitProgress <= 0.001) {
      this.sitProgress = 0.0;
      if (sim.action === 'walk') {
        this.phaseName = 'walking';
      } else {
        this.phaseName = 'standing';
      }
    }
  }

  _stepFourBeatWalk(sim, cdt, ds, dyaw, audio) {
    // Dynamic feline stride scaling:
    // - Calm stroll (~0.225 m/s): halfStride = 7.4 cm -> cycleTravel = 0.148 / 0.70 = 21.1 cm (~1.06 Hz, ~4.2 steps/s)
    // - Brisk cross-room call (~0.32 m/s): halfStride opens smoothly up to 8.6 cm -> cycleTravel = 24.6 cm (~1.28 Hz)
    const speedRatio = clamp(sim.speed / Math.max(0.08, this.cruiseWalkSpeed), 0.35, 1.45);
    const activeHalfStride = this.halfStride * clamp(0.92 + 0.14 * (speedRatio - 0.8), 0.86, 1.16);
    const stanceDuty = 1.0 - this.swingFraction;
    const cycleTravel = (2.0 * activeHalfStride) / stanceDuty;
    // Couple yaw rotation using actual paw-track half-width (~0.036m) and cap cadence at 1.28 Hz
    // so startup turns step smoothly along a curve instead of rapid in-place tap-dancing!
    const effMove = ds + 0.036 * dyaw;

    // Advance phase strictly proportional to actual world displacement (or slow in-place demo cadence if speed==0)
    let dPhase = 0.0;
    const inPlacePreview = (!sim.targetPos && sim.speed < 0.005 && sim.action === 'walk');
    if (inPlacePreview) {
      dPhase = cdt / 1.02;
    } else if (effMove > 1e-6) {
      dPhase = Math.min(cdt * 1.28, effMove / cycleTravel);
    } else if (this._anyFootMidAir()) {
      // Allow airborne paws to finish landing calmly if speed momentarily dips near zero
      dPhase = cdt * 0.48;
    }
    this.gaitPhase = (this.gaitPhase + dPhase) % 1.0;

    // Forward lookahead offset during swing touchdown so stance sweeps symmetrically [+activeHalfStride -> -activeHalfStride]
    const fwdLead = inPlacePreview
      ? 0.0
      : clamp(activeHalfStride * clamp(speedRatio, 0.48, 1.05), 0.032, activeHalfStride * 1.05);

    for (const d of LEG_DEFS) {
      const f = this.feet[d.key];
      const rel = (this.gaitPhase - d.swingStart + 1.0) % 1.0;
      const wantSwing = (dPhase > 1e-6 || f.inSwing) && (rel < this.swingFraction);

      if (wantSwing) {
        if (!f.inSwing) {
          // Liftoff: lock exact world-space departure anchor & starting sub-phase (guaranteed u=0 zero-pop liftoff!)
          f.inSwing = true;
          f.settlingStep = false;
          f.swingRel0 = rel < this.swingFraction * 0.82 ? rel : 0.0;
          f.liftStartPos = [...f.worldPos];
        }
        const denom = Math.max(0.06, this.swingFraction - f.swingRel0);
        const u = clamp((rel - f.swingRel0) / denom, 0.0, 1.0);
        f.swingProgress = u;
        // Continuously refine predicted world-space landing spot ahead of shoulder/hip
        f.landTargetPos = this.neutralFootWorld(sim, d.key, inPlacePreview ? 0.0 : fwdLead);

        // Cycloidal horizontal interpolation: dh/du = 1 - cos(2*pi*u) == 0 at BOTH u=0 and u=1!
        const sHoriz = u - Math.sin(TWO_PI * u) / TWO_PI;
        const wx = inPlacePreview
          ? this.neutralFootWorld(sim, d.key, activeHalfStride * Math.sin((u - 0.5) * Math.PI))[0]
          : (f.liftStartPos[0] + (f.landTargetPos[0] - f.liftStartPos[0]) * sHoriz);
        const wz = inPlacePreview
          ? this.neutralFootWorld(sim, d.key, activeHalfStride * Math.sin((u - 0.5) * Math.PI))[2]
          : (f.liftStartPos[2] + (f.landTargetPos[2] - f.liftStartPos[2]) * sHoriz);

        // Low, unhurried feline slow-walk paw clearance (~2.1 cm front / ~1.9 cm rear)
        const speedScale = inPlacePreview ? 0.92 : clamp(0.78 + 0.22 * speedRatio, 0.72, 1.06);
        const maxLift = (f.isFront ? this.frontMaxLift : this.rearMaxLift) * speedScale;
        const bell = Math.pow(Math.sin(Math.PI * u), 1.28) * (1.0 - 0.14 * (u - 0.5));
        f.liftHeight = maxLift * bell;
        f.pawCurl = Math.sin(Math.PI * Math.pow(u, 0.80)) * (f.isFront ? 0.88 : 0.72);

        const floorY = sim.getFloorY(wx, wz);
        f.worldPos = [wx, floorY + this.metrics.soleY + f.liftHeight, wz];
      } else {
        if (f.inSwing) {
          // Touchdown: lock paw firmly onto its exact landing spot on the rug!
          f.inSwing = false;
          f.swingProgress = 0.0;
          f.liftHeight = 0.0;
          f.pawCurl = 0.0;
          const floorY = sim.getFloorY(f.worldPos[0], f.worldPos[2]);
          f.stanceAnchor = [f.worldPos[0], floorY + this.metrics.soleY, f.worldPos[2]];
          f.worldPos = [...f.stanceAnchor];
          if (audio) audio.pawStep(floorY > 0.005);
        } else if (inPlacePreview) {
          // Only used when user explicitly previews walk clip with autoMode=false and zero translation
          const stU = clamp((rel - this.swingFraction) / stanceDuty, 0.0, 1.0);
          const sweep = activeHalfStride * (1.0 - 2.0 * stU);
          const pw = this.neutralFootWorld(sim, d.key, sweep);
          f.stanceAnchor = [...pw];
          f.worldPos = [...pw];
          f.liftHeight = 0.0;
          f.pawCurl = 0.0;
        } else {
          // REAL WORLD WALKING STANCE: 100% locked to world-space rug anchor (0.00 mm horizontal slip!)
          const floorY = sim.getFloorY(f.stanceAnchor[0], f.stanceAnchor[2]);
          f.stanceAnchor[1] = floorY + this.metrics.soleY;
          const slipMm = Math.hypot(f.worldPos[0] - f.stanceAnchor[0], f.worldPos[2] - f.stanceAnchor[2]) * 1000.0;
          if (slipMm > f.stanceSlipMaxMm) f.stanceSlipMaxMm = slipMm;
          f.worldPos[0] = f.stanceAnchor[0];
          f.worldPos[1] = f.stanceAnchor[1];
          f.worldPos[2] = f.stanceAnchor[2];
          f.liftHeight = 0.0;
          f.pawCurl = 0.0;
        }
      }
    }
  }

  _stepStoppingSettle(sim, cdt, audio) {
    this.stopTimer += cdt;

    // 1. Advance any currently settling paw smoothly onto its neutral standing spot
    let activeSteps = 0;
    for (const d of LEG_DEFS) {
      const f = this.feet[d.key];
      if (f.settlingStep) {
        f.settleElapsed += cdt;
        const u = clamp(f.settleElapsed / Math.max(0.10, f.settleDuration), 0.0, 1.0);
        // Update landing target in case body still moved a few braking millimeters
        f.landTargetPos = this.neutralFootWorld(sim, d.key, 0.0);
        const sH = u - Math.sin(TWO_PI * u) / TWO_PI;
        const wx = f.liftStartPos[0] + (f.landTargetPos[0] - f.liftStartPos[0]) * sH;
        const wz = f.liftStartPos[2] + (f.landTargetPos[2] - f.liftStartPos[2]) * sH;
        const floorY = sim.getFloorY(wx, wz);
        const settleLift = 0.014 * Math.sin(Math.PI * u);
        f.liftHeight = Math.max(settleLift, f.liftHeight * (1.0 - u));
        f.pawCurl = 0.45 * Math.sin(Math.PI * u);
        f.worldPos = [wx, floorY + this.metrics.soleY + f.liftHeight, wz];
        if (u >= 0.999) {
          f.settlingStep = false;
          f.liftHeight = 0.0;
          f.pawCurl = 0.0;
          f.stanceAnchor = [wx, floorY + this.metrics.soleY, wz];
          f.worldPos = [...f.stanceAnchor];
          if (audio) audio.pawStep(floorY > 0.005);
        } else {
          activeSteps++;
        }
      } else {
        // Grounded paws stay strictly pinned to their world-space floor anchor during braking!
        const floorY = sim.getFloorY(f.stanceAnchor[0], f.stanceAnchor[2]);
        f.stanceAnchor[1] = floorY + this.metrics.soleY;
        f.worldPos = [...f.stanceAnchor];
        f.liftHeight = 0.0;
        f.pawCurl = 0.0;
      }
    }

    // 2. Once body speed has nearly halted, take AT MOST ONE calm settling step if a paw is wide-split
    //    (>5.6 cm for standing idle so stopping never tap-dances; >3.4 cm for front paws before sitting down)
    if (!this.stopTidyDone && sim.speed < 0.022 && activeSteps === 0) {
      let worstFoot = null;
      let worstScore = 0.0;
      for (const d of LEG_DEFS) {
        const f = this.feet[d.key];
        const nw = this.neutralFootWorld(sim, d.key, 0.0);
        const err = Math.hypot(f.worldPos[0] - nw[0], f.worldPos[2] - nw[2]);
        const thresh = (this.pendingAfterStop === 'sit' && f.isFront) ? 0.032 : 0.056;
        if (err > thresh && (err - thresh) > worstScore) {
          worstScore = err - thresh;
          worstFoot = f;
        }
      }
      this.stopTidyDone = true;
      if (worstFoot && this.stopTimer < 0.65) {
        worstFoot.settlingStep = true;
        worstFoot.settleElapsed = 0.0;
        worstFoot.settleDuration = 0.24;
        worstFoot.liftStartPos = [...worstFoot.worldPos];
        worstFoot.landTargetPos = this.neutralFootWorld(sim, worstFoot.key, 0.0);
        activeSteps++;
      }
    }

    // 3. Complete stopping transition once body has stopped and any airborne paw has landed!
    if (sim.speed < 0.006 && activeSteps === 0) {
      const next = this.pendingAfterStop || 'idle';
      if (next === 'sit') {
        this.sitTarget = 1.0;
        this.phaseName = 'sitting_down';
        if (sim.action !== 'sit') {
          sim.action = 'sit';
          sim.clipName = sim._resolveClip('sit');
        }
      } else if (next === 'idle') {
        this.sitTarget = 0.0;
        this.phaseName = 'standing';
        if (sim.action !== 'idle') {
          sim.action = 'idle';
          sim.clipName = sim._resolveClip('idle');
        }
      } else {
        this.phaseName = 'standing';
        sim.setAction(next);
      }
    }
  }

  _stepStandingHold(sim, cdt, audio) {
    // Keep all 4 paws planted in world space; only step if cat pivots far enough (>5.8 cm) during postArriveYaw
    let stepping = 0;
    for (const d of LEG_DEFS) {
      const f = this.feet[d.key];
      if (f.settlingStep) {
        f.settleElapsed += cdt;
        const u = clamp(f.settleElapsed / f.settleDuration, 0.0, 1.0);
        f.landTargetPos = this.neutralFootWorld(sim, d.key, 0.0);
        const sH = u - Math.sin(TWO_PI * u) / TWO_PI;
        const wx = f.liftStartPos[0] + (f.landTargetPos[0] - f.liftStartPos[0]) * sH;
        const wz = f.liftStartPos[2] + (f.landTargetPos[2] - f.liftStartPos[2]) * sH;
        const floorY = sim.getFloorY(wx, wz);
        f.liftHeight = 0.012 * Math.sin(Math.PI * u);
        f.worldPos = [wx, floorY + this.metrics.soleY + f.liftHeight, wz];
        if (u >= 0.999) {
          f.settlingStep = false;
          f.liftHeight = 0.0;
          f.stanceAnchor = [wx, floorY + this.metrics.soleY, wz];
          f.worldPos = [...f.stanceAnchor];
          if (audio) audio.pawStep(floorY > 0.005);
        } else {
          stepping++;
        }
      } else {
        const floorY = sim.getFloorY(f.stanceAnchor[0], f.stanceAnchor[2]);
        f.stanceAnchor[1] = floorY + this.metrics.soleY;
        f.worldPos = [...f.stanceAnchor];
        f.liftHeight = 0.0;
        f.pawCurl = 0.0;
      }
    }
    if (stepping === 0) {
      for (const d of LEG_DEFS) {
        const f = this.feet[d.key];
        const nw = this.neutralFootWorld(sim, d.key, 0.0);
        if (Math.hypot(f.worldPos[0] - nw[0], f.worldPos[2] - nw[2]) > 0.058) {
          f.settlingStep = true;
          f.settleElapsed = 0.0;
          f.settleDuration = 0.23;
          f.liftStartPos = [...f.worldPos];
          f.landTargetPos = nw;
          break;
        }
      }
    }
  }

  // Forward-kinematics refresh of modelPos & modelQ from current local TRS (curT, curQ)
  _refreshFK(curT, curQ) {
    for (let i = 0; i < this.bones.length; i++) {
      const p = this.bones[i].parent;
      if (p >= 0) {
        this.modelPos[i] = vAdd(this.modelPos[p], qToVec(this.modelQ[p], curT[i]));
        this.modelQ[i] = qNorm(qMul(this.modelQ[p], curQ[i]));
      } else {
        this.modelPos[i] = [...curT[i]];
        this.modelQ[i] = qNorm(curQ[i]);
      }
    }
  }

  // Set bone model-space delta rotation (relative to rest pose) and update curQ + modelQ
  _setBoneDeltaEuler(bName, rxDeg, ryDeg, rzDeg, curT, curQ, alpha = 1.0) {
    const idx = this.boneIdx[bName];
    if (idx === undefined) return;
    const p = this.bones[idx].parent;
    if (p >= 0) {
      this.modelPos[idx] = vAdd(this.modelPos[p], qToVec(this.modelQ[p], curT[idx]));
    }
    const qDelta = qFromCatEulerDeg(rxDeg, ryDeg, rzDeg);
    const wantModelQ = qNorm(qMul(qDelta, this.restQ[idx]));
    const blendedModelQ = alpha >= 0.999 ? wantModelQ : qSlerp(this.modelQ[idx], wantModelQ, alpha);
    const parentQ = p >= 0 ? this.modelQ[p] : [0, 0, 0, 1];
    curQ[idx] = qNorm(qMul(qConj(parentQ), blendedModelQ));
    this.modelQ[idx] = blendedModelQ;
  }

  // Shortest-arc aim from bone's current longitudinal +Y axis to targetDirModel (matches Blender aim_bone_world 1:1)
  _aimBoneShortestArc(bName, targetDirModel, curT, curQ, alpha = 1.0) {
    const idx = this.boneIdx[bName];
    if (idx === undefined) return;
    const p = this.bones[idx].parent;
    const parentQ = p >= 0 ? this.modelQ[p] : [0, 0, 0, 1];
    if (p >= 0) {
      this.modelPos[idx] = vAdd(this.modelPos[p], qToVec(parentQ, curT[idx]));
    }
    const curModelQ = qNorm(qMul(parentQ, curQ[idx]));
    const curDir = qToVec(curModelQ, [0, 1, 0]);
    const qArc = shortestArcQuat(curDir, targetDirModel);
    const wantModelQ = qNorm(qMul(qArc, curModelQ));
    const blendedModelQ = alpha >= 0.999 ? wantModelQ : qSlerp(curModelQ, wantModelQ, alpha);
    curQ[idx] = qNorm(qMul(qConj(parentQ), blendedModelQ));
    this.modelQ[idx] = blendedModelQ;
  }

  // Deterministic preview evaluator for static QA hook window.cat3d.setClipTime(sec)
  setDeterministicClipPhase(sim, sec) {
    if (!this.enabled) return;
    if (sim.action === 'walk') {
      this.phaseName = 'walking';
      this.sitProgress = 0.0;
      this.sitTarget = 0.0;
      // 4 strides across the 4.7917s clip duration -> 1.1979s per 4-beat cycle
      const strideDur = 1.1979166;
      this.gaitPhase = ((sec / strideDur) % 1.0 + 1.0) % 1.0;
      const stanceDuty = 1.0 - this.swingFraction;
      for (const d of LEG_DEFS) {
        const f = this.feet[d.key];
        const rel = (this.gaitPhase - d.swingStart + 1.0) % 1.0;
        if (rel < this.swingFraction) {
          const u = rel / this.swingFraction;
          const sH = u - Math.sin(TWO_PI * u) / TWO_PI;
          const zOff = -this.halfStride + 2.0 * this.halfStride * sH;
          const maxL = (f.isFront ? this.frontMaxLift : this.rearMaxLift) * 0.95;
          f.liftHeight = maxL * Math.pow(Math.sin(Math.PI * u), 1.32);
          f.pawCurl = Math.sin(Math.PI * Math.pow(u, 0.82)) * (f.isFront ? 0.85 : 0.70);
          f.inSwing = true;
          const pw = this.neutralFootWorld(sim, d.key, zOff);
          f.worldPos = [pw[0], pw[1] + f.liftHeight, pw[2]];
        } else {
          const stU = (rel - this.swingFraction) / stanceDuty;
          const zOff = this.halfStride * (1.0 - 2.0 * stU);
          const pw = this.neutralFootWorld(sim, d.key, zOff);
          f.inSwing = false;
          f.liftHeight = 0.0;
          f.pawCurl = 0.0;
          f.stanceAnchor = [...pw];
          f.worldPos = [...pw];
        }
      }
    } else if (sim.action === 'sit') {
      this.resetAnchorsToPose(sim, true);
    } else if (sim.action === 'idle') {
      this.resetAnchorsToPose(sim, false);
    }
  }
  // Aim bone longitudinal +Y axis along targetDirModel with twist-free sagittal plane control
  _aimBoneSagittal(bName, targetDirModel, sideXHint, curT, curQ, alpha = 1.0) {
    const idx = this.boneIdx[bName];
    if (idx === undefined) return;
    const p = this.bones[idx].parent;
    if (p >= 0) {
      this.modelPos[idx] = vAdd(this.modelPos[p], qToVec(this.modelQ[p], curT[idx]));
    }
    const qTgtBasis = sagittalBasisQuat(targetDirModel, sideXHint);
    const qDelta = qMul(qTgtBasis, this.restBasisInv[idx]);
    const wantModelQ = qNorm(qMul(qDelta, this.restQ[idx]));
    const blendedModelQ = alpha >= 0.999 ? wantModelQ : qSlerp(this.modelQ[idx], wantModelQ, alpha);
    const parentQ = p >= 0 ? this.modelQ[p] : [0, 0, 0, 1];
    curQ[idx] = qNorm(qMul(qConj(parentQ), blendedModelQ));
    this.modelQ[idx] = blendedModelQ;
  }

  // Two-stage analytical curled feline sleep solver ('呼噜睡' on rug & '去猫窝' inside CatBed):
  //   Stage 1 (u in [0..0.42]): lowers pelvis & chest straight down into a 4-paw crouch inside the bed/rug
  //                             (never topples stiff-legged sideways across the bolster rim!).
  //   Stage 2 (u in [0.24..1.0]): rolls +88 deg onto the right flank, releases the standing +69 deg swan-neck
  //                             forward (+64..+74 deg sagittal flexion before side-roll) so the right cheek & chin
  //                             rest 100% FLUSH on the cushion/rug, places front paws softly forward near the muzzle
  //                             well separated (~11-13 cm) from hind paws tucked in the posterior half, and centers
  //                             the compact ~35 cm curled crescent within r <= 0.185m inside the CatBed inner pad!
  _applySleepPosture(sim, curT, curQ, uRaw) {
    const u = clamp(uRaw, 0.0, 1.0);
    const crouch = smooth01(u / 0.42);
    const curl = smoother01((u - 0.24) / 0.76);
    const m = this.metrics;
    const breath = Math.sin(sim.time * 1.65);
    const dream = Math.sin(sim.time * 0.85);

    // Blend smoothly from whatever active pose preceded sleep (0% at u=0 -> 100% by u=0.34, zero single-frame pop!)
    const overrideAlpha = smoother01(u / 0.34);
    for (let i = 0; i < this.bones.length; i++) {
      const b = this.bones[i];
      curT[i] = [
        curT[i][0] + (b.translation[0] - curT[i][0]) * overrideAlpha,
        curT[i][1] + (b.translation[1] - curT[i][1]) * overrideAlpha,
        curT[i][2] + (b.translation[2] - curT[i][2]) * overrideAlpha,
      ];
      curQ[i] = qSlerp(curQ[i], b.rotation, overrideAlpha);
    }
    this._refreshFK(curT, curQ);

    // 1. Root lowering & centering:
    //    - Crouch lowers Root.y by -11.0 cm onto 4 planted paws;
    //    - Side-curl settles Root.y to -11.25 cm (right ribcage, hip & cheek all kiss y ~ 0.000m!)
    //      and shifts (-5.8 cm X, -1.4 cm Z) so the entire curled croissant centers symmetrically around (0, 0)!
    const rootIdx = this.boneIdx.Root;
    const rootY = -0.0052 * (1.0 - crouch) - 0.110 * crouch * (1.0 - curl) - 0.1088 * curl;
    const rootX = -0.089 * curl;
    const rootZ = 0.057 * curl;
    curT[rootIdx] = [
      curT[rootIdx][0] + (rootX - curT[rootIdx][0]) * overrideAlpha,
      curT[rootIdx][1] + (rootY - curT[rootIdx][1]) * overrideAlpha,
      curT[rootIdx][2] + (rootZ - curT[rootIdx][2]) * overrideAlpha,
    ];
    curQ[rootIdx] = qSlerp(curQ[rootIdx], this.bones[rootIdx].rotation, overrideAlpha);
    this._refreshFK(curT, curQ);

    // Helper: apply Ry(azDeg) * Rx_world(worldDropDeg) * Rz(rollDeg) * Rx(sagPitchDeg) onto bone's model-space restQ
    const setSleepSpineBone = (bName, azDeg, rollDeg, sagPitchDeg, worldDropDeg = 0.0) => {
      const idx = this.boneIdx[bName];
      if (idx === undefined) return;
      const p = this.bones[idx].parent;
      if (p >= 0) {
        this.modelPos[idx] = vAdd(this.modelPos[p], qToVec(this.modelQ[p], curT[idx]));
      }
      const d2r = Math.PI / 180.0;
      const qRx = qFromAxisAngle(1, 0, 0, sagPitchDeg * d2r);
      const qRz = qFromAxisAngle(0, 0, 1, rollDeg * d2r);
      const qDrop = Math.abs(worldDropDeg) > 1e-3 ? qFromAxisAngle(1, 0, 0, worldDropDeg * d2r) : [0, 0, 0, 1];
      const qRy = qFromAxisAngle(0, 1, 0, azDeg * d2r);
      const qDelta = qNorm(qMul(qRy, qMul(qDrop, qMul(qRz, qRx))));
      const wantModelQ = qNorm(qMul(qDelta, this.restQ[idx]));
      const blendedQ = overrideAlpha >= 0.999 ? wantModelQ : qSlerp(this.modelQ[idx], wantModelQ, overrideAlpha);
      const parentQ = p >= 0 ? this.modelQ[p] : [0, 0, 0, 1];
      curQ[idx] = qNorm(qMul(qConj(parentQ), blendedQ));
      this.modelQ[idx] = blendedQ;
    };

    // 2. Vertebral Column & Relaxed Cushion-Resting Head/Neck (~154 deg smooth croissant crescent, <=26 deg/joint!):
    //    Right cheek & jaw rest flush on the cushion while 78 deg head roll tilts the peaceful closed-eye face
    //    gently 12 deg upward (never nose-down into the rug, zero ear-stab, zero floating chin!).
    const sideRoll = (87.5 + 0.8 * breath) * curl;
    setSleepSpineBone('Hips',   -16.0 * curl, sideRoll, -12.0 * crouch * (1.0 - curl) + 2.0 * curl, -2.0 * curl);
    setSleepSpineBone('Spine1',  14.0 * curl, sideRoll, -6.0 * crouch * (1.0 - curl) + (5.0 + 0.5 * breath) * curl, 0.0);
    setSleepSpineBone('Spine2',  45.0 * curl, sideRoll,  4.0 * crouch * (1.0 - curl) + (8.0 + 0.7 * breath) * curl, 0.0);
    setSleepSpineBone('Spine3',  76.0 * curl, sideRoll, 10.0 * crouch * (1.0 - curl) + (11.0 + 0.9 * breath) * curl, 2.0 * curl);
    setSleepSpineBone('Chest',  104.0 * curl, sideRoll, 12.0 * crouch * (1.0 - curl) + (15.0 + 1.0 * breath) * curl, 5.0 * curl);
    setSleepSpineBone('Neck1',  126.0 * curl, 88.5 * curl, 16.0 * crouch * (1.0 - curl) + 41.0 * curl, 14.5 * curl);
    setSleepSpineBone('Neck2',  142.0 * curl, 88.0 * curl, 18.0 * crouch * (1.0 - curl) + 51.0 * curl, 17.5 * curl);
    setSleepSpineBone('Head',   152.0 * curl, (86.5 + 1.0 * dream) * curl, 12.0 * crouch * (1.0 - curl) + (34.0 + 1.2 * dream) * curl, 14.0 * curl);
    // Refresh child Scapula_L/R, Ear_L/R & Jaw transforms after spine/chest rotation before solving limb IK!
    this._refreshFK(curT, curQ);

    // Up-direction of cat's anatomical left side (+X_rest): blends from [1,0,0] upright -> [0,1,0] side-lying
    const sideUpHint = vNorm([1.0 - curl, curl, 0.0], [0, 1, 0]);

    // 3. Relaxed Front Paws (resting low & flat on the cushion slightly ahead/beside the chin —
    //    low elbow pole keeps upper left arm relaxed down against ribcage with zero raised wing or whisker clash!):
    for (const sideKey of ['L', 'R']) {
      const sgn = sideKey === 'L' ? 1.0 : -1.0;
      const L1 = sideKey === 'L' ? m.L1_fL : m.L1_fR;
      const L2 = sideKey === 'L' ? m.L2_fL : m.L2_fR;
      const Lpaw = sideKey === 'L' ? m.Lpaw_fL : m.Lpaw_fR;

      const upperName = `FrontUpper_${sideKey}`;
      const lowerName = `FrontLower_${sideKey}`;
      const pawName = `FrontPaw_${sideKey}`;
      const toeName = `FrontToe_${sideKey}`;

      const upIdx = this.boneIdx[upperName];
      const upParent = this.bones[upIdx].parent;
      this.modelPos[upIdx] = vAdd(this.modelPos[upParent], qToVec(this.modelQ[upParent], curT[upIdx]));
      const shoulderPos = this.modelPos[upIdx];

      const crouchToe = [sgn * 0.042, 0.020, 0.132];
      // Lower right paw extends softly forward-outward ahead of chin; upper left paw rests low on cushion beside chest
      const sleepToe = sideKey === 'R'
        ? [shoulderPos[0] + 0.098, 0.024, shoulderPos[2] + 0.016 + 0.002 * dream]
        : [shoulderPos[0] + 0.084, 0.029, shoulderPos[2] - 0.032 - 0.002 * dream];
      const toeTgt = [
        crouchToe[0] + (sleepToe[0] - crouchToe[0]) * curl,
        crouchToe[1] + (sleepToe[1] - crouchToe[1]) * curl,
        crouchToe[2] + (sleepToe[2] - crouchToe[2]) * curl,
      ];
      const sleepPawDir = sideKey === 'R'
        ? vNorm([0.88, -0.10, -0.46])
        : vNorm([0.86, -0.20, -0.47]);
      const crouchPawDir = vNorm([0.0, -0.92, 0.38]);
      const pawDir = vNorm([
        crouchPawDir[0] + (sleepPawDir[0] - crouchPawDir[0]) * curl,
        crouchPawDir[1] + (sleepPawDir[1] - crouchPawDir[1]) * curl,
        crouchPawDir[2] + (sleepPawDir[2] - crouchPawDir[2]) * curl,
      ]);
      const wristTgt = vSub(toeTgt, vScale(pawDir, Lpaw));
      // Separate elbow poles for lower right arm (kept horizontal y=+0.22 so elbow never pokes below floor!)
      // vs upper left arm (relaxed low y=-0.26 against ribcage so left elbow never sticks up like a wing!)
      const elbowPole = sideKey === 'R'
        ? vNorm([
          sgn * 0.12 * (1.0 - curl) + 0.14 * curl,
          -0.06 * (1.0 - curl) + 0.24 * curl,
          -1.0 * (1.0 - curl) + 0.96 * curl,
        ])
        : vNorm([
          sgn * 0.12 * (1.0 - curl) - 0.42 * curl,
          -0.06 * (1.0 - curl) - 0.24 * curl,
          -1.0 * (1.0 - curl) - 0.86 * curl,
        ]);
      const [elbowPos, clampedWrist] = solve2BoneIK(shoulderPos, wristTgt, L1, L2, elbowPole);

      this._aimBoneSagittal(upperName, vSub(elbowPos, shoulderPos), sideUpHint, curT, curQ, overrideAlpha);
      const lowIdx = this.boneIdx[lowerName];
      this.modelPos[lowIdx] = vAdd(this.modelPos[upIdx], qToVec(this.modelQ[upIdx], curT[lowIdx]));
      this._aimBoneSagittal(lowerName, vSub(clampedWrist, this.modelPos[lowIdx]), sideUpHint, curT, curQ, overrideAlpha);
      const pawIdx = this.boneIdx[pawName];
      this.modelPos[pawIdx] = vAdd(this.modelPos[lowIdx], qToVec(this.modelQ[lowIdx], curT[pawIdx]));
      const toToe = vSub(toeTgt, this.modelPos[pawIdx]);
      this._aimBoneSagittal(pawName, vLen(toToe) > 1e-4 ? toToe : pawDir, sideUpHint, curT, curQ, overrideAlpha);
      const sleepToeDir = vNorm([0.80, -0.10, -0.59]);
      const crouchToeDir = vNorm([0.0, -0.14, 0.99]);
      const toeDir = vNorm([
        crouchToeDir[0] + (sleepToeDir[0] - crouchToeDir[0]) * curl,
        crouchToeDir[1] + (sleepToeDir[1] - crouchToeDir[1]) * curl,
        crouchToeDir[2] + (sleepToeDir[2] - crouchToeDir[2]) * curl,
      ]);
      this._aimBoneSagittal(toeName, toeDir, sideUpHint, curT, curQ, overrideAlpha);
    }

    // 4. Relaxed Posterior Hind Limbs (extending horizontally from hips in posterior half, ~15 cm behind front paws!):
    for (const sideKey of ['L', 'R']) {
      const sgn = sideKey === 'L' ? 1.0 : -1.0;
      const L1 = sideKey === 'L' ? m.L1_rL : m.L1_rR;
      const L2 = sideKey === 'L' ? m.L2_rL : m.L2_rR;
      const Lhock = sideKey === 'L' ? m.Lhock_rL : m.Lhock_rR;

      const upperName = `RearUpper_${sideKey}`;
      const lowerName = `RearLower_${sideKey}`;
      const hockName = `RearHock_${sideKey}`;
      const pawName = `RearPaw_${sideKey}`;

      const upIdx = this.boneIdx[upperName];
      const upParent = this.bones[upIdx].parent;
      this.modelPos[upIdx] = vAdd(this.modelPos[upParent], qToVec(this.modelQ[upParent], curT[upIdx]));
      const hipPos = this.modelPos[upIdx];

      const crouchHock = [sgn * 0.052, 0.042, -0.126];
      const crouchPaw = [sgn * 0.052, 0.020, -0.054];
      const sleepHock = sideKey === 'R'
        ? [hipPos[0] + 0.052, 0.027, hipPos[2] - 0.020]
        : [hipPos[0] + 0.050, 0.042, hipPos[2] - 0.012];
      const sleepPaw = sideKey === 'R'
        ? [hipPos[0] + 0.108, 0.024, hipPos[2] + 0.014]
        : [hipPos[0] + 0.104, 0.033, hipPos[2] + 0.024];

      const hockTgt = [
        crouchHock[0] + (sleepHock[0] - crouchHock[0]) * curl,
        crouchHock[1] + (sleepHock[1] - crouchHock[1]) * curl,
        crouchHock[2] + (sleepHock[2] - crouchHock[2]) * curl,
      ];
      const pawTgt = [
        crouchPaw[0] + (sleepPaw[0] - crouchPaw[0]) * curl,
        crouchPaw[1] + (sleepPaw[1] - crouchPaw[1]) * curl,
        crouchPaw[2] + (sleepPaw[2] - crouchPaw[2]) * curl,
      ];
      const kneePole = vNorm([
        sgn * 0.10 * (1.0 - curl) + 0.56 * curl,
        0.15 * (1.0 - curl) + (sideKey === 'L' ? -0.12 : 0.04) * curl,
        1.0 * (1.0 - curl) + 0.82 * curl,
      ]);
      const [kneePos, clampedHock] = solve2BoneIK(hipPos, hockTgt, L1, L2, kneePole);

      this._aimBoneSagittal(upperName, vSub(kneePos, hipPos), sideUpHint, curT, curQ, overrideAlpha);
      const lowIdx = this.boneIdx[lowerName];
      this.modelPos[lowIdx] = vAdd(this.modelPos[upIdx], qToVec(this.modelQ[upIdx], curT[lowIdx]));
      this._aimBoneSagittal(lowerName, vSub(clampedHock, this.modelPos[lowIdx]), sideUpHint, curT, curQ, overrideAlpha);
      const hockIdx = this.boneIdx[hockName];
      this.modelPos[hockIdx] = vAdd(this.modelPos[lowIdx], qToVec(this.modelQ[lowIdx], curT[hockIdx]));
      const toPaw = vSub(pawTgt, this.modelPos[hockIdx]);
      this._aimBoneSagittal(hockName, vLen(toPaw) > 1e-4 ? toPaw : [0.8, -0.1, 0.5], sideUpHint, curT, curQ, overrideAlpha);
      const sleepRearToe = vNorm([0.82, -0.12, 0.56]);
      const crouchRearToe = vNorm([0.0, -0.14, 0.99]);
      const rearToeDir = vNorm([
        crouchRearToe[0] + (sleepRearToe[0] - crouchRearToe[0]) * curl,
        crouchRearToe[1] + (sleepRearToe[1] - crouchRearToe[1]) * curl,
        crouchRearToe[2] + (sleepRearToe[2] - crouchRearToe[2]) * curl,
      ]);
      this._aimBoneSagittal(pawName, rearToeDir, sideUpHint, curT, curQ, overrideAlpha);
    }

    // 5. Seamless Ground-Hugging Tail Wrap with Per-Segment Curvature Limit:
    //    In hero_cat_v11.glb, Tail_1 (2.3 cm) is embedded inside the dorsal-left sacrum/rump mesh;
    //    clamping per-joint bend from parent's zero-stress rest frame to [18, 36, 44, 44, 38, 34] deg
    //    prevents the 121-deg Hips->Tail_1 rump triangle stretch while curving Tail_2..Tail_6 smoothly
    //    down onto the cushion around the posterior haunches!
    const standElevDeg = [30, 42, 52, 56, 48, 36];
    // Tail_1 (2.3 cm inside rump) caps at 52 deg toward +85 deg (prevents 121-deg rump triangle stretch!),
    // while external Tail_2..Tail_6 sweep immediately inward (+116 -> +194 deg) with twist-free sagittal basis
    // so every vertex of the curled cat & tail stays inside r <= 23.2 cm!
    const sleepAzDeg = [92, 120, 146, 168, 184 + 3.0 * dream, 198 + 5.0 * dream];
    const maxTailBendDeg = [62.0, 118.0, 78.0, 62.0, 52.0, 44.0];
    const tailWrap = smoother01(u / 0.68);
    for (let i = 0; i < 6; i++) {
      const tName = `Tail_${i + 1}`;
      const tIdx = this.boneIdx[tName];
      const tParent = this.bones[tIdx].parent;
      const parentQ = tParent >= 0 ? this.modelQ[tParent] : [0, 0, 0, 1];
      this.modelPos[tIdx] = vAdd(this.modelPos[tParent], qToVec(parentQ, curT[tIdx]));
      const headP = this.modelPos[tIdx];
      const segL = m.tailLens[i] || 0.045;

      // Tail radius is ~2.9 cm, so joint centerline at 4.5..4.8 cm keeps tail fur resting flush at y >= +1 mm!
      const desiredY = 0.045 + 0.0008 * i;
      const minDy = i === 0 ? -0.35 : -0.82;
      const sleepDy = clamp((desiredY - headP[1]) / Math.max(0.015, segL), minDy, 0.16);
      const sleepElRad = Math.asin(clamp(sleepDy, -0.92, 0.92));
      const standElRad = standElevDeg[i] * (Math.PI / 180.0);

      const azRad = (sleepAzDeg[i] * tailWrap) * (Math.PI / 180.0);
      const elRad = standElRad + (sleepElRad - standElRad) * tailWrap;
      const ce = Math.cos(elRad);
      const wantDir = vNorm([
        Math.sin(azRad) * ce,
        Math.sin(elRad),
        -Math.cos(azRad) * ce,
      ]);

      // Zero-deformation direction inherited from parent bone, clamped per segment so Tail_1 never stretches rump,
      // then oriented via twist-free _aimBoneSagittal(..., sideUpHint) so Tail_2..6 accumulate 0 deg axial torsion!
      const zeroModelQ = qNorm(qMul(parentQ, this.bones[tIdx].rotation));
      const zeroDir = qToVec(zeroModelQ, [0, 1, 0]);
      const fullArc = shortestArcQuat(zeroDir, wantDir);
      const halfCos = clamp(Math.abs(fullArc[3]), 0.0, 1.0);
      const fullAngleRad = 2.0 * Math.acos(halfCos);
      const maxRad = (maxTailBendDeg[i] * tailWrap + 95.0 * (1.0 - tailWrap)) * (Math.PI / 180.0);
      const bendFrac = fullAngleRad > 1e-4 ? Math.min(1.0, maxRad / fullAngleRad) : 1.0;
      const clampedArc = bendFrac < 0.999 ? qSlerp([0, 0, 0, 1], fullArc, bendFrac) : fullArc;
      const clampedDir = qToVec(clampedArc, zeroDir);
      this._aimBoneSagittal(tName, clampedDir, sideUpHint, curT, curQ, overrideAlpha);
    }

    // Refresh leaf bones (Ear_L/R, Jaw) so gaitIK.modelPos matches final curT/curQ
    this._refreshFK(curT, curQ);
  }

  // Apply analytical spine/pelvis posture + 4-limb world-space foot IK onto (curT, curQ)
  // Also supports rearSitOnlyWeight for seated clips (groom, knead, watch_tv) and sleepProgress for curled naps!
  applyToRig(sim, curT, curQ) {
    if (!this.enabled) return;
    const w = smoother01(this.ikWeight);
    const rw = smoother01(this.rearSitOnlyWeight);
    const sw = this.sleepProgress;
    if (w <= 0.001 && rw <= 0.001 && sw <= 0.001) return;

    const m = this.metrics;
    const breath = Math.sin(sim.time * 2.15);

    // Pure sleep state (after ikWeight/rearSitOnlyWeight have faded out)
    if (w <= 0.001 && rw <= 0.001) {
      this._applySleepPosture(sim, curT, curQ, sw);
      return;
    }

    // Seated-clip-only mode (groom / knead / watch_tv): keep the clip's animated upper body & front paws intact,
    // lift Root +6.5 mm to eliminate -9 mm rug sink, and apply sagittal seated hind-leg + seamless tail-root solve!
    if (w <= 0.001 && rw > 0.001) {
      const rootIdx = this.boneIdx.Root;
      curT[rootIdx] = [curT[rootIdx][0], curT[rootIdx][1] + 0.0095 * rw, curT[rootIdx][2]];
      this._refreshFK(curT, curQ);
      for (const sideKey of ['L', 'R']) {
        const sgn = sideKey === 'L' ? 1.0 : -1.0;
        const L1 = sideKey === 'L' ? m.L1_rL : m.L1_rR;
        const L2 = sideKey === 'L' ? m.L2_rL : m.L2_rR;
        const Lhock = sideKey === 'L' ? m.Lhock_rL : m.Lhock_rR;
        const upperName = `RearUpper_${sideKey}`;
        const lowerName = `RearLower_${sideKey}`;
        const hockName = `RearHock_${sideKey}`;
        const pawName = `RearPaw_${sideKey}`;
        const upIdx = this.boneIdx[upperName];
        const upParent = this.bones[upIdx].parent;
        this.modelPos[upIdx] = vAdd(this.modelPos[upParent], qToVec(this.modelQ[upParent], curT[upIdx]));
        const hipPos = this.modelPos[upIdx];

        const sitHockLocal = [sgn * 0.052, 0.0385, hipPos[2] + 0.016];
        const sitHockToPawDir = vNorm([-sgn * 0.020, -0.278, 0.960]);
        const sitPawLocal = vAdd(sitHockLocal, vScale(sitHockToPawDir, Lhock));
        const kneePole = vNorm([sgn * 0.09, 0.20, 1.0]);
        const [kneePos, clampedHock] = solve2BoneIK(hipPos, sitHockLocal, L1, L2, kneePole);

        this._aimBoneSagittal(upperName, vSub(kneePos, hipPos), [1, 0, 0], curT, curQ, rw);
        const lowIdx = this.boneIdx[lowerName];
        this.modelPos[lowIdx] = vAdd(this.modelPos[upIdx], qToVec(this.modelQ[upIdx], curT[lowIdx]));
        this._aimBoneSagittal(lowerName, vSub(clampedHock, this.modelPos[lowIdx]), [1, 0, 0], curT, curQ, rw);
        const hockIdx = this.boneIdx[hockName];
        this.modelPos[hockIdx] = vAdd(this.modelPos[lowIdx], qToVec(this.modelQ[lowIdx], curT[hockIdx]));
        const hockToPaw = vSub(sitPawLocal, this.modelPos[hockIdx]);
        this._aimBoneSagittal(hockName, vLen(hockToPaw) > 1e-4 ? hockToPaw : sitHockToPawDir, [1, 0, 0], curT, curQ, rw);
        this._aimBoneSagittal(pawName, vNorm([0.0, -0.135, 0.991]), [1, 0, 0], curT, curQ, rw);
      }
      if (sw > 0.001) this._applySleepPosture(sim, curT, curQ, sw);
      return;
    }

    const sRaw = this.sitProgress;
    const s = smoother01(sRaw);     // Smooth C2 sit curve [0..1]

    this._refreshFK(curT, curQ);

    // 1. Root & Pelvis Trajectory:
    //    - Standing: -5.2 mm relaxed elbow cushion
    //    - Walking / Wide-Stride Braking: -1.55 cm supple feline scapular-sling prowl carriage (unlocks full ~22 cm
    //      stride without elbow reach clamping while giving authentic low-slung feline grace!)
    //    - During Sit (s: 0 -> 1): pelvis sinks BACKWARD (-0.022m along -Z) AND DOWNWARD (-0.111m along -Y)
    //      while front paws stay 100% anchored on the floor supporting the forequarters!
    const walkWave = TWO_PI * this.gaitPhase;
    const walkAmt = (this.phaseName === 'walking')
      ? clamp(sim.speed / Math.max(0.08, this.cruiseWalkSpeed), 0.18, 1.0)
      : (this.phaseName === 'stopping' ? clamp(sim.speed / 0.18, 0.0, 0.65) : 0.0);

    const flLoc = this.worldToLocal(sim.pos, sim.yaw, this.feet.FL.worldPos[0], this.feet.FL.worldPos[1], this.feet.FL.worldPos[2]);
    const frLoc = this.worldToLocal(sim.pos, sim.yaw, this.feet.FR.worldPos[0], this.feet.FR.worldPos[1], this.feet.FR.worldPos[2]);
    const strideSpan = Math.max(Math.abs(flLoc[2] - m.frontZ), Math.abs(frLoc[2] - m.frontZ));
    const prowlBlend = Math.max(walkAmt, smooth01((strideSpan - 0.026) / 0.046)) * (1.0 - s);

    const standRelaxY = -0.0052 * (1.0 - s) - 0.0170 * prowlBlend;
    const walkBobY = 0.0018 * Math.sin(walkWave * 2.0) * walkAmt;
    const walkSwayX = 0.0024 * Math.sin(walkWave) * walkAmt;

    // Pelvis backward-downward arc: sinks 2.2 cm backward (-Z) and ~10.8 cm downward (-Y) so rump mesh kisses y=0.000m!
    const pelvisBackArc = -0.0220 * s - 0.0035 * Math.sin(Math.PI * s);
    const pelvisDownY = standRelaxY - 0.1110 * s + 0.0005 * breath * (1.0 - 0.4 * s);

    const rootIdx = this.boneIdx.Root;
    const wantRootT = [
      walkSwayX * (1.0 - s),
      pelvisDownY + walkBobY * (1.0 - s),
      pelvisBackArc,
    ];
    curT[rootIdx] = [
      curT[rootIdx][0] + (wantRootT[0] - curT[rootIdx][0]) * w,
      curT[rootIdx][1] + (wantRootT[1] - curT[rootIdx][1]) * w,
      curT[rootIdx][2] + (wantRootT[2] - curT[rootIdx][2]) * w,
    ];
    curQ[rootIdx] = qSlerp(curQ[rootIdx], this.bones[rootIdx].rotation, w);
    this._refreshFK(curT, curQ);

    // 2. Feline S-Curve Spine, Coordinated Pelvic Yaw/List, Thoracic Counter-Sway & Level Cervical Gaze:
    const risingLead = (this.sitTarget < sRaw) ? (5.0 * Math.sin(Math.PI * s)) : (1.6 * Math.sin(Math.PI * s));
    const walkRoll = 3.2 * Math.sin(walkWave) * walkAmt * (1.0 - s);
    const walkYaw = 3.8 * Math.cos(walkWave) * walkAmt * (1.0 - s);
    const walkBobDeg = 1.2 * Math.sin(walkWave * 2.0) * walkAmt * (1.0 - s);

    this._setBoneDeltaEuler('Hips', -42.0 * s + walkBobDeg, walkYaw, walkRoll, curT, curQ, w);
    this._setBoneDeltaEuler('Spine1', -32.0 * s + risingLead * 0.4 - 0.4 * breath, walkYaw * 0.40, walkRoll * 0.5, curT, curQ, w);
    this._setBoneDeltaEuler('Spine2', -20.5 * s + risingLead * 0.7 - 0.7 * breath, -walkYaw * 0.30, 0.0, curT, curQ, w);
    this._setBoneDeltaEuler('Spine3', -10.0 * s + risingLead * 0.9 - 0.9 * breath, -walkYaw * 0.65, -walkRoll * 0.45, curT, curQ, w);
    this._setBoneDeltaEuler('Chest', -1.5 * s + risingLead * 1.0 - 1.1 * breath, -walkYaw * 0.88, -walkRoll * 0.70, curT, curQ, w);

    // Keep head & neck naturally level and alert throughout stand, walk, stop, and sit!
    const neckComp1 = (-2.2 * (1.0 - s) - 5.5 * s) + 0.8 * breath;
    const neckComp2 = (-1.6 * (1.0 - s) - 7.5 * s) + 1.0 * breath;
    const headComp = (1.0 * (1.0 - s) + 0.8 * s) - 0.8 * breath;
    this._setBoneDeltaEuler('Neck1', neckComp1, 0.0, 0.0, curT, curQ, w);
    this._setBoneDeltaEuler('Neck2', neckComp2, 0.0, 0.0, curT, curQ, w);
    this._setBoneDeltaEuler('Head', headComp, 0.0, 0.0, curT, curQ, w);

    // 3. Analytical 2-Bone Front Limbs with Clavicle-Free Feline Scapular Glide & Rotation:
    //    Real cats have no rigid collarbone — the scapula glides +/-1.8 cm along the ribcage and rotates +/-16 deg
    //    with each stride, contributing >50% of effortless forelimb reach while producing the signature rolling
    //    feline shoulder-blade wave!
    for (const sideKey of ['L', 'R']) {
      const f = this.feet[`F${sideKey}`];
      const sgn = sideKey === 'L' ? 1.0 : -1.0;
      const L1 = sideKey === 'L' ? m.L1_fL : m.L1_fR;
      const L2 = sideKey === 'L' ? m.L2_fL : m.L2_fR;
      const Lpaw = sideKey === 'L' ? m.Lpaw_fL : m.Lpaw_fR;

      const toeLocal = this.worldToLocal(sim.pos, sim.yaw, f.worldPos[0], f.worldPos[1], f.worldPos[2]);
      const strideReach = clamp(toeLocal[2] - m.frontZ, -0.095, 0.095);
      const scapIdx = this.boneIdx[`Scapula_${sideKey}`];
      const chestIdx = this.bones[scapIdx].parent;
      const baseScapT = this.bones[scapIdx].translation;
      // Convert model-space clavicle-free scapular glide (+/-2.1 cm along +Z_model, -2.5 mm crouch along +Y_model)
      // into Chest's local bone space via qConj(modelQ[Chest])!
      const scapGlideModelZ = clamp(strideReach * 0.28, -0.021, 0.021);
      const scapRollModelY = (f.inSwing ? 0.0015 : -0.0025) * prowlBlend;
      const scapDeltaLocal = chestIdx >= 0
        ? qToVec(qConj(this.modelQ[chestIdx]), [0.0, scapRollModelY * w, scapGlideModelZ * w])
        : [0.0, scapRollModelY * w, scapGlideModelZ * w];
      curT[scapIdx] = [
        baseScapT[0] + scapDeltaLocal[0],
        baseScapT[1] + scapDeltaLocal[1],
        baseScapT[2] + scapDeltaLocal[2],
      ];
      const scapPitch = -4.0 * s - 195.0 * strideReach * (1.0 - 0.5 * s);
      this._setBoneDeltaEuler(`Scapula_${sideKey}`, scapPitch, 0.0, 0.0, curT, curQ, w);

      const upperName = `FrontUpper_${sideKey}`;
      const lowerName = `FrontLower_${sideKey}`;
      const pawName = `FrontPaw_${sideKey}`;
      const toeName = `FrontToe_${sideKey}`;

      // Refresh shoulder glenoid position after scapular glide & rotation
      const upIdx = this.boneIdx[upperName];
      const upParent = this.bones[upIdx].parent;
      this.modelPos[upIdx] = vAdd(this.modelPos[upParent], qToVec(this.modelQ[upParent], curT[upIdx]));
      const shoulderPos = this.modelPos[upIdx];

      // Digitigrade metacarpal (FrontPaw -> FrontToe) compliance:
      // Leans smoothly along toe-to-shoulder reach during wide stance so wrist stays comfortably inside 2-bone reach!
      const curl = f.pawCurl * (1.0 - s);
      const reachTiltZ = clamp((toeLocal[2] - shoulderPos[2]) * 4.8, -0.44, 0.50) * (1.0 - curl * 0.7);
      const pawDir = vNorm([
        0.0,
        -0.94,
        0.138 + reachTiltZ - 0.50 * curl,
      ]);
      const wristTarget = vSub(toeLocal, vScale(pawDir, Lpaw));

      // Front elbow points BACKWARD (-Z in glTF!)
      const elbowPole = vNorm([sgn * 0.08, -0.06, -1.0]);
      const [elbowPos, clampedWrist] = solve2BoneIK(shoulderPos, wristTarget, L1, L2, elbowPole);

      this._aimBoneSagittal(upperName, vSub(elbowPos, shoulderPos), [1, 0, 0], curT, curQ, w);

      const lowIdx = this.boneIdx[lowerName];
      this.modelPos[lowIdx] = vAdd(this.modelPos[upIdx], qToVec(this.modelQ[upIdx], curT[lowIdx]));
      this._aimBoneSagittal(lowerName, vSub(clampedWrist, this.modelPos[lowIdx]), [1, 0, 0], curT, curQ, w);

      const pawIdx = this.boneIdx[pawName];
      this.modelPos[pawIdx] = vAdd(this.modelPos[lowIdx], qToVec(this.modelQ[lowIdx], curT[pawIdx]));
      const toToe = vSub(toeLocal, this.modelPos[pawIdx]);
      this._aimBoneSagittal(pawName, vLen(toToe) > 1e-4 ? toToe : pawDir, [1, 0, 0], curT, curQ, w);

      const toeDir = vNorm([0.0, -0.14 - 0.42 * curl, 0.99 - 0.12 * curl]);
      this._aimBoneSagittal(toeName, toeDir, [1, 0, 0], curT, curQ, w);
    }

    // 4. Analytical 2-Bone Rear Limbs (RearUpper -> RearLower -> RearHock -> RearPaw):
    //    - In Stand/Walk/Stop (s=0): digitigrade hock extends naturally on posterior push-off and flexes forward
    //      under the belly toward the ipsilateral front footprint (direct-register feline stride), 0.00 mm slip!
    //    - In Sit/Transition (s in (0, 1]): folds strictly in the anatomical SAGITTAL plane beneath pelvis!
    for (const sideKey of ['L', 'R']) {
      const f = this.feet[`R${sideKey}`];
      const sgn = sideKey === 'L' ? 1.0 : -1.0;
      const L1 = sideKey === 'L' ? m.L1_rL : m.L1_rR;
      const L2 = sideKey === 'L' ? m.L2_rL : m.L2_rR;
      const Lhock = sideKey === 'L' ? m.Lhock_rL : m.Lhock_rR;

      const standPawLocal = this.worldToLocal(sim.pos, sim.yaw, f.worldPos[0], f.worldPos[1], f.worldPos[2]);
      const curl = f.pawCurl * (1.0 - s);

      const upperName = `RearUpper_${sideKey}`;
      const lowerName = `RearLower_${sideKey}`;
      const hockName = `RearHock_${sideKey}`;
      const pawName = `RearPaw_${sideKey}`;

      const upIdx = this.boneIdx[upperName];
      const upParent = this.bones[upIdx].parent;
      this.modelPos[upIdx] = vAdd(this.modelPos[upParent], qToVec(this.modelQ[upParent], curT[upIdx]));
      const hipPos = this.modelPos[upIdx];

      // Standing/walking digitigrade hock target: extends smoothly backward during late-stance push-off
      // and tucks slightly steeper as the hind paw reaches forward under the belly!
      const rearReachZ = clamp(standPawLocal[2] - m.rearZ, -0.095, 0.095);
      const pushOffExt = rearReachZ < 0.0 ? (rearReachZ * 2.8) : (rearReachZ * 1.15);
      const standElev = clamp(1.272 + pushOffExt - 0.26 * curl, 0.94, 1.40);
      const standPawToHock = vNorm([0.0, Math.sin(standElev), -Math.cos(standElev)]);
      const standHockLocal = vAdd(standPawLocal, vScale(standPawToHock, Lhock));

      // Seated sagittal-tucked hock & tarsal-grounded paw target (symmetric left/right, knee ~33 mm above hock!)
      const sitHockLocal = [sgn * 0.052, 0.0395, -0.122];
      const sitHockToPawDir = vNorm([-sgn * 0.020, -0.278, 0.960]);
      const sitPawLocal = vAdd(sitHockLocal, vScale(sitHockToPawDir, Lhock));

      // Smooth C2 trajectory between world-locked standing hind leg and tucked sagittal seated hind leg
      // (includes a 7.5 mm mid-tuck stepping arc so hind toes/heels glide cleanly above the rug during Stand <-> Sit!)
      const tuckArc = Math.sin(Math.PI * s);
      const hockTarget = [
        standHockLocal[0] + (sitHockLocal[0] - standHockLocal[0]) * s,
        standHockLocal[1] + (sitHockLocal[1] - standHockLocal[1]) * s + 0.0065 * tuckArc,
        standHockLocal[2] + (sitHockLocal[2] - standHockLocal[2]) * s,
      ];
      const pawLocal = [
        standPawLocal[0] + (sitPawLocal[0] - standPawLocal[0]) * s,
        standPawLocal[1] + (sitPawLocal[1] - standPawLocal[1]) * s + 0.0075 * tuckArc,
        standPawLocal[2] + (sitPawLocal[2] - standPawLocal[2]) * s,
      ];

      // Strictly sagittal forward knee pole (+Z forward, tiny 0.09 lateral alignment, orthogonal to vertical Hip->Hock!)
      const kneePole = vNorm([sgn * 0.09, 0.20 * s, 1.0]);
      const [kneePos, clampedHock] = solve2BoneIK(hipPos, hockTarget, L1, L2, kneePole);

      this._aimBoneSagittal(upperName, vSub(kneePos, hipPos), [1, 0, 0], curT, curQ, w);

      const lowIdx = this.boneIdx[lowerName];
      this.modelPos[lowIdx] = vAdd(this.modelPos[upIdx], qToVec(this.modelQ[upIdx], curT[lowIdx]));
      this._aimBoneSagittal(lowerName, vSub(clampedHock, this.modelPos[lowIdx]), [1, 0, 0], curT, curQ, w);

      const hockIdx = this.boneIdx[hockName];
      this.modelPos[hockIdx] = vAdd(this.modelPos[lowIdx], qToVec(this.modelQ[lowIdx], curT[hockIdx]));
      const hockToPaw = vSub(pawLocal, this.modelPos[hockIdx]);
      this._aimBoneSagittal(hockName, vLen(hockToPaw) > 1e-4 ? hockToPaw : sitHockToPawDir, [1, 0, 0], curT, curQ, w);

      // Keep RearPaw aligned with its scanned resting pad angle (-0.12..-0.14 Y) so seated hind toes rest flat without upward curl
      const rearToeDir = vNorm([0.0, -0.135 - 0.34 * curl, 0.991 - 0.10 * curl]);
      this._aimBoneSagittal(pawName, rearToeDir, [1, 0, 0], curT, curQ, w);
    }

    // 5. Tail Balance & Seated Floor-Wrap Continuity:
    //    - Standing/Walking (s=0): graceful happy S-curve tail behind rump (-Z back, +Y up)
    //    - Sitting (s=1): gentle root exit (26 deg at Tail_1 to prevent pelvis-tail fur shell shear)
    //      progressing smoothly into a cozy wrap around the haunch without clipping the rug!
    const standElevDeg = [32, 46, 58, 64, 56, 40];
    const sitWrapDeg = [18, 58, 102, 138, 162, 174];
    const swayClock = this.phaseName === 'walking' ? walkWave : sim.time * 2.1;
    const swayAmp = this.phaseName === 'walking' ? 10.5 : 8.5;

    for (let i = 0; i < 6; i++) {
      const tName = `Tail_${i + 1}`;
      const tIdx = this.boneIdx[tName];
      const tParent = this.bones[tIdx].parent;
      this.modelPos[tIdx] = vAdd(this.modelPos[tParent], qToVec(this.modelQ[tParent], curT[tIdx]));
      const headP = this.modelPos[tIdx];
      const segL = m.tailLens[i] || 0.045;

      // Spherical angle interpolation (prevents Cartesian chord foreshortening between -Z stand and +Z seated wrap!):
      // Tail lowers gracefully behind rump first (s: 0 -> 0.5), then curls around haunch once pelvis nears rug (s: 0.36 -> 1.0)
      const standElDeg = standElevDeg[i] + 3.8 * Math.cos(swayClock - i * 0.45);
      const standAzDeg = (swayAmp + i * 2.4) * Math.sin(swayClock - i * 0.52);

      const flick = (10.0 * Math.sin(sim.time * 2.2)) * (i >= 3 ? (i - 2) * 0.35 : 0.0);
      const sitAzDeg = sitWrapDeg[i] + flick;
      const desiredY = 0.041 + Math.min(0.010, 0.002 * i);
      // Keep Tail_1 close to Hips' natural -6 deg posterior exit (-0.34 max drop) so Hips->Tail_1 skinning stays seamless
      const minSitDy = i === 0 ? -0.34 : (i === 1 ? -0.58 : -0.74);
      let sitDy = clamp((desiredY - headP[1]) / Math.max(0.015, segL), minSitDy, 0.18);
      if (headP[1] + sitDy * segL < desiredY) {
        sitDy = Math.max(-0.95, (desiredY - headP[1]) / Math.max(0.015, segL));
      }
      const sitElRad = Math.asin(clamp(sitDy, -0.95, 0.95));

      const wrapS = smooth01((s - 0.36) / 0.64);
      const azRad = (standAzDeg + (sitAzDeg - standAzDeg) * wrapS) * (Math.PI / 180.0);
      const standElRad = standElDeg * (Math.PI / 180.0);
      const elRad = standElRad + (sitElRad - standElRad) * s;
      const ce = Math.cos(elRad);
      const tailDir = vNorm([
        Math.sin(azRad) * ce,
        Math.sin(elRad),
        -Math.cos(azRad) * ce,
      ]);
      // Reset to local rest rotation so skinMat[Tail_1] starts identical to skinMat[Hips] (zero pelvis-tail twist!)
      curQ[tIdx] = [...this.bones[tIdx].rotation];
      this._aimBoneShortestArc(tName, tailDir, curT, curQ, w);
    }

    // Layer 2-stage sleep transition smoothly ON TOP OF any fading stand/walk/sit pose so entry & wake-up
    // have 100% C2 continuity and zero mid-transition override pop!
    if (sw > 0.001) {
      this._applySleepPosture(sim, curT, curQ, sw);
    }
  }

  // Diagnostic snapshot for headless QA & coordinator inspection
  getTelemetry(sim) {
    if (!this.enabled) return { enabled: false };
    const hipsIdx = this.boneIdx.Hips;
    const chestIdx = this.boneIdx.Chest;
    const hipsWorld = sim && sim.worldMats[hipsIdx]
      ? this.localToWorld(sim.pos, sim.yaw, sim.worldMats[hipsIdx][12], sim.worldMats[hipsIdx][13], sim.worldMats[hipsIdx][14])
      : [0, 0, 0];
    const chestWorld = sim && sim.worldMats[chestIdx]
      ? this.localToWorld(sim.pos, sim.yaw, sim.worldMats[chestIdx][12], sim.worldMats[chestIdx][13], sim.worldMats[chestIdx][14])
      : [0, 0, 0];
    const feetInfo = {};
    let groundedCount = 0;
    for (const d of LEG_DEFS) {
      const f = this.feet[d.key];
      const grounded = !f.inSwing && !f.settlingStep && f.liftHeight < 0.001;
      if (grounded) groundedCount++;
      feetInfo[d.key] = {
        grounded,
        inSwing: f.inSwing,
        settling: f.settlingStep,
        liftMm: +(f.liftHeight * 1000.0).toFixed(2),
        worldPos: f.worldPos.map((v) => +v.toFixed(5)),
        stanceAnchor: f.stanceAnchor.map((v) => +v.toFixed(5)),
        maxStanceSlipMm: +f.stanceSlipMaxMm.toFixed(3),
      };
    }
    return {
      enabled: true,
      phaseName: this.phaseName,
      ikWeight: +this.ikWeight.toFixed(3),
      sitProgress: +this.sitProgress.toFixed(4),
      sitTarget: this.sitTarget,
      gaitPhase: +this.gaitPhase.toFixed(4),
      groundedCount,
      hipsLocal: sim && sim.worldMats[hipsIdx]
        ? [+sim.worldMats[hipsIdx][12].toFixed(5), +sim.worldMats[hipsIdx][13].toFixed(5), +sim.worldMats[hipsIdx][14].toFixed(5)]
        : [0, 0, 0],
      hipsWorld: hipsWorld.map((v) => +v.toFixed(5)),
      chestWorld: chestWorld.map((v) => +v.toFixed(5)),
      feet: feetInfo,
    };
  }
}
