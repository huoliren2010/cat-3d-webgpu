// Native WebGPU 3D Renderer for Hero Orange Tabby (橘猫)
// Pipelines:
//   1. shadowPass   (2048x2048 depth32float PCF directional shadow map)
//   2. furStepPass  (512x512 Ping-Pong RGBA8 persistent fur flow/ruffle/groom memory, LL-019 deadzone decay)
//   3. roomPass     (rgba16float HDR cozy living room + yarn ball + laser dot + soft contact AO)
//   4. catPass      (rgba16float HDR skinned base + 18-layer GPU-instanced volumetric shell fur + LL-016 backlit SSS)
//   5. postPass     (HDR warm bloom/halation -> ACES filmic -> optical-density grain -> sRGB)

import { buildLivingRoomGeo, buildSphereGeo } from './room_geo.js';

function perspective(fovyRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovyRad * 0.5);
  const nf = 1.0 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, far * nf, -1,
    0, 0, (far * near) * nf, 0,
  ]);
}

function ortho(l, r, b, t, n, f) {
  return new Float32Array([
    2 / (r - l), 0, 0, 0,
    0, 2 / (t - b), 0, 0,
    0, 0, 1 / (n - f), 0,
    (l + r) / (l - r), (b + t) / (b - t), n / (n - f), 1,
  ]);
}

function lookAt(eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

function matMul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4 + 0], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    o[c * 4 + 0] = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
    o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
    o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return o;
}

function matInvert(m) {
  // General 4x4 inverse (used strictly for CPU mouse raycasting)
  const inv = new Float32Array(16);
  inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
  inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
  inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
  inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
  inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
  inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
  inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
  inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
  inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
  inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
  inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
  inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
  inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
  inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
  inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
  inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
  let det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
  if (Math.abs(det) < 1e-8) return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  det = 1.0 / det;
  for (let i = 0; i < 16; i++) inv[i] *= det;
  return inv;
}

export class CatRenderer {
  constructor(canvas, device, context, format, glb, shaders) {
    this.canvas = canvas;
    this.device = device;
    this.ctx = context;
    this.format = format;
    this.glb = glb;
    this.shellCount = 22;
    this.frameIdx = 0;
    this.nightMix = 0.0;
    this.targetNight = 0.0;
    this.lastViewProj = new Float32Array(16);
    this.lastInvVP = new Float32Array(16);
    this.furPing = 0;
    this.furDecayAccum = 0;
    this.pendingFurBrush = { u: 0.5, v: 0.5, du: 0, dv: 0, active: 0, mode: 0, radius: 0.065, strength: 1.0, grain: 0 };

    this._initResources(shaders);
    this.resize(canvas.clientWidth || 1280, canvas.clientHeight || 720);
  }

  _uploadBitmapTex(bmp, format = 'rgba8unorm') {
    const tex = this.device.createTexture({
      size: [bmp.width, bmp.height],
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.device.queue.copyExternalImageToTexture({ source: bmp }, { texture: tex }, [bmp.width, bmp.height]);
    return tex;
  }

  _createSolidTex(rgba) {
    const tex = this.device.createTexture({
      size: [1, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.device.queue.writeTexture({ texture: tex }, new Uint8Array(rgba), { bytesPerRow: 4 }, [1, 1]);
    return tex;
  }

  _initResources(shaders) {
    const d = this.device;
    this.sampL = d.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    this.sampClamp = d.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.sampCmp = d.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' });

    // Upload Hero Cat buffers
    this.catVBuf = d.createBuffer({ size: this.glb.vertexBufferData.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(this.catVBuf, 0, this.glb.vertexBufferData);

    const idxBytes = this.glb.indices.byteLength;
    this.catIBuf = d.createBuffer({ size: idxBytes, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(this.catIBuf, 0, this.glb.indices);
    this.catIndexCount = this.glb.indices.length;

    const maxBones = Math.max(1, this.glb.bones.length);
    this.skinBuf = d.createBuffer({ size: maxBones * 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });

    // Textures (prefer explicit GLB embedded maps; fallback cleanly)
    this.tAlbedo = this.glb.baseColorImage ? this._uploadBitmapTex(this.glb.baseColorImage) : this._createSolidTex([230, 138, 52, 255]);
    this.tMR = this.glb.mrImage ? this._uploadBitmapTex(this.glb.mrImage) : this._createSolidTex([230, 185, 0, 255]);
    this.tNormal = this.glb.normalImage ? this._uploadBitmapTex(this.glb.normalImage) : this._createSolidTex([128, 128, 255, 255]);

    // 512x512 Ping-Pong Fur Groom/Ruffle Memory
    this.furTex = [0, 1].map(() => {
      const t = d.createTexture({
        size: [512, 512],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST,
      });
      const init = new Uint8Array(512 * 512 * 4);
      for (let i = 0; i < init.length; i += 4) { init[i] = 128; init[i + 1] = 128; init[i + 2] = 0; init[i + 3] = 0; }
      d.queue.writeTexture({ texture: t }, init, { bytesPerRow: 512 * 4 }, [512, 512]);
      return t;
    });

    // 2048x2048 Shadow Map
    this.shadowTex = d.createTexture({
      size: [2048, 2048],
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });

    // Living Room & Yarn Ball vertex buffers
    const roomData = buildLivingRoomGeo();
    this.roomVBuf = d.createBuffer({ size: roomData.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(this.roomVBuf, 0, roomData);
    this.roomVertCount = roomData.length / 9;

    this.yarnBaseData = buildSphereGeo(0.055, 16, 24, 11);
    this.yarnWorkData = new Float32Array(this.yarnBaseData.length);
    this.yarnVBuf = d.createBuffer({ size: this.yarnBaseData.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(this.yarnVBuf, 0, this.yarnBaseData);
    this.yarnVertCount = this.yarnBaseData.length / 9;

    // Uniform Buffers
    this.shadowUBuf = d.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.furUBuf = d.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.catUBuf = d.createBuffer({ size: 320, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.roomUBuf = d.createBuffer({ size: 320, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.postUBuf = d.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

    // 1. Fur Step Pipeline
    const furMod = d.createShaderModule({ code: shaders.furStep });
    this.furPipe = d.createRenderPipeline({
      layout: 'auto',
      vertex: { module: furMod, entryPoint: 'vsMain' },
      fragment: { module: furMod, entryPoint: 'fsMain', targets: [{ format: 'rgba8unorm' }] },
      primitive: { topology: 'triangle-list' },
    });
    this.furBGs = [0, 1].map((idx) => d.createBindGroup({
      layout: this.furPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.sampClamp },
        { binding: 1, resource: this.furTex[idx].createView() },
        { binding: 2, resource: { buffer: this.furUBuf } },
      ],
    }));

    // 2. Shadow Pipeline
    const shMod = d.createShaderModule({ code: shaders.shadow });
    this.shadowCatPipe = d.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: shMod,
        entryPoint: 'vsCatShadow',
        buffers: [{
          arrayStride: 64,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x3' },
            { shaderLocation: 1, offset: 12, format: 'float32x3' },
            { shaderLocation: 2, offset: 24, format: 'float32x2' },
            { shaderLocation: 3, offset: 32, format: 'uint32x4' },
            { shaderLocation: 4, offset: 48, format: 'float32x4' },
          ],
        }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });
    this.shadowCatBG = d.createBindGroup({
      layout: this.shadowCatPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.shadowUBuf } },
        { binding: 1, resource: { buffer: this.skinBuf } },
      ],
    });

    // 3. Room Pipeline
    const roomMod = d.createShaderModule({ code: shaders.room });
    this.roomPipe = d.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: roomMod,
        entryPoint: 'vsRoom',
        buffers: [{
          arrayStride: 36,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x3' },
            { shaderLocation: 1, offset: 12, format: 'float32x3' },
            { shaderLocation: 2, offset: 24, format: 'float32x2' },
            { shaderLocation: 3, offset: 32, format: 'float32' },
          ],
        }],
      },
      fragment: { module: roomMod, entryPoint: 'fsRoom', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });
    this.roomBG = d.createBindGroup({
      layout: this.roomPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.roomUBuf } },
        { binding: 1, resource: this.sampCmp },
        { binding: 2, resource: this.shadowTex.createView() },
      ],
    });

    // 4. Hero Cat + Volumetric Shell Fur Pipeline
    const catMod = d.createShaderModule({ code: shaders.cat });
    this.catPipe = d.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: catMod,
        entryPoint: 'vsCat',
        buffers: [{
          arrayStride: 64,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x3' },
            { shaderLocation: 1, offset: 12, format: 'float32x3' },
            { shaderLocation: 2, offset: 24, format: 'float32x2' },
            { shaderLocation: 3, offset: 32, format: 'uint32x4' },
            { shaderLocation: 4, offset: 48, format: 'float32x4' },
          ],
        }],
      },
      fragment: { module: catMod, entryPoint: 'fsCat', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });

    // 5. Cinema Post Pipeline
    const postMod = d.createShaderModule({ code: shaders.post });
    this.postPipe = d.createRenderPipeline({
      layout: 'auto',
      vertex: { module: postMod, entryPoint: 'vsMain' },
      fragment: { module: postMod, entryPoint: 'fsMain', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list' },
    });
  }

  _rebuildCatBindGroups() {
    this.catBGs = [0, 1].map((idx) => this.device.createBindGroup({
      layout: this.catPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.catUBuf } },
        { binding: 1, resource: { buffer: this.skinBuf } },
        { binding: 2, resource: this.sampL },
        { binding: 3, resource: this.sampCmp },
        { binding: 4, resource: this.tAlbedo.createView() },
        { binding: 5, resource: this.tMR.createView() },
        { binding: 6, resource: this.tNormal.createView() },
        { binding: 7, resource: this.furTex[idx].createView() },
        { binding: 8, resource: this.shadowTex.createView() },
      ],
    }));
  }

  setExtraMRTexture(bmp) {
    this.tMR = this._uploadBitmapTex(bmp);
    this._rebuildCatBindGroups();
  }

  setExtraNormalTexture(bmp) {
    this.tNormal = this._uploadBitmapTex(bmp);
    this._rebuildCatBindGroups();
  }

  resize(cssW, cssH) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(2, Math.floor(cssW * dpr));
    const h = Math.max(2, Math.floor(cssH * dpr));
    if (this.width === w && this.height === h && this.hdrTex) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;

    if (this.hdrTex) this.hdrTex.destroy();
    if (this.depthTex) this.depthTex.destroy();
    this.hdrTex = this.device.createTexture({
      size: [w, h],
      format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.depthTex = this.device.createTexture({
      size: [w, h],
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.postBG = this.device.createBindGroup({
      layout: this.postPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.sampClamp },
        { binding: 1, resource: this.hdrTex.createView() },
        { binding: 2, resource: { buffer: this.postUBuf } },
      ],
    });
    if (!this.catBGs) this._rebuildCatBindGroups();
  }

  applyFurBrush(u, v, du, dv, mode, radius = 0.08, strength = 0.9, grain = 0) {
    this.pendingFurBrush = { u, v, du, dv, active: 1, mode, radius, strength, grain };
  }

  resetFur() {
    this.pendingFurBrush = { u: 0.5, v: 0.5, du: 0, dv: 0, active: 0, mode: 3, radius: 1, strength: 1, grain: 0 };
  }

  screenRay(ndcX, ndcY) {
    const inv = this.lastInvVP;
    const unproj = (z) => {
      const x = inv[0] * ndcX + inv[4] * ndcY + inv[8] * z + inv[12];
      const y = inv[1] * ndcX + inv[5] * ndcY + inv[9] * z + inv[13];
      const zz = inv[2] * ndcX + inv[6] * ndcY + inv[10] * z + inv[14];
      const w = inv[3] * ndcX + inv[7] * ndcY + inv[11] * z + inv[15];
      return [x / w, y / w, zz / w];
    };
    const p0 = unproj(0.0);
    const p1 = unproj(1.0);
    let dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    return { origin: p0, dir: [dx / len, dy / len, dz / len] };
  }

  render(sim, camPos, camTarget, dt) {
    this.frameIdx++;
    this.nightMix += (this.targetNight - this.nightMix) * Math.min(1.0, dt * 4.2);

    const aspect = this.width / Math.max(1, this.height);
    const proj = perspective(Math.PI * 0.24, aspect, 0.05, 30.0);
    const view = lookAt(camPos, camTarget, [0, 1, 0]);
    const viewProj = matMul(proj, view);
    this.lastViewProj = viewProj;
    this.lastInvVP = matInvert(viewProj);

    const sunDir = [-0.72, 0.56, 0.40];
    const sLen = Math.hypot(...sunDir);
    const L = [sunDir[0] / sLen, sunDir[1] / sLen, sunDir[2] / sLen];
    const lightEye = [sim.pos[0] + L[0] * 3.5, 0.25 + L[1] * 3.5, sim.pos[2] + L[2] * 3.5];
    const lightVP = matMul(ortho(-1.8, 1.8, -1.8, 1.8, 0.5, 9.0), lookAt(lightEye, [sim.pos[0], 0.2, sim.pos[2]], [0, 1, 0]));

    const catWorld = sim.getCatWorldMatrix();
    const d = this.device;

    // Upload bone matrices
    d.queue.writeBuffer(this.skinBuf, 0, sim.skinData);

    // Update yarn ball world vertex positions (tiny 768-tri sphere)
    const yp = sim.yarn.pos;
    for (let i = 0; i < this.yarnBaseData.length; i += 9) {
      this.yarnWorkData[i + 0] = this.yarnBaseData[i + 0] + yp[0];
      this.yarnWorkData[i + 1] = this.yarnBaseData[i + 1] + yp[1];
      this.yarnWorkData[i + 2] = this.yarnBaseData[i + 2] + yp[2];
      this.yarnWorkData[i + 3] = this.yarnBaseData[i + 3];
      this.yarnWorkData[i + 4] = this.yarnBaseData[i + 4];
      this.yarnWorkData[i + 5] = this.yarnBaseData[i + 5];
      this.yarnWorkData[i + 6] = this.yarnBaseData[i + 6];
      this.yarnWorkData[i + 7] = this.yarnBaseData[i + 7];
      this.yarnWorkData[i + 8] = 11.0;
    }
    d.queue.writeBuffer(this.yarnVBuf, 0, this.yarnWorkData);

    // Shadow uniforms
    const shU = new Float32Array(32);
    shU.set(lightVP, 0); shU.set(catWorld, 16);
    d.queue.writeBuffer(this.shadowUBuf, 0, shU);

    // Fur Ping-Pong update
    this.furDecayAccum += dt;
    const doDecay = this.furDecayAccum >= 0.08 ? 1.0 : 0.0;
    if (doDecay > 0.5) this.furDecayAccum = 0.0;
    const b = this.pendingFurBrush;
    const runFur = (b.active > 0 || b.mode === 3 || doDecay > 0.5);
    const lampIntensity = 0.08 + this.nightMix * 1.95;

    // Shared Cat uniforms (80 floats = 320 bytes)
    const cU = new Float32Array(80);
    cU.set(viewProj, 0);
    cU.set(lightVP, 16);
    cU.set(catWorld, 32);
    cU.set([camPos[0], camPos[1], camPos[2], sim.time], 48);
    cU.set([L[0], L[1], L[2], this.nightMix], 52);
    cU.set([-1.35, 1.32, -1.25, lampIntensity], 56);
    cU.set([sim.touch.pos[0], sim.touch.pos[1], sim.touch.pos[2], sim.touch.strength], 60);
    cU.set([sim.touch.dir[0], sim.touch.dir[1], sim.touch.dir[2], sim.tool === 'comb' ? 1.0 : 0.0], 64);
    cU.set([this.shellCount, 0.0062, 0.65 + sim.purr * 0.55, sim.purr], 68);
    d.queue.writeBuffer(this.catUBuf, 0, cU);

    // Shared Room uniforms
    const rU = new Float32Array(80);
    rU.set(viewProj, 0);
    rU.set(lightVP, 16);
    rU.set(catWorld, 32);
    rU.set([camPos[0], camPos[1], camPos[2], sim.time], 48);
    rU.set([L[0], L[1], L[2], this.nightMix], 52);
    rU.set([-1.35, 1.32, -1.25, lampIntensity], 56);
    rU.set([sim.laser.pos[0], sim.laser.pos[1], sim.laser.pos[2], sim.laser.active ? 1.0 : 0.0], 60);
    rU.set([sim.touch.pos[0], sim.touch.pos[1], sim.touch.pos[2], sim.touch.strength], 64);
    rU.set([sim.pos[0], sim.pos[1], sim.pos[2], 0.28], 68);
    d.queue.writeBuffer(this.roomUBuf, 0, rU);

    // Post uniforms (balanced warm exposure: Day ~132 luma, Night ~62 cozy lamp pool!)
    const expo = 0.66 - this.nightMix * 0.02;
    d.queue.writeBuffer(this.postUBuf, 0, new Float32Array([
      expo, this.nightMix, this.frameIdx, 0.26 + this.nightMix * 0.24,
      this.width, this.height, 1.0 / this.width, 1.0 / this.height,
    ]));

    const enc = d.createCommandEncoder();

    // Pass 1: Fur Groom Ping-Pong
    if (runFur) {
      d.queue.writeBuffer(this.furUBuf, 0, new Float32Array([
        b.u, b.v, b.du, b.dv,
        b.radius, b.active, b.mode, doDecay,
        b.strength, dt, b.grain, 0.0,
      ]));
      const src = this.furPing;
      const dst = 1 - src;
      const fp = enc.beginRenderPass({
        colorAttachments: [{ view: this.furTex[dst].createView(), loadOp: 'load', storeOp: 'store' }],
      });
      fp.setPipeline(this.furPipe);
      fp.setBindGroup(0, this.furBGs[src]);
      fp.draw(3);
      fp.end();
      this.furPing = dst;
      this.pendingFurBrush.active = 0;
      if (this.pendingFurBrush.mode === 3) this.pendingFurBrush.mode = 0;
    }

    // Pass 2: Directional Shadow Map
    const sp = enc.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: { view: this.shadowTex.createView(), depthClearValue: 1.0, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    sp.setPipeline(this.shadowCatPipe);
    sp.setBindGroup(0, this.shadowCatBG);
    sp.setVertexBuffer(0, this.catVBuf);
    sp.setIndexBuffer(this.catIBuf, 'uint32');
    sp.drawIndexed(this.catIndexCount);
    sp.end();

    // Pass 3: Main Linear HDR Scene (Room + Yarn + Cat Base + 18 Volumetric Fur Shells)
    const hp = enc.beginRenderPass({
      colorAttachments: [{
        view: this.hdrTex.createView(),
        clearValue: { r: 0.04, g: 0.05, b: 0.08, a: 1.0 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
      depthStencilAttachment: { view: this.depthTex.createView(), depthClearValue: 1.0, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });

    hp.setPipeline(this.roomPipe);
    hp.setBindGroup(0, this.roomBG);
    hp.setVertexBuffer(0, this.roomVBuf);
    hp.draw(this.roomVertCount);
    hp.setVertexBuffer(0, this.yarnVBuf);
    hp.draw(this.yarnVertCount);

    hp.setPipeline(this.catPipe);
    hp.setBindGroup(0, this.catBGs[this.furPing]);
    hp.setVertexBuffer(0, this.catVBuf);
    hp.setIndexBuffer(this.catIBuf, 'uint32');
    hp.drawIndexed(this.catIndexCount, this.shellCount + 1);
    hp.end();

    // Pass 4: ACES Cinema Post-Processing -> Swapchain
    const swTex = this.ctx.getCurrentTexture();
    const pp = enc.beginRenderPass({
      colorAttachments: [{ view: swTex.createView(), loadOp: 'clear', storeOp: 'store' }],
    });
    pp.setPipeline(this.postPipe);
    pp.setBindGroup(0, this.postBG);
    pp.draw(3);
    pp.end();

    d.queue.submit([enc.finish()]);
  }
}
