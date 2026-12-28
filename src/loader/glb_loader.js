// Zero-dependency strict glTF 2.0 / GLB loader for WebGPU skinning + textures.
// Produces GPU-ready interleaved/flat typed arrays: positions, normals, uvs, joints (u8/u16x4), weights (f32x4), indices,
// plus bone hierarchy, inverseBindMatrices, and decoded ImageBitmaps.

const COMP_TYPE = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
};
const NUM_COMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

function readAccessor(gltf, binBuffer, accIdx) {
  const acc = gltf.accessors[accIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const Ctor = COMP_TYPE[acc.componentType];
  const nComp = NUM_COMP[acc.type];
  const elemBytes = Ctor.BYTES_PER_ELEMENT;
  const stride = bv.byteStride || (nComp * elemBytes);
  const start = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const count = acc.count;

  if (stride === nComp * elemBytes) {
    return new Ctor(binBuffer.slice(start, start + count * nComp * elemBytes));
  }
  const out = new Ctor(count * nComp);
  const srcView = new DataView(binBuffer, bv.byteOffset || 0, bv.byteLength);
  const off0 = acc.byteOffset || 0;
  for (let i = 0; i < count; i++) {
    const base = off0 + i * stride;
    for (let c = 0; c < nComp; c++) {
      const o = base + c * elemBytes;
      if (acc.componentType === 5126) out[i * nComp + c] = srcView.getFloat32(o, true);
      else if (acc.componentType === 5125) out[i * nComp + c] = srcView.getUint32(o, true);
      else if (acc.componentType === 5123) out[i * nComp + c] = srcView.getUint16(o, true);
      else if (acc.componentType === 5121) out[i * nComp + c] = srcView.getUint8(o);
      else if (acc.componentType === 5122) out[i * nComp + c] = srcView.getInt16(o, true);
      else out[i * nComp + c] = srcView.getInt8(o);
    }
  }
  return out;
}

export async function loadGLB(url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed to fetch GLB ${url}: ${resp.status}`);
  const buf = await resp.arrayBuffer();
  const dv = new DataView(buf);
  const magic = dv.getUint32(0, true);
  if (magic !== 0x46546C67) throw new Error(`Invalid GLB magic in ${url}`);

  let offset = 12;
  let gltf = null;
  let binBuffer = null;
  const totalLen = dv.getUint32(8, true);
  while (offset < totalLen) {
    const chunkLen = dv.getUint32(offset, true);
    const chunkType = dv.getUint32(offset + 4, true);
    offset += 8;
    if (chunkType === 0x4E4F534A) {
      gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, offset, chunkLen)));
    } else if (chunkType === 0x004E4942) {
      binBuffer = buf.slice(offset, offset + chunkLen);
    }
    offset += chunkLen;
  }
  if (!gltf || !binBuffer) throw new Error(`Incomplete GLB chunks in ${url}`);

  // Pick first mesh primitive
  const mesh = gltf.meshes[0];
  const prim = mesh.primitives[0];
  const attrs = prim.attributes;

  const positions = readAccessor(gltf, binBuffer, attrs.POSITION);
  const normals = attrs.NORMAL !== undefined ? readAccessor(gltf, binBuffer, attrs.NORMAL) : new Float32Array(positions.length);
  const uvs = attrs.TEXCOORD_0 !== undefined ? readAccessor(gltf, binBuffer, attrs.TEXCOORD_0) : new Float32Array((positions.length / 3) * 2);

  let joints = new Uint16Array((positions.length / 3) * 4);
  let weights = new Float32Array((positions.length / 3) * 4);
  if (attrs.JOINTS_0 !== undefined) {
    const rawJ = readAccessor(gltf, binBuffer, attrs.JOINTS_0);
    for (let i = 0; i < joints.length; i++) joints[i] = rawJ[i];
  }
  if (attrs.WEIGHTS_0 !== undefined) {
    const rawW = readAccessor(gltf, binBuffer, attrs.WEIGHTS_0);
    const acc = gltf.accessors[attrs.WEIGHTS_0];
    if (rawW instanceof Uint8Array) {
      for (let i = 0; i < weights.length; i++) weights[i] = rawW[i] / 255.0;
    } else if (rawW instanceof Uint16Array) {
      for (let i = 0; i < weights.length; i++) weights[i] = rawW[i] / 65535.0;
    } else {
      weights = rawW;
    }
    // Re-normalize weights per vertex defensively
    for (let v = 0; v < weights.length; v += 4) {
      const s = weights[v] + weights[v + 1] + weights[v + 2] + weights[v + 3];
      if (s > 1e-5) {
        const inv = 1.0 / s;
        weights[v] *= inv; weights[v + 1] *= inv; weights[v + 2] *= inv; weights[v + 3] *= inv;
      } else {
        weights[v] = 1.0;
      }
    }
  } else {
    for (let v = 0; v < weights.length; v += 4) weights[v] = 1.0;
  }

  let indices;
  if (prim.indices !== undefined) {
    const rawIdx = readAccessor(gltf, binBuffer, prim.indices);
    indices = rawIdx instanceof Uint32Array ? rawIdx : new Uint32Array(rawIdx);
  } else {
    const vc = positions.length / 3;
    indices = new Uint32Array(vc);
    for (let i = 0; i < vc; i++) indices[i] = i;
  }

  // Extract skin & bone hierarchy
  const nodes = gltf.nodes || [];
  const parentOf = new Int32Array(nodes.length).fill(-1);
  for (let i = 0; i < nodes.length; i++) {
    for (const c of (nodes[i].children || [])) parentOf[c] = i;
  }

  const skin = (gltf.skins && gltf.skins[0]) || null;
  let bones = [];
  let boneNameToIdx = {};
  let inverseBindMatrices = new Float32Array(16);
  inverseBindMatrices[0] = inverseBindMatrices[5] = inverseBindMatrices[10] = inverseBindMatrices[15] = 1;

  if (skin) {
    const nodeToJoint = new Map();
    skin.joints.forEach((ni, ji) => nodeToJoint.set(ni, ji));
    inverseBindMatrices = readAccessor(gltf, binBuffer, skin.inverseBindMatrices);
    bones = skin.joints.map((ni, ji) => {
      const n = nodes[ni];
      const name = n.name || `joint_${ji}`;
      boneNameToIdx[name] = ji;
      const pNode = parentOf[ni];
      const parentJoint = nodeToJoint.has(pNode) ? nodeToJoint.get(pNode) : -1;
      return {
        index: ji,
        nodeIndex: ni,
        name,
        parent: parentJoint,
        translation: n.translation ? new Float32Array(n.translation) : new Float32Array([0, 0, 0]),
        rotation: n.rotation ? new Float32Array(n.rotation) : new Float32Array([0, 0, 0, 1]),
        scale: n.scale ? new Float32Array(n.scale) : new Float32Array([1, 1, 1]),
      };
    });
  }

  // Pack interleaved GPU vertex buffer: pos(3f) norm(3f) uv(2f) joints(4u32? pack as 4f or Uint32x4!) weights(4f)
  // Using 16 floats = 64 bytes/vert (joints stored as vec4<u32> cleanly via DataView!)
  const vCount = positions.length / 3;
  const vBuf = new ArrayBuffer(vCount * 64);
  const f32 = new Float32Array(vBuf);
  const u32 = new Uint32Array(vBuf);
  for (let i = 0; i < vCount; i++) {
    const o = i * 16;
    f32[o + 0] = positions[i * 3 + 0];
    f32[o + 1] = positions[i * 3 + 1];
    f32[o + 2] = positions[i * 3 + 2];
    f32[o + 3] = normals[i * 3 + 0];
    f32[o + 4] = normals[i * 3 + 1];
    f32[o + 5] = normals[i * 3 + 2];
    f32[o + 6] = uvs[i * 2 + 0];
    f32[o + 7] = uvs[i * 2 + 1];
    u32[o + 8]  = joints[i * 4 + 0];
    u32[o + 9]  = joints[i * 4 + 1];
    u32[o + 10] = joints[i * 4 + 2];
    u32[o + 11] = joints[i * 4 + 3];
    f32[o + 12] = weights[i * 4 + 0];
    f32[o + 13] = weights[i * 4 + 1];
    f32[o + 14] = weights[i * 4 + 2];
    f32[o + 15] = weights[i * 4 + 3];
  }

  // Extract textures (decoded ImageBitmaps)
  const images = [];
  for (const im of (gltf.images || [])) {
    if (im.bufferView !== undefined) {
      const bv = gltf.bufferViews[im.bufferView];
      const slice = binBuffer.slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
      const blob = new Blob([slice], { type: im.mimeType || 'image/jpeg' });
      const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
      images.push(bmp);
    } else {
      images.push(null);
    }
  }

  const mat = (gltf.materials && gltf.materials[prim.material || 0]) || {};
  const pbr = mat.pbrMetallicRoughness || {};
  const texIdx = (ref) => {
    if (!ref) return -1;
    const t = gltf.textures && gltf.textures[ref.index];
    return t ? t.source : -1;
  };

  return {
    vertexBufferData: vBuf,
    vertexCount: vCount,
    positions,
    normals,
    uvs,
    joints,
    weights,
    indices,
    bones,
    boneNameToIdx,
    inverseBindMatrices,
    images,
    baseColorImage: images[texIdx(pbr.baseColorTexture)] || null,
    mrImage: images[texIdx(pbr.metallicRoughnessTexture)] || null,
    normalImage: images[texIdx(mat.normalTexture)] || null,
  };
}
