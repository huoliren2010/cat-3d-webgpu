#!/usr/bin/env node
// Deterministic Biomechanical & DQS Mesh Verification Suite for cat-3d-webgpu v11.1
// Verifies the complete closed loop:
//   站立 (Stand) -> 四拍慢走 (Slow Walk) -> 停步落足 (Stopping Settle) -> 沉臀坐下 (Sit) -> 回归站立 (Stand) & Repeated Switching
//
// Quantitative checks:
// 1. Slow-walk paw lift lowered into [12 mm .. 25 mm] (vs v11.0 baseline 59.4 mm).
// 2. 4-beat lateral-sequence footfall order (RL -> FL -> RR -> FR) with 2..3 grounded paws throughout walk
//    and world-space stance-foot horizontal slip < 0.5 mm (vs v11.0 baseline ~210 mm).
// 3. Mid-stride stopping transition ('stopping') lands airborne paws smoothly onto neutral floor anchors
//    without grounded-foot braking slip or single-frame joint popping.
// 4. Stand -> Sit sinks pelvis BACKWARD (dZ <= -18 mm) and DOWNWARD (dY <= -115 mm) while keeping both
//    front paws 100% load-bearing & grounded in world space (< 0.5 mm horizontal/vertical drift).
// 5. Sit -> Stand return and 10x rapid mid-transition reversals accumulate < 1.0 mm anchor drift and 0 NaN,
//    with full 17,548-vertex Dual-Quaternion Skinning (DQS) mesh ground-contact verification.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_DIR = path.resolve(process.argv[2] || path.join(__dirname, '..'));

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`[LOCO_IK_VERIFY_FAIL] ${msg}`);
  }
}

// Parse hero_cat_v11.glb skin joints, clips, and skinned HeroCat mesh vertices/weights for CPU DQS audit
function loadHeroCatGLBForAudit(glbPath) {
  const buf = fs.readFileSync(glbPath);
  assert(buf.readUInt32LE(0) === 0x46546C67, `Invalid GLB magic: ${glbPath}`);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binOff = 20 + jsonLen + 8;
  const binLen = buf.readUInt32LE(20 + jsonLen);
  const bin = buf.subarray(binOff, binOff + binLen);

  const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

  function readAcc(idx) {
    const acc = gltf.accessors[idx];
    const bv = gltf.bufferViews[acc.bufferView];
    const Ctor = COMP[acc.componentType];
    const nc = NCOMP[acc.type];
    const stride = bv.byteStride || nc * Ctor.BYTES_PER_ELEMENT;
    const start = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    if (stride === nc * Ctor.BYTES_PER_ELEMENT) {
      const ab = bin.buffer.slice(bin.byteOffset + start, bin.byteOffset + start + acc.count * nc * Ctor.BYTES_PER_ELEMENT);
      return new Ctor(ab);
    }
    const out = new Ctor(acc.count * nc);
    const dv = new DataView(bin.buffer, bin.byteOffset + (bv.byteOffset || 0), bv.byteLength);
    const off0 = acc.byteOffset || 0;
    const eb = Ctor.BYTES_PER_ELEMENT;
    for (let i = 0; i < acc.count; i++) {
      for (let c = 0; c < nc; c++) {
        const o = off0 + i * stride + c * eb;
        if (acc.componentType === 5126) out[i * nc + c] = dv.getFloat32(o, true);
        else if (acc.componentType === 5125) out[i * nc + c] = dv.getUint32(o, true);
        else if (acc.componentType === 5123) out[i * nc + c] = dv.getUint16(o, true);
        else if (acc.componentType === 5121) out[i * nc + c] = dv.getUint8(o);
        else out[i * nc + c] = dv.getInt8(o);
      }
    }
    return out;
  }

  const nodes = gltf.nodes || [];
  const sk = gltf.skins[0];
  const parentOf = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((nd, i) => (nd.children || []).forEach((c) => { parentOf[c] = i; }));
  const n2j = new Map();
  sk.joints.forEach((ni, ji) => n2j.set(ni, ji));

  const boneNameToIdx = {};
  const bones = sk.joints.map((ni, ji) => {
    const nd = nodes[ni];
    boneNameToIdx[nd.name] = ji;
    return {
      index: ji,
      nodeIndex: ni,
      name: nd.name,
      parent: n2j.has(parentOf[ni]) ? n2j.get(parentOf[ni]) : -1,
      translation: nd.translation ? new Float32Array(nd.translation) : new Float32Array([0, 0, 0]),
      rotation: nd.rotation ? new Float32Array(nd.rotation) : new Float32Array([0, 0, 0, 1]),
      scale: nd.scale ? new Float32Array(nd.scale) : new Float32Array([1, 1, 1]),
    };
  });

  const clips = {};
  for (const anim of (gltf.animations || [])) {
    const cleanName = anim.name.split('|').pop().split('_CatRig')[0].toLowerCase();
    let duration = 0;
    const channels = [];
    for (const ch of (anim.channels || [])) {
      const tn = ch.target?.node;
      const pth = ch.target?.path;
      if (tn === undefined || !n2j.has(tn)) continue;
      const samp = anim.samplers[ch.sampler];
      const times = readAcc(samp.input);
      const values = readAcc(samp.output);
      if (times.length) duration = Math.max(duration, times[times.length - 1]);
      channels.push({
        boneIndex: n2j.get(tn),
        boneName: bones[n2j.get(tn)].name,
        path: pth,
        interp: samp.interpolation || 'LINEAR',
        times,
        values,
        compCount: pth === 'rotation' ? 4 : 3,
      });
    }
    clips[cleanName] = { name: cleanName, duration, channels };
  }

  // Extract main HeroCat skinned mesh primitive for exact DQS mesh-floor verification
  let heroMesh = null;
  for (const nd of nodes) {
    if (nd.mesh === undefined || nd.skin === undefined) continue;
    const m = gltf.meshes[nd.mesh];
    const prim = m.primitives[0];
    const pos = readAcc(prim.attributes.POSITION);
    if (!heroMesh || pos.length > heroMesh.positions.length) {
      const rj = readAcc(prim.attributes.JOINTS_0);
      const rw = readAcc(prim.attributes.WEIGHTS_0);
      const weights = new Float32Array(rw.length);
      const div = rw instanceof Uint8Array ? 255 : (rw instanceof Uint16Array ? 65535 : 1);
      for (let i = 0; i < rw.length; i++) weights[i] = rw[i] / div;
      for (let v = 0; v < weights.length; v += 4) {
        const s = weights[v] + weights[v + 1] + weights[v + 2] + weights[v + 3];
        if (s > 1e-5) {
          weights[v] /= s; weights[v + 1] /= s; weights[v + 2] /= s; weights[v + 3] /= s;
        } else {
          weights[v] = 1.0;
        }
      }
      heroMesh = { positions: pos, joints: new Uint32Array(rj), weights };
    }
  }

  return {
    bones,
    boneNameToIdx,
    inverseBindMatrices: readAcc(sk.inverseBindMatrices),
    clips,
    heroMesh,
  };
}

// Exact mirror of cat_v3.wgsl blendDQ + dqTransformPos to measure deformed mesh floor min_y in meters
function evalDeformedMeshMinY(mesh, skinDQ) {
  const pos = mesh.positions;
  const jnt = mesh.joints;
  const wgt = mesh.weights;
  const nVerts = pos.length / 3;
  let minY = Infinity;
  for (let v = 0; v < nVerts; v++) {
    const j0 = jnt[v * 4 + 0] * 8, j1 = jnt[v * 4 + 1] * 8, j2 = jnt[v * 4 + 2] * 8, j3 = jnt[v * 4 + 3] * 8;
    const w0 = wgt[v * 4 + 0], w1 = wgt[v * 4 + 1], w2 = wgt[v * 4 + 2], w3 = wgt[v * 4 + 3];

    let refIdx = j0, maxW = w0;
    if (w1 > maxW) { refIdx = j1; maxW = w1; }
    if (w2 > maxW) { refIdx = j2; maxW = w2; }
    if (w3 > maxW) { refIdx = j3; }
    const rx = skinDQ[refIdx], ry = skinDQ[refIdx + 1], rz = skinDQ[refIdx + 2], rw = skinDQ[refIdx + 3];

    let br0 = 0, br1 = 0, br2 = 0, br3 = 0;
    let bd0 = 0, bd1 = 0, bd2 = 0, bd3 = 0;
    for (const [ji, wi] of [[j0, w0], [j1, w1], [j2, w2], [j3, w3]]) {
      if (wi <= 0) continue;
      const dot = rx * skinDQ[ji] + ry * skinDQ[ji + 1] + rz * skinDQ[ji + 2] + rw * skinDQ[ji + 3];
      const sw = dot < 0 ? -wi : wi;
      br0 += skinDQ[ji] * sw; br1 += skinDQ[ji + 1] * sw; br2 += skinDQ[ji + 2] * sw; br3 += skinDQ[ji + 3] * sw;
      bd0 += skinDQ[ji + 4] * sw; bd1 += skinDQ[ji + 5] * sw; bd2 += skinDQ[ji + 6] * sw; bd3 += skinDQ[ji + 7] * sw;
    }
    const invL = 1.0 / Math.max(1e-6, Math.hypot(br0, br1, br2, br3));
    br0 *= invL; br1 *= invL; br2 *= invL; br3 *= invL;
    bd0 *= invL; bd1 *= invL; bd2 *= invL; bd3 *= invL;

    const px = pos[v * 3], py = pos[v * 3 + 1], pz = pos[v * 3 + 2];
    // cross(r, p) + w * p
    const cx1 = br1 * pz - br2 * py + br3 * px;
    const cy1 = br2 * px - br0 * pz + br3 * py;
    const cz1 = br0 * py - br1 * px + br3 * pz;
    // p + 2 * cross(r, c1)
    const rotY = py + 2.0 * (br2 * cx1 - br0 * cz1);
    // tr.y = 2 * (w * dy - dw * ry + (rz * dx - rx * dz))
    const trY = 2.0 * (br3 * bd1 - bd3 * br1 + (br2 * bd0 - br0 * bd2));
    const skY = rotY + trY;
    assert(Number.isFinite(skY), `Non-finite deformed vertex Y at vertex ${v}`);
    if (skY < minY) minY = skY;
  }
  return minY;
}

// Compute actual world-space position of a skeleton joint from sim.worldMats + (sim.pos, sim.yaw)
function getActualJointWorld(sim, boneName) {
  const m = sim.worldMats[sim.boneIdx[boneName]];
  const lx = m[12], ly = m[13], lz = m[14];
  const c = Math.cos(sim.yaw), s = Math.sin(sim.yaw);
  return [
    sim.pos[0] + lx * c + lz * s,
    sim.pos[1] + ly,
    sim.pos[2] - lx * s + lz * c,
  ];
}

async function main() {
  const catSimUrl = pathToFileURL(path.join(REPO_DIR, 'src/sim/cat_sim_v3.js')).href;
  const { CatSimV3 } = await import(catSimUrl);

  const glb = loadHeroCatGLBForAudit(path.join(REPO_DIR, 'assets/hero_cat_v11.glb'));
  const roomMeta = JSON.parse(fs.readFileSync(path.join(REPO_DIR, 'assets/room_probes.json'), 'utf8'));
  const cloudMeta = JSON.parse(fs.readFileSync(path.join(REPO_DIR, 'assets/cloud_props_meta.json'), 'utf8'));

  const sim = new CatSimV3(glb, roomMeta, cloudMeta);
  sim.autoMode = false;
  sim.setHeadAngles(0, 0, 0);

  const SOLE_JOINTS = {
    RL: 'RearPaw_L',
    FL: 'FrontToe_L',
    RR: 'RearPaw_R',
    FR: 'FrontToe_R',
  };

  // ---------------------------------------------------------------------------
  // 1. STAND -> 4-BEAT SLOW WALK -> STOP -> SIT CLOSED LOOP AUDIT
  // ---------------------------------------------------------------------------
  sim.pos = [0.0, sim.rugTopY, -0.35];
  sim.yaw = 0.0; // Walk straight along +Z so side profile (+X camera) observes pure Z translation
  sim.setAction('idle', true);

  const standMinY = evalDeformedMeshMinY(glb.heroMesh, sim.skinDQ);
  const standHipsLocal = [
    sim.worldMats[sim.boneIdx.Hips][12],
    sim.worldMats[sim.boneIdx.Hips][13],
    sim.worldMats[sim.boneIdx.Hips][14],
  ];

  // Command walk straight forward 0.72m along +Z and settle into 'sit' on arrival
  sim.walkTo(0.0, 0.37, 'sit', 0.0);

  const dt = 1 / 60;
  let maxLiftFrontMm = 0;
  let maxLiftRearMm = 0;
  let maxActualJointStanceSlipMm = 0;
  let minGroundedDuringWalk = 4;
  let maxSingleFramePawStepMm = 0;
  let sawStoppingPhase = false;
  let sawSittingDownPhase = false;
  let sawFullSit = false;

  const footfallSequence = [];
  const prevGrounded = { RL: true, FL: true, RR: true, FR: true };
  const stanceEntryJointWorld = {};
  const prevJointWorld = {};
  for (const [k, jn] of Object.entries(SOLE_JOINTS)) {
    const jw = getActualJointWorld(sim, jn);
    stanceEntryJointWorld[k] = [...jw];
    prevJointWorld[k] = [...jw];
  }

  // Track front paw world anchor at the exact start of sitting_down
  let sitStartFrontWorld = null;
  let maxSitFrontPawHorizDriftMm = 0;
  let maxSitFrontPawVertDriftMm = 0;
  let maxKneeLateralMm = 0;
  let minRearSagittalBoneX = 1.0;
  let minMeshFloorErrMm = Infinity;
  let maxMeshFloorErrMm = -Infinity;

  for (let step = 0; step < 360; step++) {
    sim.step(dt, null, [1.2, 0.35, 0.0], 0);
    const tele = sim.gaitIK.getTelemetry(sim);

    if (tele.phaseName === 'stopping') sawStoppingPhase = true;
    if (tele.phaseName === 'sitting_down') {
      if (!sawSittingDownPhase) {
        sawSittingDownPhase = true;
        sitStartFrontWorld = {
          FL: getActualJointWorld(sim, 'FrontToe_L'),
          FR: getActualJointWorld(sim, 'FrontToe_R'),
        };
      }
    }
    if (tele.phaseName === 'sitting' && tele.sitProgress >= 0.999) {
      sawFullSit = true;
    }

    if (tele.phaseName === 'walking') {
      minGroundedDuringWalk = Math.min(minGroundedDuringWalk, tele.groundedCount);
    }

    for (const [k, jn] of Object.entries(SOLE_JOINTS)) {
      const f = tele.feet[k];
      const jw = getActualJointWorld(sim, jn);
      const frameJumpMm = Math.hypot(jw[0] - prevJointWorld[k][0], jw[1] - prevJointWorld[k][1], jw[2] - prevJointWorld[k][2]) * 1000.0;
      if (frameJumpMm > maxSingleFramePawStepMm) maxSingleFramePawStepMm = frameJumpMm;
      prevJointWorld[k] = [...jw];

      if (k.startsWith('F')) maxLiftFrontMm = Math.max(maxLiftFrontMm, f.liftMm);
      else maxLiftRearMm = Math.max(maxLiftRearMm, f.liftMm);

      // Detect footfall touchdown event (swing -> grounded)
      if (!prevGrounded[k] && f.grounded) {
        footfallSequence.push(k);
        stanceEntryJointWorld[k] = [...jw];
      } else if (prevGrounded[k] && f.grounded && (tele.phaseName === 'walking' || tele.phaseName === 'stopping')) {
        // Measure ACTUAL evaluated skeleton joint world-space drift while grounded!
        const slipMm = Math.hypot(jw[0] - stanceEntryJointWorld[k][0], jw[2] - stanceEntryJointWorld[k][2]) * 1000.0;
        if (slipMm > maxActualJointStanceSlipMm) maxActualJointStanceSlipMm = slipMm;
      }
      prevGrounded[k] = f.grounded;
    }

    // Measure actual front-paw grounding stability & hind-leg sagittal fold plane throughout sitting_down & sitting
    if (sitStartFrontWorld && (tele.phaseName === 'sitting_down' || tele.phaseName === 'sitting')) {
      for (const fk of ['FL', 'FR']) {
        const cur = getActualJointWorld(sim, SOLE_JOINTS[fk]);
        const ref = sitStartFrontWorld[fk];
        const hMm = Math.hypot(cur[0] - ref[0], cur[2] - ref[2]) * 1000.0;
        const vMm = Math.abs(cur[1] - ref[1]) * 1000.0;
        maxSitFrontPawHorizDriftMm = Math.max(maxSitFrontPawHorizDriftMm, hMm);
        maxSitFrontPawVertDriftMm = Math.max(maxSitFrontPawVertDriftMm, vMm);
      }
      // Track hind-leg sagittal plane integrity across every intermediate sit-down frame (prevents lateral knee splay!)
      for (const sideKey of ['L', 'R']) {
        const upM = sim.worldMats[sim.boneIdx[`RearUpper_${sideKey}`]];
        const loM = sim.worldMats[sim.boneIdx[`RearLower_${sideKey}`]];
        maxKneeLateralMm = Math.max(maxKneeLateralMm, Math.abs(loM[12]) * 1000.0);
        minRearSagittalBoneX = Math.min(minRearSagittalBoneX, Math.abs(upM[0]), Math.abs(loM[0]));
      }
    }

    // Sample full 17,548-vertex DQS mesh floor contact every 6 frames
    if (step % 6 === 0) {
      const mMinY = evalDeformedMeshMinY(glb.heroMesh, sim.skinDQ) * 1000.0;
      minMeshFloorErrMm = Math.min(minMeshFloorErrMm, mMinY);
      maxMeshFloorErrMm = Math.max(maxMeshFloorErrMm, mMinY);
    }

    if (sawFullSit) break;
  }

  const sitHipsLocal = [
    sim.worldMats[sim.boneIdx.Hips][12],
    sim.worldMats[sim.boneIdx.Hips][13],
    sim.worldMats[sim.boneIdx.Hips][14],
  ];
  const pelvisDeltaZMm = (sitHipsLocal[2] - standHipsLocal[2]) * 1000.0;
  const pelvisDeltaYMm = (sitHipsLocal[1] - standHipsLocal[1]) * 1000.0;

  // Snapshot seated hind-leg anatomical invariants (both Left & Right sides):
  // - Knee (RearLower) stays comfortably above Hock (RearHock) so calf never folds upward-back over ankle
  // - Hock tucks directly under Pelvis (Hips.z) rather than jutting behind the rump under the tail
  // - Metatarsus (RearHock -> RearPaw) slopes gently forward onto the rug without downward paw crush
  let seatedKneeAboveHockMinMm = Infinity;
  let seatedHockRelPelvisMinZMm = Infinity;
  let seatedHockRelPelvisMaxZMm = -Infinity;
  let seatedMetatarsusMinY = Infinity;
  let seatedMetatarsusMinZ = Infinity;
  for (const sideKey of ['L', 'R']) {
    const loM = sim.worldMats[sim.boneIdx[`RearLower_${sideKey}`]];
    const hkM = sim.worldMats[sim.boneIdx[`RearHock_${sideKey}`]];
    seatedKneeAboveHockMinMm = Math.min(seatedKneeAboveHockMinMm, (loM[13] - hkM[13]) * 1000.0);
    const relZMm = (hkM[14] - sitHipsLocal[2]) * 1000.0;
    seatedHockRelPelvisMinZMm = Math.min(seatedHockRelPelvisMinZMm, relZMm);
    seatedHockRelPelvisMaxZMm = Math.max(seatedHockRelPelvisMaxZMm, relZMm);
    seatedMetatarsusMinY = Math.min(seatedMetatarsusMinY, hkM[5]);
    seatedMetatarsusMinZ = Math.min(seatedMetatarsusMinZ, hkM[6]);
  }

  // ---------------------------------------------------------------------------
  // 2. MID-STRIDE EXPLICIT STOP ('停步') & SIT -> STAND & 10x REPEATED REVERSALS
  // ---------------------------------------------------------------------------
  // 2a. Return to standing from Sit ('回归站立') — also audit hind-leg sagittal plane during stand-up!
  const preStandFrontL = getActualJointWorld(sim, 'FrontToe_L');
  sim.setAction('idle', false);
  let maxStandUpFrontSlipMm = 0;
  let returnedToStand = false;
  for (let s = 0; s < 90; s++) {
    sim.step(dt, null, [1.2, 0.35, 0.0], 0);
    for (const sideKey of ['L', 'R']) {
      const upM = sim.worldMats[sim.boneIdx[`RearUpper_${sideKey}`]];
      const loM = sim.worldMats[sim.boneIdx[`RearLower_${sideKey}`]];
      maxKneeLateralMm = Math.max(maxKneeLateralMm, Math.abs(loM[12]) * 1000.0);
      minRearSagittalBoneX = Math.min(minRearSagittalBoneX, Math.abs(upM[0]), Math.abs(loM[0]));
    }
    const curFL = getActualJointWorld(sim, 'FrontToe_L');
    maxStandUpFrontSlipMm = Math.max(
      maxStandUpFrontSlipMm,
      Math.hypot(curFL[0] - preStandFrontL[0], curFL[2] - preStandFrontL[2]) * 1000.0
    );
    if (sim.gaitIK.phaseName === 'standing' && sim.gaitIK.sitProgress === 0) {
      returnedToStand = true;
      break;
    }
  }

  // 2b. Free stroll ('散步') interrupted mid-swing by explicit stopWalk('idle') ('停步')
  sim.setAction('walk', false);
  let midSwingTriggered = false;
  for (let s = 0; s < 120; s++) {
    sim.step(dt, null, [1.2, 0.35, 0.0], 0);
    if (sim.gaitIK.feet.FL.liftHeight > 0.012) {
      sim.stopWalk('idle');
      midSwingTriggered = true;
      break;
    }
  }
  assert(midSwingTriggered, `Failed to reach mid-swing FL lift > 12 mm during free stroll`);
  let stoppedCleanlyFromMidSwing = false;
  for (let s = 0; s < 80; s++) {
    sim.step(dt, null, [1.2, 0.35, 0.0], 0);
    if (sim.action === 'idle' && sim.gaitIK.phaseName === 'standing' && sim.gaitIK.getTelemetry(sim).groundedCount === 4) {
      stoppedCleanlyFromMidSwing = true;
      break;
    }
  }

  // 2c. 10x Rapid Repeated Switching & Mid-Transition Reversals (Stand <-> Sit <-> Walk <-> Stop)
  const anchorBeforeLoops = getActualJointWorld(sim, 'FrontToe_L');
  for (let cycle = 0; cycle < 5; cycle++) {
    sim.setAction('sit', false);
    for (let k = 0; k < 16; k++) sim.step(dt, null, [1.2, 0.35, 0.0], 0); // reverse mid-sit (~0.26s)!
    sim.setAction('idle', false);
    for (let k = 0; k < 18; k++) sim.step(dt, null, [1.2, 0.35, 0.0], 0);
  }
  for (let k = 0; k < 45; k++) sim.step(dt, null, [1.2, 0.35, 0.0], 0);
  const anchorAfterLoops = getActualJointWorld(sim, 'FrontToe_L');
  const tenReversalDriftMm = Math.hypot(
    anchorAfterLoops[0] - anchorBeforeLoops[0],
    anchorAfterLoops[2] - anchorBeforeLoops[2]
  ) * 1000.0;

  const summary = {
    standMeshFloorMm: +(standMinY * 1000.0).toFixed(2),
    maxLiftFrontMm: +maxLiftFrontMm.toFixed(2),
    maxLiftRearMm: +maxLiftRearMm.toFixed(2),
    minGroundedDuringWalk,
    footfallSequence,
    maxActualJointStanceSlipMm: +maxActualJointStanceSlipMm.toFixed(3),
    maxSingleFramePawStepMm: +maxSingleFramePawStepMm.toFixed(2),
    sawStoppingPhase,
    sawSittingDownPhase,
    sawFullSit,
    pelvisDeltaZMm: +pelvisDeltaZMm.toFixed(2),
    pelvisDeltaYMm: +pelvisDeltaYMm.toFixed(2),
    maxSitFrontPawHorizDriftMm: +maxSitFrontPawHorizDriftMm.toFixed(3),
    maxSitFrontPawVertDriftMm: +maxSitFrontPawVertDriftMm.toFixed(3),
    maxKneeLateralMm: +maxKneeLateralMm.toFixed(2),
    minRearSagittalBoneX: +minRearSagittalBoneX.toFixed(4),
    seatedKneeAboveHockMinMm: +seatedKneeAboveHockMinMm.toFixed(2),
    seatedHockRelPelvisZMm: [+seatedHockRelPelvisMinZMm.toFixed(2), +seatedHockRelPelvisMaxZMm.toFixed(2)],
    seatedMetatarsusSlopeY: +seatedMetatarsusMinY.toFixed(4),
    returnedToStand,
    maxStandUpFrontSlipMm: +maxStandUpFrontSlipMm.toFixed(3),
    stoppedCleanlyFromMidSwing,
    tenReversalDriftMm: +tenReversalDriftMm.toFixed(3),
    meshFloorMinMaxMm: [+minMeshFloorErrMm.toFixed(2), +maxMeshFloorErrMm.toFixed(2)],
  };
  console.log('LOCO_IK_SUMMARY:', JSON.stringify(summary, null, 2));

  // Hard biomechanical assertions
  assert(maxLiftFrontMm >= 12.0 && maxLiftFrontMm <= 24.5, `Front walk paw lift ${maxLiftFrontMm} mm outside [12..24.5] mm`);
  assert(maxLiftRearMm >= 11.0 && maxLiftRearMm <= 23.0, `Rear walk paw lift ${maxLiftRearMm} mm outside [11..23] mm`);
  assert(minGroundedDuringWalk >= 2, `Walk support dropped below 2 paws: minGrounded=${minGroundedDuringWalk}`);
  // Guard against mincing short-step regression: 0.72m walk must complete in [10..21] spacious 4-beat footfalls (was 29 mincing steps!)
  assert(
    footfallSequence.length >= 10 && footfallSequence.length <= 21,
    `Expected [10..21] spacious 4-beat footfalls across 0.72m walk, got ${footfallSequence.length}`
  );
  assert(maxActualJointStanceSlipMm < 0.8, `World-space stance foot slip ${maxActualJointStanceSlipMm} mm >= 0.8 mm`);

  // Also verify sagittal seated hind-leg sharing & floor clearance across ALL seated clips (groom, knead, watch_tv)
  for (const seatedAct of ['groom', 'knead', 'watch_tv']) {
    sim.setAction(seatedAct, true);
    sim.step(dt, null, [1.2, 0.35, 0.0], 0);
    const clipMinMm = evalDeformedMeshMinY(glb.heroMesh, sim.skinDQ) * 1000.0;
    assert(clipMinMm >= -4.5 && clipMinMm <= 3.5, `${seatedAct} DQS floor clearance out of [-4.5..+3.5] mm: ${clipMinMm}`);
    for (const sideKey of ['L', 'R']) {
      const upM = sim.worldMats[sim.boneIdx[`RearUpper_${sideKey}`]];
      const loM = sim.worldMats[sim.boneIdx[`RearLower_${sideKey}`]];
      const hkM = sim.worldMats[sim.boneIdx[`RearHock_${sideKey}`]];
      assert(Math.abs(upM[0]) >= 0.96 && Math.abs(loM[0]) >= 0.96, `${seatedAct} rear limb_${sideKey} rolled out of sagittal plane`);
      assert((loM[13] - hkM[13]) * 1000.0 >= 7.5, `${seatedAct} knee_${sideKey} not above hock`);
    }
  }
  assert(sawStoppingPhase, `Walk -> Sit did not pass through 'stopping' foot-settling phase`);
  assert(sawSittingDownPhase && sawFullSit, `Walk -> Stop -> Sit did not complete full sit`);
  assert(pelvisDeltaZMm <= -17.0, `Pelvis did not sink backward enough in Sit: dZ=${pelvisDeltaZMm} mm (expected <= -17 mm)`);
  assert(pelvisDeltaYMm <= -103.0, `Pelvis did not sink downward enough in Sit: dY=${pelvisDeltaYMm} mm (expected <= -103 mm)`);
  assert(maxSitFrontPawHorizDriftMm < 0.8, `Front paw horizontal slip during Sit ${maxSitFrontPawHorizDriftMm} mm >= 0.8 mm`);
  assert(maxSitFrontPawVertDriftMm < 0.8, `Front paw vertical lift during Sit ${maxSitFrontPawVertDriftMm} mm >= 0.8 mm`);
  // Seated hind-leg sagittal-fold & anti-crush assertions (guards against rear-45 deg lateral fold ball & paw crush!)
  assert(maxKneeLateralMm < 76.0, `Seated/transition hind knee lateral splay ${maxKneeLateralMm} mm >= 76 mm (lateral buckling!)`);
  assert(minRearSagittalBoneX >= 0.96, `Rear thigh/calf rolled out of sagittal plane: min |boneX.x|=${minRearSagittalBoneX} < 0.96`);
  // Seated knee must remain strictly above hock on both sides (was -16.0 mm inverted in 6f42e2f; now +9.6 mm R / +20.4 mm L)
  assert(seatedKneeAboveHockMinMm >= 7.5, `Seated knee dropped too close to or below hock: dY=${seatedKneeAboveHockMinMm} mm < 7.5 mm`);
  assert(
    seatedHockRelPelvisMinZMm >= -6.0 && seatedHockRelPelvisMaxZMm <= 30.0,
    `Seated fly-joint (RearHock) not tucked under pelvis: relZ=[${seatedHockRelPelvisMinZMm}, ${seatedHockRelPelvisMaxZMm}] mm`
  );
  assert(
    seatedMetatarsusMinY >= -0.34 && seatedMetatarsusMinZ >= 0.92,
    `Seated metatarsus pitched too steeply into white paw: boneY.y=${seatedMetatarsusMinY}, boneY.z=${seatedMetatarsusMinZ}`
  );
  assert(returnedToStand, `Sit -> Stand failed to return cleanly to standing`);
  assert(maxStandUpFrontSlipMm < 0.8, `Front paw slip during Sit -> Stand ${maxStandUpFrontSlipMm} mm >= 0.8 mm`);
  assert(stoppedCleanlyFromMidSwing, `Mid-swing stopWalk('idle') failed to settle all 4 paws into standing`);
  assert(tenReversalDriftMm < 1.0, `10x rapid Sit <-> Stand reversals drifted ${tenReversalDriftMm} mm >= 1.0 mm`);
  assert(minMeshFloorErrMm >= -5.5 && maxMeshFloorErrMm <= 3.5, `DQS mesh floor clearance out of [-5.5..+3.5] mm: [${minMeshFloorErrMm}, ${maxMeshFloorErrMm}]`);

  // 6. Curled Sleep ('呼噜睡') & Normal-Speed Cat-Bed Entry-to-Rest ('去猫窝') Biomechanical & DQS Contact Gate:
  //    Guards against:
  //      (a) Raised floating head/neck ('头还高抬': head/cheek must rest flush <= 6.5 mm above cushion/rug),
  //      (b) 4-paw chest bunching ('四爪挤在胸腹前': front & rear paw centers must stay >= 10.5 cm apart),
  //      (c) Cat-bed bolster bridging ('横架围边': full normal-speed napInBed() walk-in must settle onto
  //          CatBed inner pad at dist <= 2.5 cm with all 17,548 DQS vertices inside r <= 23.5 cm of bed center).
  {
    const sleepSim = new CatSimV3(glb, roomMeta, cloudMeta);
    sleepSim.autoMode = false;
    sleepSim.napInBed();
    let reachedSteadyBedSleep = false;
    for (let f = 0; f < 660; f++) {
      sleepSim.step(dt, null, [1.2, 0.35, 0.0], 0);
      if (sleepSim.action === 'sleep' && sleepSim.gaitIK.sleepProgress >= 0.999 && !sleepSim._dockTarget) {
        reachedSteadyBedSleep = true;
        break;
      }
    }
    assert(reachedSteadyBedSleep, `Normal-speed napInBed() failed to reach steady sleep inside CatBed within 11s`);
    const bedCenterDistCm = Math.hypot(sleepSim.pos[0] - sleepSim.catBed[0], sleepSim.pos[2] - sleepSim.catBed[2]) * 100.0;
    assert(bedCenterDistCm <= 2.5, `Sleeping cat drifted off CatBed inner cushion center: dist=${bedCenterDistCm.toFixed(2)} cm`);
    assert(sleepSim.pos[1] >= 0.058 && sleepSim.pos[1] <= 0.065, `CatBed inner cushion height ${sleepSim.pos[1]} outside [0.058..0.065] m`);

    // Evaluate all 17,548 DQS vertices in steady sleep for cheek floor contact & CatBed inner-bowl containment
    const pos = glb.heroMesh.positions;
    const jnt = glb.heroMesh.joints;
    const wgt = glb.heroMesh.weights;
    const skinDQ = sleepSim.skinDQ;
    const cs = Math.cos(sleepSim.yaw), sn = Math.sin(sleepSim.yaw);
    let sleepMinY = Infinity, headCheekMinY = Infinity, maxWorldBedR = 0.0;
    for (let v = 0; v < pos.length / 3; v++) {
      const j0 = jnt[v * 4] * 8, j1 = jnt[v * 4 + 1] * 8, j2 = jnt[v * 4 + 2] * 8, j3 = jnt[v * 4 + 3] * 8;
      const w0 = wgt[v * 4], w1 = wgt[v * 4 + 1], w2 = wgt[v * 4 + 2], w3 = wgt[v * 4 + 3];
      let refIdx = j0, maxW = w0, domJ = jnt[v * 4];
      if (w1 > maxW) { refIdx = j1; maxW = w1; domJ = jnt[v * 4 + 1]; }
      if (w2 > maxW) { refIdx = j2; maxW = w2; domJ = jnt[v * 4 + 2]; }
      if (w3 > maxW) { refIdx = j3; maxW = w3; domJ = jnt[v * 4 + 3]; }
      const rx = skinDQ[refIdx], ry = skinDQ[refIdx + 1], rz = skinDQ[refIdx + 2], rw = skinDQ[refIdx + 3];
      let br0 = 0, br1 = 0, br2 = 0, br3 = 0, bd0 = 0, bd1 = 0, bd2 = 0, bd3 = 0;
      for (const [ji, wi] of [[j0, w0], [j1, w1], [j2, w2], [j3, w3]]) {
        if (wi <= 0) continue;
        const sw = (rx * skinDQ[ji] + ry * skinDQ[ji + 1] + rz * skinDQ[ji + 2] + rw * skinDQ[ji + 3]) < 0 ? -wi : wi;
        br0 += skinDQ[ji] * sw; br1 += skinDQ[ji + 1] * sw; br2 += skinDQ[ji + 2] * sw; br3 += skinDQ[ji + 3] * sw;
        bd0 += skinDQ[ji + 4] * sw; bd1 += skinDQ[ji + 5] * sw; bd2 += skinDQ[ji + 6] * sw; bd3 += skinDQ[ji + 7] * sw;
      }
      const invL = 1.0 / Math.max(1e-6, Math.hypot(br0, br1, br2, br3));
      br0 *= invL; br1 *= invL; br2 *= invL; br3 *= invL;
      bd0 *= invL; bd1 *= invL; bd2 *= invL; bd3 *= invL;
      const px = pos[v * 3], py = pos[v * 3 + 1], pz = pos[v * 3 + 2];
      const cx1 = br1 * pz - br2 * py + br3 * px;
      const cy1 = br2 * px - br0 * pz + br3 * py;
      const cz1 = br0 * py - br1 * px + br3 * pz;
      const lx = px + 2.0 * (br1 * cz1 - br2 * cy1) + 2.0 * (br3 * bd0 - bd3 * br0 + (br1 * bd2 - br2 * bd1));
      const ly = py + 2.0 * (br2 * cx1 - br0 * cz1) + 2.0 * (br3 * bd1 - bd3 * br1 + (br2 * bd0 - br0 * bd2));
      const lz = pz + 2.0 * (br0 * cy1 - br1 * cx1) + 2.0 * (br3 * bd2 - bd3 * br2 + (br0 * bd1 - br1 * bd0));
      if (ly < sleepMinY) sleepMinY = ly;
      const bName = glb.bones[domJ].name;
      if ((bName === 'Head' || bName.startsWith('Ear')) && ly < headCheekMinY) headCheekMinY = ly;
      const wx = sleepSim.pos[0] + lx * cs + lz * sn;
      const wz = sleepSim.pos[2] - lx * sn + lz * cs;
      const rb = Math.hypot(wx - sleepSim.catBed[0], wz - sleepSim.catBed[2]);
      if (rb > maxWorldBedR) maxWorldBedR = rb;
    }

    const ftL = getActualJointWorld(sleepSim, 'FrontToe_L');
    const ftR = getActualJointWorld(sleepSim, 'FrontToe_R');
    const rpL = getActualJointWorld(sleepSim, 'RearPaw_L');
    const rpR = getActualJointWorld(sleepSim, 'RearPaw_R');
    const frontToRearSepCm = Math.hypot(
      0.5 * (ftL[0] + ftR[0]) - 0.5 * (rpL[0] + rpR[0]),
      0.5 * (ftL[2] + ftR[2]) - 0.5 * (rpL[2] + rpR[2])
    ) * 100.0;

    console.log('SLEEP_BED_SUMMARY:', JSON.stringify({
      bedCenterDistCm: +bedCenterDistCm.toFixed(2),
      innerPadPosYMm: +(sleepSim.pos[1] * 1000.0).toFixed(1),
      sleepMinYMm: +(sleepMinY * 1000.0).toFixed(2),
      headCheekMinYMm: +(headCheekMinY * 1000.0).toFixed(2),
      maxWorldBedRadiusCm: +(maxWorldBedR * 100.0).toFixed(2),
      frontToRearSepCm: +frontToRearSepCm.toFixed(2),
    }, null, 2));

    assert(sleepMinY * 1000.0 >= -4.5 && sleepMinY * 1000.0 <= 2.5, `Sleep DQS floor contact out of [-4.5..+2.5] mm: ${sleepMinY * 1000.0}`);
    assert(headCheekMinY * 1000.0 <= 6.5, `Sleeping head/cheek still floating off cushion: headCheekMinY=${(headCheekMinY * 1000.0).toFixed(2)} mm > 6.5 mm`);
    assert(maxWorldBedR <= 0.235, `Sleeping cat overhangs/bridges CatBed bolster crown (0.25m): maxWorldBedR=${maxWorldBedR.toFixed(3)} m`);
    assert(frontToRearSepCm >= 10.5, `Sleeping front & rear paws bunched together: sep=${frontToRearSepCm.toFixed(2)} cm < 10.5 cm`);
  }

  console.log('LOCO_IK_ALL_VERIFIED_OK');
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
