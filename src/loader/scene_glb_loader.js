// Multi-Mesh, Multi-Material glTF 2.0 / GLB Loader v3.0 for WebGPU
// Supports: node hierarchy transforms, multiple primitives/materials, BaseColor/Normal/MR/Emissive textures,
// alphaMode ('MASK' | 'BLEND' | 'OPAQUE'), skinning (JOINTS_0, WEIGHTS_0, inverseBindMatrices),
// AND full glTF AnimationClips (LINEAR / STEP / CUBICSPLINE translation, rotation, scale channels)!

const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

function m4Identity() {
  return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
}

function m4Mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    const b0 = b[c*4], b1 = b[c*4+1], b2 = b[c*4+2], b3 = b[c*4+3];
    o[c*4+0] = a[0]*b0 + a[4]*b1 + a[8]*b2  + a[12]*b3;
    o[c*4+1] = a[1]*b0 + a[5]*b1 + a[9]*b2  + a[13]*b3;
    o[c*4+2] = a[2]*b0 + a[6]*b1 + a[10]*b2 + a[14]*b3;
    o[c*4+3] = a[3]*b0 + a[7]*b1 + a[11]*b2 + a[15]*b3;
  }
  return o;
}

function m4FromNode(n) {
  if (n.matrix) return new Float32Array(n.matrix);
  const t = n.translation || [0, 0, 0];
  const q = n.rotation || [0, 0, 0, 1];
  const s = n.scale || [1, 1, 1];
  const [x, y, z, w] = q;
  const x2 = x+x, y2 = y+y, z2 = z+z;
  const xx = x*x2, xy = x*y2, xz = x*z2, yy = y*y2, yz = y*z2, zz = z*z2;
  const wx = w*x2, wy = w*y2, wz = w*z2;
  return new Float32Array([
    (1-(yy+zz))*s[0], (xy+wz)*s[0], (xz-wy)*s[0], 0,
    (xy-wz)*s[1], (1-(xx+zz))*s[1], (yz+wx)*s[1], 0,
    (xz+wy)*s[2], (yz-wx)*s[2], (1-(xx+yy))*s[2], 0,
    t[0], t[1], t[2], 1,
  ]);
}

function readAcc(gltf, bin, idx) {
  const acc = gltf.accessors[idx];
  const bv = gltf.bufferViews[acc.bufferView];
  const Ctor = COMP[acc.componentType];
  const nc = NCOMP[acc.type];
  const eb = Ctor.BYTES_PER_ELEMENT;
  const stride = bv.byteStride || nc * eb;
  const start = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  if (stride === nc * eb) return new Ctor(bin.slice(start, start + acc.count * nc * eb));
  const out = new Ctor(acc.count * nc);
  const dv = new DataView(bin, bv.byteOffset || 0, bv.byteLength);
  const off0 = acc.byteOffset || 0;
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < nc; c++) {
      const o = off0 + i * stride + c * eb;
      if (acc.componentType === 5126) out[i*nc+c] = dv.getFloat32(o, true);
      else if (acc.componentType === 5125) out[i*nc+c] = dv.getUint32(o, true);
      else if (acc.componentType === 5123) out[i*nc+c] = dv.getUint16(o, true);
      else if (acc.componentType === 5121) out[i*nc+c] = dv.getUint8(o);
      else if (acc.componentType === 5122) out[i*nc+c] = dv.getInt16(o, true);
      else out[i*nc+c] = dv.getInt8(o);
    }
  }
  return out;
}

export async function loadSceneGLB(url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`GLB fetch ${url}: ${resp.status}`);
  const buf = await resp.arrayBuffer();
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546C67) throw new Error(`Bad GLB magic: ${url}`);
  const total = dv.getUint32(8, true);
  let off = 12, gltf = null, bin = null;
  while (off < total) {
    const cl = dv.getUint32(off, true);
    const ct = dv.getUint32(off + 4, true);
    off += 8;
    if (ct === 0x4E4F534A) gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, off, cl)));
    else if (ct === 0x004E4942) bin = buf.slice(off, off + cl);
    off += cl;
  }

  const images = await Promise.all((gltf.images || []).map(async (im) => {
    if (im.bufferView === undefined) return null;
    const bv = gltf.bufferViews[im.bufferView];
    const slice = bin.slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    try {
      return await createImageBitmap(new Blob([slice], { type: im.mimeType || 'image/jpeg' }), { colorSpaceConversion: 'none' });
    } catch { return null; }
  }));

  const texSource = (ref) => {
    if (!ref) return null;
    const t = gltf.textures && gltf.textures[ref.index];
    return t && images[t.source] ? images[t.source] : null;
  };

  const materials = (gltf.materials || []).map((mt) => {
    const pbr = mt.pbrMetallicRoughness || {};
    return {
      name: mt.name || '',
      baseColorFactor: pbr.baseColorFactor || [1, 1, 1, 1],
      metallicFactor: pbr.metallicFactor !== undefined ? pbr.metallicFactor : 0.0,
      roughnessFactor: pbr.roughnessFactor !== undefined ? pbr.roughnessFactor : 0.78,
      emissiveFactor: mt.emissiveFactor || [0, 0, 0],
      alphaMode: mt.alphaMode || 'OPAQUE',
      alphaCutoff: mt.alphaCutoff !== undefined ? mt.alphaCutoff : 0.5,
      doubleSided: !!mt.doubleSided,
      baseColorImage: texSource(pbr.baseColorTexture),
      mrImage: texSource(pbr.metallicRoughnessTexture),
      normalImage: texSource(mt.normalTexture),
    };
  });

  const nodes = gltf.nodes || [];
  const worldMats = new Array(nodes.length);
  const visited = new Set();
  function visit(ni, parentM) {
    visited.add(ni);
    const n = nodes[ni];
    const m = m4Mul(parentM, m4FromNode(n));
    worldMats[ni] = m;
    for (const c of (n.children || [])) visit(c, m);
  }
  const scene = gltf.scenes ? gltf.scenes[gltf.scene || 0] : { nodes: nodes.map((_, i) => i) };
  for (const r of (scene.nodes || [])) visit(r, m4Identity());
  for (let i = 0; i < nodes.length; i++) if (!visited.has(i)) visit(i, m4Identity());

  const parts = [];
  for (let ni = 0; ni < nodes.length; ni++) {
    const n = nodes[ni];
    if (n.mesh === undefined) continue;
    const mesh = gltf.meshes[n.mesh];
    const mw = worldMats[ni];
    for (const prim of mesh.primitives) {
      const a = prim.attributes;
      if (a.POSITION === undefined) continue;
      const pos = readAcc(gltf, bin, a.POSITION);
      const nrm = a.NORMAL !== undefined ? readAcc(gltf, bin, a.NORMAL) : new Float32Array(pos.length);
      const uv = a.TEXCOORD_0 !== undefined ? readAcc(gltf, bin, a.TEXCOORD_0) : new Float32Array((pos.length / 3) * 2);
      const idx = prim.indices !== undefined
        ? (() => { const r = readAcc(gltf, bin, prim.indices); return r instanceof Uint32Array ? r : new Uint32Array(r); })()
        : Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);

      const hasSkin = (n.skin !== undefined && a.JOINTS_0 !== undefined && a.WEIGHTS_0 !== undefined);
      let joints = null, weights = null;
      if (hasSkin) {
        const rj = readAcc(gltf, bin, a.JOINTS_0);
        joints = new Uint32Array(rj.length);
        for (let i = 0; i < rj.length; i++) joints[i] = rj[i];
        const rw = readAcc(gltf, bin, a.WEIGHTS_0);
        weights = new Float32Array(rw.length);
        const div = rw instanceof Uint8Array ? 255 : (rw instanceof Uint16Array ? 65535 : 1);
        for (let i = 0; i < rw.length; i++) weights[i] = rw[i] / div;
        for (let v = 0; v < weights.length; v += 4) {
          const s = weights[v] + weights[v+1] + weights[v+2] + weights[v+3];
          if (s > 1e-5) { const inv = 1/s; weights[v]*=inv; weights[v+1]*=inv; weights[v+2]*=inv; weights[v+3]*=inv; }
          else weights[v] = 1;
        }
      }

      parts.push({
        name: n.name || mesh.name || `part_${parts.length}`,
        meshName: mesh.name || '',
        worldMatrix: mw,
        positions: pos,
        normals: nrm,
        uvs: uv,
        indices: idx,
        hasSkin,
        joints,
        weights,
        material: materials[prim.material || 0] || {
          name: 'default', baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.75,
          emissiveFactor: [0, 0, 0], alphaMode: 'OPAQUE', alphaCutoff: 0.5, doubleSided: false,
          baseColorImage: null, mrImage: null, normalImage: null,
        },
      });
    }
  }

  let bones = [], boneNameToIdx = {}, ibm = new Float32Array(16), n2j = new Map();
  ibm[0] = ibm[5] = ibm[10] = ibm[15] = 1;
  if (gltf.skins && gltf.skins[0]) {
    const sk = gltf.skins[0];
    const parentOf = new Int32Array(nodes.length).fill(-1);
    nodes.forEach((nd, i) => (nd.children || []).forEach((c) => { parentOf[c] = i; }));
    sk.joints.forEach((ni, ji) => n2j.set(ni, ji));
    ibm = readAcc(gltf, bin, sk.inverseBindMatrices);
    bones = sk.joints.map((ni, ji) => {
      const nd = nodes[ni];
      const nm = nd.name || `joint_${ji}`;
      boneNameToIdx[nm] = ji;
      return {
        index: ji,
        nodeIndex: ni,
        name: nm,
        parent: n2j.has(parentOf[ni]) ? n2j.get(parentOf[ni]) : -1,
        translation: nd.translation ? new Float32Array(nd.translation) : new Float32Array([0, 0, 0]),
        rotation: nd.rotation ? new Float32Array(nd.rotation) : new Float32Array([0, 0, 0, 1]),
        scale: nd.scale ? new Float32Array(nd.scale) : new Float32Array([1, 1, 1]),
      };
    });
  }

  // Parse glTF 2.0 AnimationClips mapped directly onto skin bone indices!
  const clips = {};
  const clipList = [];
  for (const anim of (gltf.animations || [])) {
    const rawName = anim.name || `clip_${clipList.length}`;
    // Strip optional Blender armature suffix like "idle_CatRig" or "CatRig|idle"
    const cleanName = rawName.split('|').pop().split('_CatRig')[0].toLowerCase();
    let duration = 0;
    const channels = [];
    for (const ch of (anim.channels || [])) {
      const tgtNode = ch.target && ch.target.node;
      const path = ch.target && ch.target.path;
      if (tgtNode === undefined || !path || !n2j.has(tgtNode)) continue;
      if (path !== 'translation' && path !== 'rotation' && path !== 'scale') continue;
      const samp = anim.samplers[ch.sampler];
      const times = readAcc(gltf, bin, samp.input);
      const values = readAcc(gltf, bin, samp.output);
      const interp = samp.interpolation || 'LINEAR';
      if (times.length > 0) duration = Math.max(duration, times[times.length - 1]);
      channels.push({
        boneIndex: n2j.get(tgtNode),
        boneName: bones[n2j.get(tgtNode)].name,
        path,
        interp,
        times,
        values,
        compCount: path === 'rotation' ? 4 : 3,
      });
    }
    const clip = { name: cleanName, rawName, duration: Math.max(duration, 0.001), channels };
    clips[cleanName] = clip;
    clipList.push(clip);
  }

  return { parts, bones, boneNameToIdx, inverseBindMatrices: ibm, materials, clips, clipList };
}
