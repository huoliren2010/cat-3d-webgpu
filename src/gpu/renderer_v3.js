// Native WebGPU v3.0 Photorealistic Renderer
// Features:
//  - Multi-mesh Poly Haven CC0 room + dynamic wound wool yarn ball (room_v3.wgsl)
//  - Cycles-calibrated 6-face ambient cubes + real equirectangular Day/Night reflections!
//  - 2048² 5×5 PCF shadow map (static room + dynamic yarn + skinned cat!)
//  - Opaque velvety undercoat + 28-layer soft alpha-blended volumetric fur shells (cat_v3.wgsl)
//  - Translucent ivory curved 3D whiskers (whisker_v3.wgsl) + fur-matched blinking eyelids (eyelid_v3.wgsl)
//  - 512² GPU Ping-Pong persistent fur memory FBO (fur_step_v3.wgsl, LL-019 sub-LSB deadzone!)
//  - Closed-form sunlit golden dust motes & warm purr sparks (particles_v3.wgsl)
//  - Dual-ring warm bloom + AgX / Kodak Portra shoulder + optical-density grain (post_v3.wgsl)

function m4Perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY * 0.5), nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, far * nf, -1, 0, 0, near * far * nf, 0]);
}
function m4Ortho(l, r, b, t, n, f) {
  return new Float32Array([
    2/(r-l), 0, 0, 0,
    0, 2/(t-b), 0, 0,
    0, 0, 1/(n-f), 0,
    -(r+l)/(r-l), -(t+b)/(t-b), n/(n-f), 1,
  ]);
}
function norm3(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0]/l, v[1]/l, v[2]/l]; }
function cross3(a, b) { return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]; }
function dot3(a, b) { return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]; }
function m4LookAt(eye, tgt, up) {
  const z = norm3([eye[0]-tgt[0], eye[1]-tgt[1], eye[2]-tgt[2]]);
  const x = norm3(cross3(up, z));
  const y = cross3(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -dot3(x, eye), -dot3(y, eye), -dot3(z, eye), 1,
  ]);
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
function m4Inv(m) {
  const inv = new Float32Array(16);
  inv[0] = m[5]*m[10]*m[15] - m[5]*m[11]*m[14] - m[9]*m[6]*m[15] + m[9]*m[7]*m[14] + m[13]*m[6]*m[11] - m[13]*m[7]*m[10];
  inv[4] = -m[4]*m[10]*m[15] + m[4]*m[11]*m[14] + m[8]*m[6]*m[15] - m[8]*m[7]*m[14] - m[12]*m[6]*m[11] + m[12]*m[7]*m[10];
  inv[8] = m[4]*m[9]*m[15] - m[4]*m[11]*m[13] - m[8]*m[5]*m[15] + m[8]*m[7]*m[13] + m[12]*m[5]*m[11] - m[12]*m[7]*m[9];
  inv[12] = -m[4]*m[9]*m[14] + m[4]*m[10]*m[13] + m[8]*m[5]*m[14] - m[8]*m[6]*m[13] - m[12]*m[5]*m[10] + m[12]*m[6]*m[9];
  inv[1] = -m[1]*m[10]*m[15] + m[1]*m[11]*m[14] + m[9]*m[2]*m[15] - m[9]*m[3]*m[14] - m[13]*m[2]*m[11] + m[13]*m[3]*m[10];
  inv[5] = m[0]*m[10]*m[15] - m[0]*m[11]*m[14] - m[8]*m[2]*m[15] + m[8]*m[3]*m[14] + m[12]*m[2]*m[11] - m[12]*m[3]*m[10];
  inv[9] = -m[0]*m[9]*m[15] + m[0]*m[11]*m[13] + m[8]*m[1]*m[15] - m[8]*m[3]*m[13] - m[12]*m[1]*m[11] + m[12]*m[3]*m[9];
  inv[13] = m[0]*m[9]*m[14] - m[0]*m[10]*m[13] - m[8]*m[1]*m[14] + m[8]*m[2]*m[13] + m[12]*m[1]*m[10] - m[12]*m[2]*m[9];
  inv[2] = m[1]*m[6]*m[15] - m[1]*m[7]*m[14] - m[5]*m[2]*m[15] + m[5]*m[3]*m[14] + m[13]*m[2]*m[7] - m[13]*m[3]*m[6];
  inv[6] = -m[0]*m[6]*m[15] + m[0]*m[7]*m[14] + m[4]*m[2]*m[15] - m[4]*m[3]*m[14] - m[12]*m[2]*m[7] + m[12]*m[3]*m[6];
  inv[10] = m[0]*m[5]*m[15] - m[0]*m[7]*m[13] - m[4]*m[1]*m[15] + m[4]*m[3]*m[13] + m[12]*m[1]*m[7] - m[12]*m[3]*m[5];
  inv[14] = -m[0]*m[5]*m[14] + m[0]*m[6]*m[13] + m[4]*m[1]*m[14] - m[4]*m[2]*m[13] - m[12]*m[1]*m[6] + m[12]*m[2]*m[5];
  inv[3] = -m[1]*m[6]*m[11] + m[1]*m[7]*m[10] + m[5]*m[2]*m[11] - m[5]*m[3]*m[10] - m[9]*m[2]*m[7] + m[9]*m[3]*m[6];
  inv[7] = m[0]*m[6]*m[11] - m[0]*m[7]*m[10] - m[4]*m[2]*m[11] + m[4]*m[3]*m[10] + m[8]*m[2]*m[7] - m[8]*m[3]*m[6];
  inv[11] = -m[0]*m[5]*m[11] + m[0]*m[7]*m[9] + m[4]*m[1]*m[11] - m[4]*m[3]*m[9] - m[8]*m[1]*m[7] + m[8]*m[3]*m[5];
  inv[15] = m[0]*m[5]*m[10] - m[0]*m[6]*m[9] - m[4]*m[1]*m[10] + m[4]*m[2]*m[9] + m[8]*m[1]*m[6] - m[8]*m[2]*m[5];
  let det = m[0]*inv[0] + m[1]*inv[4] + m[2]*inv[8] + m[3]*inv[12];
  if (Math.abs(det) < 1e-8) return new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
  det = 1 / det;
  for (let i = 0; i < 16; i++) inv[i] *= det;
  return inv;
}

function lerp3(a, b, t) {
  return [a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t, a[2]+(b[2]-a[2])*t];
}

function make1x1Tex(device, r, g, b, a = 255) {
  const tex = device.createTexture({
    size: [1, 1], format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture({ texture: tex }, new Uint8Array([r, g, b, a]), { bytesPerRow: 4 }, { width: 1, height: 1 });
  return tex;
}

function makeTexFromBitmap(device, bmp, fallbackRgba = [255, 255, 255, 255]) {
  if (!bmp) return make1x1Tex(device, fallbackRgba[0], fallbackRgba[1], fallbackRgba[2], fallbackRgba[3]);
  const tex = device.createTexture({
    size: [bmp.width, bmp.height], format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  device.queue.copyExternalImageToTexture({ source: bmp }, { texture: tex }, [bmp.width, bmp.height]);
  return tex;
}

const DEFAULT_DAY_PROBES = {
  xp: [0.46, 0.41, 0.36], xn: [0.30, 0.33, 0.39],
  yp: [0.44, 0.47, 0.54], yn: [0.28, 0.23, 0.19],
  zp: [0.52, 0.46, 0.39], zn: [0.26, 0.25, 0.27],
};
const DEFAULT_NIGHT_PROBES = {
  xp: [0.012, 0.018, 0.042], xn: [0.010, 0.014, 0.032],
  yp: [0.016, 0.024, 0.052], yn: [0.010, 0.008, 0.008],
  zp: [0.018, 0.026, 0.054], zn: [0.008, 0.012, 0.026],
};
const GOLDEN_PROBES = {
  xp: [0.58, 0.36, 0.22], xn: [0.22, 0.20, 0.28],
  yp: [0.38, 0.34, 0.42], yn: [0.24, 0.17, 0.12],
  zp: [0.56, 0.35, 0.20], zn: [0.20, 0.18, 0.24],
};

function normProbeFace(p, fallback) {
  if (Array.isArray(p) && p.length >= 3 && p.every(Number.isFinite)) return [p[0], p[1], p[2]];
  return fallback;
}

export class CatRendererV3 {
  constructor(canvas, device, ctx, swapFormat, catGlb, roomGlb, yarnGlb, shaders, assets = {}, cloudPropsGlb = null, treatGlb = null, renderOpts = {}) {
    this.canvas = canvas;
    this.device = device;
    this.ctx = ctx;
    this.swapFormat = swapFormat;
    this.frameIdx = 0;

    // Optional hardware WebGPU low-load resolution & shell scaling (?res=0.5 / ?low=1):
    // Keeps 100% hardware WebGPU shaders, CSS layout, DOM hitboxes & 1.0x simulation speed while reducing pixel fill!
    this.lowLoadMode = !!renderOpts.lowLoad;
    const initScale = Number.isFinite(renderOpts.renderScale) ? renderOpts.renderScale : (this.lowLoadMode ? 0.5 : 1.0);
    this.renderScale = Math.max(0.25, Math.min(2.0, initScale));
    this.shellOverride = Number.isFinite(renderOpts.shells) && renderOpts.shells >= 8
      ? Math.min(64, renderOpts.shells | 0)
      : (this.lowLoadMode ? 24 : null);

    // Mood: 0 = Sunlit Afternoon Day, 1 = Golden Hour Sunset, 2 = Cozy 2700K Midnight
    this.mood = 0;
    this.nightMix = 0.0;
    this.targetNight = 0.0;
    this.goldenMix = 0.0;
    this.targetGolden = 0.0;
    this.shellCount = this.shellOverride || 48;
    this.globalRuffle = 0.0;
    this.targetGlobalRuffle = 0.0;
    this.lastInvViewProj = new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
    this.pendingBrushes = [];

    const meta = assets.roomProbes || {};
    this.lampPosWorld = Array.isArray(meta.lampBulbPos) ? meta.lampBulbPos : [-1.70, 1.05, -1.18];
    this.sunDirDay = norm3(Array.isArray(meta.windowDir) ? meta.windowDir : [-0.92, 0.39, -0.10]);
    const rawDP = (meta.day && meta.day.ambientCube) || meta.dayProbes || meta.probesDay || {};
    const rawNP = (meta.night && meta.night.ambientCube) || meta.nightProbes || meta.probesNight || {};
    // Normalize probe brightness gently so white rug bounce doesn't blow out ACES/Portra shoulder
    const scaleProbe = (p, fb, tgtMean) => {
      const f = {
        xp: normProbeFace(p.xp || p['+X'], fb.xp),
        xn: normProbeFace(p.xn || p['-X'], fb.xn),
        yp: normProbeFace(p.yp || p['+Y'], fb.yp),
        yn: normProbeFace(p.yn || p['-Y'], fb.yn),
        zp: normProbeFace(p.zp || p['+Z'], fb.zp),
        zn: normProbeFace(p.zn || p['-Z'], fb.zn),
      };
      const vals = Object.values(f);
      const mean = vals.reduce((a, c) => a + (c[0]+c[1]+c[2])/3, 0) / 6;
      const sc = mean > 1e-4 ? Math.min(1.5, Math.max(0.18, tgtMean / mean)) : 1.0;
      for (const k of Object.keys(f)) f[k] = [f[k][0]*sc, f[k][1]*sc, f[k][2]*sc];
      return f;
    };
    this.dayProbes = scaleProbe(rawDP, DEFAULT_DAY_PROBES, 0.44);
    this.nightProbes = scaleProbe(rawNP, DEFAULT_NIGHT_PROBES, 0.012);

    // Samplers (sampFur uses U=clamp, V=repeat for seamless cylindrical catRestCylUV belly wrap!)
    this.sampLinear = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'clamp-to-edge' });
    this.sampFur = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'repeat' });
    this.sampRepeat = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    this.sampCmp = device.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' });

    // Environment reflections (real Cycles equirectangular Day/Night maps or soft fallback!)
    this.tEnvDay = makeTexFromBitmap(device, assets.envDayBmp, [195, 190, 178, 255]);
    this.tEnvNight = makeTexFromBitmap(device, assets.envNightBmp, [22, 28, 48, 255]);

    // Shadow depth map (2048² default, 1024² in ?low=1 low-load hardware WebGPU verification mode)
    this.shadowSize = Number.isFinite(renderOpts.shadowSize) ? (renderOpts.shadowSize | 0) : (this.lowLoadMode ? 1024 : 2048);
    this.shadowTex = device.createTexture({
      size: [this.shadowSize, this.shadowSize], format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.shadowView = this.shadowTex.createView();

    // 512² Ping-Pong Fur Memory FBO pair (RG=flow biased at 128/255, B=ruffle, A=groom)
    this.furSize = 512;
    this.furTex = [0, 1].map(() => device.createTexture({
      size: [this.furSize, this.furSize], format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST,
    }));
    const initFur = new Uint8Array(this.furSize * this.furSize * 4);
    for (let i = 0; i < initFur.length; i += 4) { initFur[i] = 128; initFur[i+1] = 128; initFur[i+2] = 0; initFur[i+3] = 0; }
    for (const tex of this.furTex) {
      device.queue.writeTexture({ texture: tex }, initFur, { bytesPerRow: this.furSize * 4 }, { width: this.furSize, height: this.furSize });
    }
    this.furViews = this.furTex.map((t) => t.createView());
    this.furCur = 0;

    // Shared Cat uniform buffer (384B), skinning storage, Room uniform buffer (352B), Particle (144B), Post (48B), FurStep (48B)
    this.catFrameData = new Float32Array(96);
    this.catFrameBuf = device.createBuffer({ size: 384, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.roomFrameData = new Float32Array(88);
    this.roomFrameBuf = device.createBuffer({ size: 352, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.particleData = new Float32Array(36);
    this.particleBuf = device.createBuffer({ size: 144, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.postData = new Float32Array(12);
    this.postBuf = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.furStepData = new Float32Array(12);
    this.furStepBuf = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

    const jointCount = Math.max(1, (catGlb.bones || []).length);
    this.skinBuf = device.createBuffer({ size: jointCount * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });

    // Upload Hero Cat, Whiskers & Eyelids parts separately!
    this.catBodyParts = [];
    this.catWhiskerParts = [];
    this.catEyelidParts = [];
    let bodyAlbBmp = null, bodyMrBmp = null;
    for (const part of catGlb.parts) {
      const nm = `${part.name} ${part.meshName} ${part.material.name}`.toLowerCase();
      const gpuPart = this._uploadSkinnedPart(part);
      if (nm.includes('whisker')) this.catWhiskerParts.push(gpuPart);
      else if (nm.includes('eyelid')) this.catEyelidParts.push(gpuPart);
      else {
        this.catBodyParts.push(gpuPart);
        if (!bodyAlbBmp && part.material.baseColorImage) bodyAlbBmp = part.material.baseColorImage;
        if (!bodyMrBmp && part.material.mrImage) bodyMrBmp = part.material.mrImage;
      }
    }
    this.tCatAlbedo = makeTexFromBitmap(device, assets.catAlbedoBmp || bodyAlbBmp, [230, 150, 82, 255]);
    this.tCatMR = makeTexFromBitmap(device, assets.catMrBmp || bodyMrBmp, [255, 192, 180, 255]);

    // Upload Room, Cloud-Cat Props (bowls, kibble, water, scratcher, front-wall TV) & dynamic Yarn/Treat meshes
    this.roomParts = roomGlb.parts.map((p) => this._uploadRoomPart(p, false));
    this.cloudParts = cloudPropsGlb ? cloudPropsGlb.parts.map((p) => this._uploadRoomPart(p, false)) : [];
    this.kibbleParts = this.cloudParts.filter((p) => p.isKibble);
    this.waterParts = this.cloudParts.filter((p) => p.emKind === 5.0);
    this.yarnParts = yarnGlb ? yarnGlb.parts.map((p) => this._uploadRoomPart(p, true)) : [];
    this.treatParts = treatGlb ? treatGlb.parts.map((p) => this._uploadRoomPart(p, true)) : [];
    this._lastKibble = -1;
    this._lastWater = -1;
    this._furAccumDt = 0;
    this.captureCallback = null;

    // Shadow uniform buffers (one per room/yarn part + one for cat!)
    this.shadowCatBuf = device.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

    // Create all shader modules & pipelines
    const mFurStep = device.createShaderModule({ code: shaders.furStep });
    const mShadow = device.createShaderModule({ code: shaders.shadow });
    const mCat = device.createShaderModule({ code: shaders.cat });
    const mWhisker = device.createShaderModule({ code: shaders.whisker });
    const mEyelid = device.createShaderModule({ code: shaders.eyelid });
    const mRoom = device.createShaderModule({ code: shaders.room });
    const mParticles = device.createShaderModule({ code: shaders.particles });
    const mPost = device.createShaderModule({ code: shaders.post });

    const skinnedLayout = [{
      arrayStride: 64, // pos(3f)+norm(3f)+uv(2f)+joints(4u)+weights(4f)
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 2, offset: 24, format: 'float32x2' },
        { shaderLocation: 3, offset: 32, format: 'uint32x4' },
        { shaderLocation: 4, offset: 48, format: 'float32x4' },
      ],
    }];
    const roomLayout = [{
      arrayStride: 32,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 2, offset: 24, format: 'float32x2' },
      ],
    }];
    const alphaBlend = {
      color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    };
    const additiveBlend = {
      color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
    };

    // 1. Fur Ping-Pong Compute-style fullscreen pass
    this.furPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mFurStep, entryPoint: 'vsMain' },
      fragment: { module: mFurStep, entryPoint: 'fsMain', targets: [{ format: 'rgba8unorm' }] },
      primitive: { topology: 'triangle-list' },
    });
    this.furBG = [0, 1].map((i) => device.createBindGroup({
      layout: this.furPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.sampFur },
        { binding: 1, resource: this.furViews[i] },
        { binding: 2, resource: { buffer: this.furStepBuf } },
      ],
    }));

    // 2. Shadow Pipelines (static + skinned)
    this.shStaticPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mShadow, entryPoint: 'vsStatic', buffers: [{ arrayStride: 32, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });
    this.shSkinPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mShadow, entryPoint: 'vsSkinned', buffers: skinnedLayout },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });
    this.shCatBG = device.createBindGroup({
      layout: this.shSkinPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.shadowCatBuf } },
        { binding: 1, resource: { buffer: this.skinBuf } },
      ],
    });
    for (const rp of [...this.roomParts, ...this.cloudParts, ...this.yarnParts, ...this.treatParts]) {
      rp.shBG = device.createBindGroup({
        layout: this.shStaticPipe.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: rp.shBuf } }],
      });
    }

    // 3. Room Pipelines (opaque + double-sided + translucent sheer curtain)
    this.roomOpaquePipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mRoom, entryPoint: 'vsRoom', buffers: roomLayout },
      fragment: { module: mRoom, entryPoint: 'fsRoom', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });
    this.roomBlendPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mRoom, entryPoint: 'vsRoom', buffers: roomLayout },
      fragment: { module: mRoom, entryPoint: 'fsRoom', targets: [{ format: 'rgba16float', blend: alphaBlend }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
    });
    this.roomFrameBG = device.createBindGroup({
      layout: this.roomOpaquePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.roomFrameBuf } },
        { binding: 1, resource: this.sampRepeat },
        { binding: 2, resource: this.sampCmp },
        { binding: 3, resource: this.shadowView },
        { binding: 4, resource: this.tEnvDay.createView() },
        { binding: 5, resource: this.tEnvNight.createView() },
      ],
    });
    this.roomBlendFrameBG = device.createBindGroup({
      layout: this.roomBlendPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.roomFrameBuf } },
        { binding: 1, resource: this.sampRepeat },
        { binding: 2, resource: this.sampCmp },
        { binding: 3, resource: this.shadowView },
        { binding: 4, resource: this.tEnvDay.createView() },
        { binding: 5, resource: this.tEnvNight.createView() },
      ],
    });
    for (const rp of [...this.roomParts, ...this.cloudParts, ...this.yarnParts, ...this.treatParts]) {
      const pipe = rp.isTranslucent ? this.roomBlendPipe : this.roomOpaquePipe;
      rp.matBG = device.createBindGroup({
        layout: pipe.getBindGroupLayout(1),
        entries: [
          { binding: 0, resource: { buffer: rp.matBuf } },
          { binding: 1, resource: rp.tBase.createView() },
          { binding: 2, resource: rp.tMR.createView() },
          { binding: 3, resource: rp.tNorm.createView() },
        ],
      });
    }

    // 4. Cat Base (opaque undercoat/eyes/nose) + Soft Volumetric Fur Shells (alpha-blended, depthWrite=false!)
    this.catBasePipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mCat, entryPoint: 'vsBase', buffers: skinnedLayout },
      fragment: { module: mCat, entryPoint: 'fsBase', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });
    this.catFurPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mCat, entryPoint: 'vsFurShell', buffers: skinnedLayout },
      fragment: { module: mCat, entryPoint: 'fsFur', targets: [{ format: 'rgba16float', blend: alphaBlend }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
    });
    this.catBaseBGs = [0, 1].map((i) => this._makeCatBG(this.catBasePipe, i));
    this.catFurBGs = [0, 1].map((i) => this._makeCatBG(this.catFurPipe, i));

    // 5. Whiskers & Eyelids
    this.whiskerPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mWhisker, entryPoint: 'vsWhisker', buffers: skinnedLayout },
      fragment: { module: mWhisker, entryPoint: 'fsWhisker', targets: [{ format: 'rgba16float', blend: alphaBlend }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
    });
    this.whiskerBG = device.createBindGroup({
      layout: this.whiskerPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.catFrameBuf } },
        { binding: 1, resource: { buffer: this.skinBuf } },
      ],
    });
    this.eyelidPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mEyelid, entryPoint: 'vsEyelid', buffers: skinnedLayout },
      fragment: { module: mEyelid, entryPoint: 'fsEyelid', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
    });
    this.eyelidBG = device.createBindGroup({
      layout: this.eyelidPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.catFrameBuf } },
        { binding: 1, resource: { buffer: this.skinBuf } },
        { binding: 2, resource: this.sampCmp },
        { binding: 3, resource: this.shadowView },
      ],
    });

    // 6. Sunlit Dust Motes & Cozy Purr Sparks
    this.particlePipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mParticles, entryPoint: 'vsParticle' },
      fragment: { module: mParticles, entryPoint: 'fsParticle', targets: [{ format: 'rgba16float', blend: additiveBlend }] },
      primitive: { topology: 'triangle-list' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less' },
    });
    this.particleBG = device.createBindGroup({
      layout: this.particlePipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.particleBuf } }],
    });

    // 7. Post-processing (Bloom/Halation + AgX/Portra + Grain + sRGB)
    this.postPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mPost, entryPoint: 'vsMain' },
      fragment: { module: mPost, entryPoint: 'fsMain', targets: [{ format: swapFormat }] },
      primitive: { topology: 'triangle-list' },
    });

    this.resize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
  }

  _makeCatBG(pipe, furIdx) {
    return this.device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.catFrameBuf } },
        { binding: 1, resource: { buffer: this.skinBuf } },
        { binding: 2, resource: this.sampLinear },
        { binding: 3, resource: this.sampCmp },
        { binding: 4, resource: this.tCatAlbedo.createView() },
        { binding: 5, resource: this.tCatMR.createView() },
        { binding: 6, resource: this.furViews[furIdx] },
        { binding: 7, resource: this.shadowView },
        { binding: 8, resource: this.tEnvDay.createView() },
        { binding: 9, resource: this.tEnvNight.createView() },
        { binding: 10, resource: this.sampFur },
      ],
    });
  }

  _uploadSkinnedPart(part) {
    const n = part.positions.length / 3;
    const raw = new ArrayBuffer(n * 64);
    const f32 = new Float32Array(raw);
    const u32 = new Uint32Array(raw);
    for (let i = 0; i < n; i++) {
      const o = i * 16;
      f32[o+0] = part.positions[i*3+0]; f32[o+1] = part.positions[i*3+1]; f32[o+2] = part.positions[i*3+2];
      f32[o+3] = part.normals[i*3+0];   f32[o+4] = part.normals[i*3+1];   f32[o+5] = part.normals[i*3+2];
      f32[o+6] = part.uvs[i*2+0];       f32[o+7] = part.uvs[i*2+1];
      if (part.joints && part.weights) {
        u32[o+8] = part.joints[i*4+0]; u32[o+9] = part.joints[i*4+1]; u32[o+10] = part.joints[i*4+2]; u32[o+11] = part.joints[i*4+3];
        f32[o+12] = part.weights[i*4+0]; f32[o+13] = part.weights[i*4+1]; f32[o+14] = part.weights[i*4+2]; f32[o+15] = part.weights[i*4+3];
      } else {
        u32[o+8] = 0; f32[o+12] = 1.0;
      }
    }
    const vb = this.device.createBuffer({ size: raw.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(vb, 0, raw);
    const ib = this.device.createBuffer({ size: part.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(ib, 0, part.indices);
    return { vb, ib, indexCount: part.indices.length, name: part.name };
  }

  _uploadRoomPart(part, isDynamic) {
    const n = part.positions.length / 3;
    const verts = new Float32Array(n * 8);
    for (let i = 0; i < n; i++) {
      verts[i*8+0] = part.positions[i*3+0]; verts[i*8+1] = part.positions[i*3+1]; verts[i*8+2] = part.positions[i*3+2];
      verts[i*8+3] = part.normals[i*3+0];   verts[i*8+4] = part.normals[i*3+1];   verts[i*8+5] = part.normals[i*3+2];
      verts[i*8+6] = part.uvs[i*2+0];       verts[i*8+7] = part.uvs[i*2+1];
    }
    const vb = this.device.createBuffer({ size: verts.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(vb, 0, verts);
    const ib = this.device.createBuffer({ size: part.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(ib, 0, part.indices);

    const m = part.material;
    const nm = `${part.name} ${part.meshName} ${m.name}`.toLowerCase();
    let emKind = 0.0;
    if (nm.includes('windowglass') || nm.includes('window_glass') || nm.includes('windowpane')) emKind = 1.0;
    else if (nm.includes('lampshade') || nm.includes('lamp_shade')) emKind = 2.0;
    else if (nm.includes('sheercurtain') || nm.includes('curtain')) emKind = 3.0;
    else if (nm.includes('tv_screen') || nm.includes('tvscreendynamic')) emKind = 4.0;
    else if (nm.includes('water_surface') || nm.includes('bowlwatersurface')) emKind = 5.0;
    const isKibble = nm.includes('kibble');
    const isFloor = (nm.includes('floor') || nm.includes('rug') || nm.includes('boucle') || nm.includes('parquet')) ? 1.0 : 0.0;
    const isTranslucent = emKind === 3.0 || emKind === 5.0 || m.alphaMode === 'BLEND';

    const matBuf = this.device.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const matData = new Float32Array(28);
    matData.set(part.worldMatrix, 0);
    matData[16] = m.baseColorFactor[0]; matData[17] = m.baseColorFactor[1]; matData[18] = m.baseColorFactor[2];
    matData[19] = (m.alphaMode === 'MASK') ? m.alphaCutoff : 0.0;
    matData[20] = m.roughnessFactor; matData[21] = m.metallicFactor; matData[22] = emKind; matData[23] = isFloor;
    matData[24] = m.emissiveFactor[0]; matData[25] = m.emissiveFactor[1]; matData[26] = m.emissiveFactor[2];
    matData[27] = m.doubleSided ? 1.0 : 0.0;
    this.device.queue.writeBuffer(matBuf, 0, matData);

    const shBuf = this.device.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

    const fb = m.baseColorFactor;
    const tBase = makeTexFromBitmap(this.device, m.baseColorImage, [Math.round(fb[0]*255), Math.round(fb[1]*255), Math.round(fb[2]*255), 255]);
    const tMR = makeTexFromBitmap(this.device, m.mrImage, [255, Math.round(m.roughnessFactor*255), Math.round(m.metallicFactor*255), 255]);
    const tNorm = makeTexFromBitmap(this.device, m.normalImage, [128, 128, 255, 255]);
    return {
      vb, ib, indexCount: part.indices.length, name: part.name,
      worldMatrix: part.worldMatrix, matBuf, matData, shBuf,
      tBase, tMR, tNorm, isDynamic, isTranslucent, emKind, isKibble,
      baseWorldMatrix: new Float32Array(part.worldMatrix),
      castsShadow: emKind !== 1.0 && emKind !== 3.0 && emKind !== 4.0 && emKind !== 5.0, // Glass/curtain/TV/water don't cast sun shadows!
    };
  }

  setRenderScale(scale = 1.0, shellOverride = undefined) {
    if (Number.isFinite(scale)) {
      this.renderScale = Math.max(0.25, Math.min(2.0, scale));
    }
    if (shellOverride !== undefined) {
      this.shellOverride = (Number.isFinite(shellOverride) && shellOverride >= 8)
        ? Math.min(64, shellOverride | 0)
        : null;
    }
    this.resize(this.canvas.clientWidth || window.innerWidth, this.canvas.clientHeight || window.innerHeight);
  }

  resize(w, h) {
    const baseDpr = Math.min(window.devicePixelRatio || 1, 2);
    const effScale = baseDpr * (this.renderScale || 1.0);
    const maxDim = (this.device.limits && this.device.limits.maxTextureDimension2D) || 8192;
    const nw = Math.min(maxDim, Math.max(2, Math.floor(w * effScale)));
    const nh = Math.min(maxDim, Math.max(2, Math.floor(h * effScale)));
    this.shellCount = this.shellOverride || (w < 760 ? 32 : 48); // Plush 48-layer desktop / 32-layer mobile (or ?low=1 24-layer) fur shells!
    if (this.hdrTex && nw === this.width && nh === this.height) return;
    this.width = nw;
    this.height = nh;
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    if (this.hdrTex) this.hdrTex.destroy();
    if (this.depthTex) this.depthTex.destroy();
    this.hdrTex = this.device.createTexture({
      size: [this.width, this.height], format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.hdrView = this.hdrTex.createView();
    this.depthTex = this.device.createTexture({
      size: [this.width, this.height], format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.depthView = this.depthTex.createView();
    this.postBG = this.device.createBindGroup({
      layout: this.postPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.sampLinear },
        { binding: 1, resource: this.hdrView },
        { binding: 2, resource: { buffer: this.postBuf } },
      ],
    });
  }

  setMood(modeIdx) {
    this.mood = ((modeIdx % 3) + 3) % 3;
    if (this.mood === 0) { this.targetGolden = 0.0; this.targetNight = 0.0; }
    else if (this.mood === 1) { this.targetGolden = 1.0; this.targetNight = 0.0; }
    else { this.targetGolden = 0.0; this.targetNight = 1.0; }
  }

  applyFurBrush(u, v, du, dv, mode, radius = 0.11, strength = 0.95, grainAlign = 0.0) {
    this.pendingBrushes.push({ u, v, du, dv, mode, radius, strength, grainAlign });
  }

  resetFur() {
    this.targetGlobalRuffle = 0.0;
    this.globalRuffle = 0.0;
    this.pendingBrushes.push({ u: 0.5, v: 0.5, du: 0, dv: 0, mode: 3, radius: 1.0, strength: 1.0, grainAlign: 0 });
  }

  setGlobalRuffle(val, instant = false) {
    this.targetGlobalRuffle = Math.max(0, Math.min(1, val));
    if (instant) this.globalRuffle = this.targetGlobalRuffle;
  }

  screenRay(ndcX, ndcY) {
    const ivp = this.lastInvViewProj;
    const unproj = (z) => {
      const x = ivp[0]*ndcX + ivp[4]*ndcY + ivp[8]*z + ivp[12];
      const y = ivp[1]*ndcX + ivp[5]*ndcY + ivp[9]*z + ivp[13];
      const w = ivp[2]*ndcX + ivp[6]*ndcY + ivp[10]*z + ivp[14];
      const ww = ivp[3]*ndcX + ivp[7]*ndcY + ivp[11]*z + ivp[15];
      return [x/ww, y/ww, w/ww];
    };
    const p0 = unproj(0.0), p1 = unproj(1.0);
    return { origin: p0, dir: norm3([p1[0]-p0[0], p1[1]-p0[1], p1[2]-p0[2]]) };
  }

  render(sim, camPos, camTgt, dt) {
    const dev = this.device;
    this.frameIdx++;
    this.nightMix += (this.targetNight - this.nightMix) * Math.min(1, dt * 3.0);
    this.goldenMix += (this.targetGolden - this.goldenMix) * Math.min(1, dt * 3.0);
    this.globalRuffle += (this.targetGlobalRuffle - this.globalRuffle) * Math.min(1, dt * 5.2);

    const aspect = this.width / Math.max(1, this.height);
    const fovY = aspect < 0.85 ? 0.90 : 0.72; // Widen FOV gracefully on portrait mobile!
    const proj = m4Perspective(fovY, aspect, 0.04, 18.0);
    const view = m4LookAt(camPos, camTgt, [0, 1, 0]);
    const viewProj = m4Mul(proj, view);
    this.lastInvViewProj = m4Inv(viewProj);

    // Camera right/up basis for dust motes & purr sparks
    const fwd = norm3([camTgt[0]-camPos[0], camTgt[1]-camPos[1], camTgt[2]-camPos[2]]);
    const camRight = norm3(cross3(fwd, [0, 1, 0]));
    const camUp = norm3(cross3(camRight, fwd));

    // Lighting blend: Afternoon -> Golden Hour -> Cozy 2700K Midnight
    const ng = this.nightMix;
    const gd = this.goldenMix * (1.0 - ng);
    const sunDir = norm3([
      this.sunDirDay[0],
      this.sunDirDay[1] * (1.0 - gd * 0.42),
      this.sunDirDay[2] * (1.0 - gd * 0.12),
    ]);
    const sunColDay = [2.45, 2.15, 1.74];
    const sunColGold = [3.10, 1.56, 0.72];
    const sunColNight = [0.035, 0.068, 0.165];
    const sunColor = lerp3(lerp3(sunColDay, sunColGold, gd), sunColNight, ng);
    const lampPower = 0.16 + gd * 1.15 + ng * 1.75;

    // Interpolate Cycles 6-face ambient cubes cleanly!
    const blendProbe = (k) => lerp3(lerp3(this.dayProbes[k], GOLDEN_PROBES[k], gd), this.nightProbes[k], ng);
    const pXP = blendProbe('xp'), pXN = blendProbe('xn'), pYP = blendProbe('yp');
    const pYN = blendProbe('yn'), pZP = blendProbe('zp'), pZN = blendProbe('zn');

    const lightEye = [sunDir[0]*3.4, sunDir[1]*3.4 + 0.35, sunDir[2]*3.4];
    const lightView = m4LookAt(lightEye, [0, 0.2, 0], [0, 1, 0]);
    const lightProj = m4Ortho(-2.2, 2.2, -1.9, 2.0, 0.3, 8.5);
    const lightViewProj = m4Mul(lightProj, lightView);

    const catWorld = sim.getCatWorldMatrix();
    const catFwd = [Math.sin(sim.yaw), 0, Math.cos(sim.yaw)];
    const yarnWorld = sim.getYarnWorldMatrix();

    // Update GPU volume-preserving Dual Quaternion skinning buffer (half bandwidth, zero joint collapse!)
    // Check finite skinDQ safety before GPU upload
    for (let i = 0; i < sim.skinDQ.length; i += 8) {
      if (!Number.isFinite(sim.skinDQ[i]) || !Number.isFinite(sim.skinDQ[i+3])) {
        sim.skinDQ[i] = 0; sim.skinDQ[i+1] = 0; sim.skinDQ[i+2] = 0; sim.skinDQ[i+3] = 1;
        sim.skinDQ[i+4] = 0; sim.skinDQ[i+5] = 0; sim.skinDQ[i+6] = 0; sim.skinDQ[i+7] = 0;
      }
    }
    dev.queue.writeBuffer(this.skinBuf, 0, sim.skinDQ);

    // Compute live dynamic TV screen bounce color (for flickering fireplace / sunlit birds / aqua koi!)
    const tvCh = sim.tvChannel | 0;
    let tvR = 0.0, tvG = 0.0, tvB = 0.0;
    if (tvCh === 1) {
      tvR = 0.72; tvG = 0.96; tvB = 0.92;
    } else if (tvCh === 2) {
      const fl = 0.85 + 0.15 * Math.sin(sim.time * 9.3) + 0.08 * Math.sin(sim.time * 17.7);
      tvR = 1.85 * fl; tvG = 0.76 * fl; tvB = 0.22 * fl;
    } else if (tvCh === 3) {
      const sh = 0.92 + 0.08 * Math.sin(sim.time * 4.2);
      tvR = 0.18 * sh; tvG = 0.88 * sh; tvB = 1.25 * sh;
    }

    // Update CatFrame (384B / 96 f32)
    const cf = this.catFrameData;
    cf.set(viewProj, 0); cf.set(lightViewProj, 16); cf.set(catWorld, 32);
    cf[48]=camPos[0]; cf[49]=camPos[1]; cf[50]=camPos[2]; cf[51]=sim.time;
    cf[52]=sunDir[0]; cf[53]=sunDir[1]; cf[54]=sunDir[2]; cf[55]=ng;
    cf[56]=this.lampPosWorld[0]; cf[57]=this.lampPosWorld[1]; cf[58]=this.lampPosWorld[2]; cf[59]=lampPower;
    cf[60]=sim.touch.pos[0]; cf[61]=sim.touch.pos[1]; cf[62]=sim.touch.pos[2]; cf[63]=sim.touch.strength;
    cf[64]=sim.touch.dir[0]; cf[65]=sim.touch.dir[1]; cf[66]=sim.touch.dir[2]; cf[67]=sim.tool === 'comb' ? 1.0 : 0.0;
    cf[68]=this.shellCount; cf[69]=0.0108; cf[70]=0.48 + sim.purr * 0.52; cf[71]=sim.pupilDilation;
    cf[72]=pXP[0]; cf[73]=pXP[1]; cf[74]=pXP[2]; cf[75]=gd;
    cf[76]=pXN[0]; cf[77]=pXN[1]; cf[78]=pXN[2]; cf[79]=tvR * 0.55;
    cf[80]=pYP[0]; cf[81]=pYP[1]; cf[82]=pYP[2]; cf[83]=tvG * 0.55;
    cf[84]=pYN[0]; cf[85]=pYN[1]; cf[86]=pYN[2]; cf[87]=sim.blinkProgress || 0.0;
    cf[88]=pZP[0]; cf[89]=pZP[1]; cf[90]=pZP[2]; cf[91]=this.globalRuffle;
    cf[92]=pZN[0]; cf[93]=pZN[1]; cf[94]=pZN[2]; cf[95]=tvB * 0.55;
    dev.queue.writeBuffer(this.catFrameBuf, 0, cf);

    // Update RoomFrame (352B / 88 f32)
    const rf = this.roomFrameData;
    rf.set(viewProj, 0); rf.set(lightViewProj, 16);
    rf[32]=camPos[0]; rf[33]=camPos[1]; rf[34]=camPos[2]; rf[35]=sim.time;
    rf[36]=sunDir[0]; rf[37]=sunDir[1]; rf[38]=sunDir[2]; rf[39]=ng;
    rf[40]=sunColor[0]; rf[41]=sunColor[1]; rf[42]=sunColor[2]; rf[43]=gd;
    rf[44]=this.lampPosWorld[0]; rf[45]=this.lampPosWorld[1]; rf[46]=this.lampPosWorld[2]; rf[47]=lampPower;
    rf[48]=sim.laser.pos[0]; rf[49]=sim.laser.pos[1]; rf[50]=sim.laser.pos[2]; rf[51]=sim.laser.active ? 1.0 : 0.0;
    rf[52]=sim.pos[0]; rf[53]=sim.pos[1]; rf[54]=sim.pos[2];
    rf[55]=sim.action === 'sleep' ? 0.25 : (sim.action === 'belly' ? 0.24 : 0.20);
    rf[56]=catFwd[0]; rf[57]=0; rf[58]=catFwd[2]; rf[59]=sim.action === 'sleep' ? 0.15 : 0.55;
    rf[60]=pXP[0]; rf[61]=pXP[1]; rf[62]=pXP[2]; rf[63]=tvCh;
    rf[64]=pXN[0]; rf[65]=pXN[1]; rf[66]=pXN[2]; rf[67]=sim.drinkRipple || 0.0;
    rf[68]=pYP[0]; rf[69]=pYP[1]; rf[70]=pYP[2]; rf[71]=0;
    rf[72]=pYN[0]; rf[73]=pYN[1]; rf[74]=pYN[2]; rf[75]=0;
    rf[76]=pZP[0]; rf[77]=pZP[1]; rf[78]=pZP[2]; rf[79]=0;
    rf[80]=pZN[0]; rf[81]=pZN[1]; rf[82]=pZN[2]; rf[83]=0;
    rf[84]=tvR; rf[85]=tvG; rf[86]=tvB; rf[87]=tvCh > 0 ? 1.0 : 0.0;
    dev.queue.writeBuffer(this.roomFrameBuf, 0, rf);

    // Dynamically scale kibble mound & lower water disc ONLY when levels change (prevents per-frame buffer churn!)
    const kScale = Math.max(0.18, Math.min(1.0, sim.kibbleLevel !== undefined ? sim.kibbleLevel : 0.72));
    if (Math.abs(kScale - this._lastKibble) > 0.004) {
      this._lastKibble = kScale;
      for (const kp of this.kibbleParts) {
        const m = new Float32Array(kp.baseWorldMatrix);
        const xz = 0.76 + 0.24 * kScale;
        m[0] *= xz; m[1] *= xz; m[2] *= xz;
        m[4] *= kScale; m[5] *= kScale; m[6] *= kScale;
        m[8] *= xz; m[9] *= xz; m[10] *= xz;
        kp.worldMatrix = m;
        kp.matData.set(m, 0);
        dev.queue.writeBuffer(kp.matBuf, 0, kp.matData);
        const sd = new Float32Array(32); sd.set(lightViewProj, 0); sd.set(m, 16);
        dev.queue.writeBuffer(kp.shBuf, 0, sd);
      }
    }
    const wLevel = Math.max(0.15, Math.min(1.0, sim.waterLevel !== undefined ? sim.waterLevel : 0.85));
    if (Math.abs(wLevel - this._lastWater) > 0.004) {
      this._lastWater = wLevel;
      for (const wp of this.waterParts) {
        const m = new Float32Array(wp.baseWorldMatrix);
        m[13] -= (1.0 - wLevel) * 0.022;
        wp.worldMatrix = m;
        wp.matData.set(m, 0);
        dev.queue.writeBuffer(wp.matBuf, 0, wp.matData);
      }
    }

    // Update dynamic Yarn Ball & Salmon Treat transforms
    for (const yp of this.yarnParts) {
      yp.matData.set(yarnWorld, 0);
      dev.queue.writeBuffer(yp.matBuf, 0, yp.matData);
      const sd = new Float32Array(32); sd.set(lightViewProj, 0); sd.set(yarnWorld, 16);
      dev.queue.writeBuffer(yp.shBuf, 0, sd);
    }
    if (sim.treat && sim.treat.active) {
      const tw = sim.getTreatWorldMatrix();
      for (const tp of this.treatParts) {
        tp.matData.set(tw, 0);
        dev.queue.writeBuffer(tp.matBuf, 0, tp.matData);
        const sd = new Float32Array(32); sd.set(lightViewProj, 0); sd.set(tw, 16);
        dev.queue.writeBuffer(tp.shBuf, 0, sd);
      }
    }
    // Update static room & cloud props shadow uniforms
    if (this.frameIdx === 1 || this.frameIdx % 4 === 0) {
      for (const rp of [...this.roomParts, ...this.cloudParts]) {
        const sd = new Float32Array(32); sd.set(lightViewProj, 0); sd.set(rp.worldMatrix, 16);
        dev.queue.writeBuffer(rp.shBuf, 0, sd);
      }
    }
    const sc = new Float32Array(32); sc.set(lightViewProj, 0); sc.set(catWorld, 16);
    dev.queue.writeBuffer(this.shadowCatBuf, 0, sc);

    // Update Particles (sunbeam golden dust motes + warm purr heart-sparks!)
    const pd = this.particleData;
    pd.set(viewProj, 0);
    pd[16]=camRight[0]; pd[17]=camRight[1]; pd[18]=camRight[2]; pd[19]=sim.time;
    pd[20]=camUp[0]; pd[21]=camUp[1]; pd[22]=camUp[2]; pd[23]=ng;
    pd[24]=this.lampPosWorld[0]; pd[25]=this.lampPosWorld[1]; pd[26]=this.lampPosWorld[2]; pd[27]=gd;
    pd[28]=sim.pos[0]; pd[29]=sim.pos[1] + 0.36; pd[30]=sim.pos[2]; pd[31]=Math.max(sim.petting, sim.greetingHearts * 0.7);
    pd[32]=64; pd[33]=52; pd[34]=1.0; pd[35]=1.0 - ng * 0.75;
    dev.queue.writeBuffer(this.particleBuf, 0, pd);

    // Update Post (linear HDR exposure + AgX/Portra grade!)
    const po = this.postData;
    po[0] = 1.08 + gd * 0.06 - ng * 0.26; // exposure: cozy moody velvet midnight!
    po[1] = ng; po[2] = this.frameIdx; po[3] = 0.24; // vignette
    po[4] = this.width; po[5] = this.height; po[6] = 1 / this.width; po[7] = 1 / this.height;
    po[8] = gd; po[9] = 0.85; po[10] = 0.65; po[11] = 1.05;
    dev.queue.writeBuffer(this.postBuf, 0, po);

    const enc = dev.createCommandEncoder();

    // Pass 1: Fur Ping-Pong Update (accumulate dt across idle frames so decay speed stays accurate!)
    this._furAccumDt += dt;
    if (this.pendingBrushes.length > 0 || this.frameIdx % 3 === 0) {
      const stepDt = Math.min(0.1, this._furAccumDt);
      this._furAccumDt = 0;
      const b = this.pendingBrushes.shift() || { u: 0.5, v: 0.5, du: 0, dv: 0, mode: 0, radius: 0.08, strength: 0, grainAlign: 0 };
      const fs = this.furStepData;
      fs[0]=b.u; fs[1]=b.v; fs[2]=b.du; fs[3]=b.dv;
      fs[4]=b.radius; fs[5]=(b.strength > 0.01) ? 1.0 : 0.0; fs[6]=b.mode; fs[7]=(b.mode === 3) ? 0.0 : 1.0;
      fs[8]=b.strength; fs[9]=stepDt; fs[10]=b.grainAlign; fs[11]=1.0;
      dev.queue.writeBuffer(this.furStepBuf, 0, fs);
      const dst = 1 - this.furCur;
      const fp = enc.beginRenderPass({ colorAttachments: [{ view: this.furViews[dst], loadOp: 'clear', storeOp: 'store', clearValue: [0.5, 0.5, 0, 0] }] });
      fp.setPipeline(this.furPipe);
      fp.setBindGroup(0, this.furBG[this.furCur]);
      fp.draw(3);
      fp.end();
      this.furCur = dst;
    }

    // Pass 2: 2048² Shadow Depth Map
    const sp = enc.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: { view: this.shadowView, depthClearValue: 1.0, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    sp.setPipeline(this.shStaticPipe);
    for (const rp of [...this.roomParts, ...this.cloudParts, ...this.yarnParts]) {
      if (!rp.castsShadow) continue;
      sp.setBindGroup(0, rp.shBG);
      sp.setVertexBuffer(0, rp.vb);
      sp.setIndexBuffer(rp.ib, 'uint32');
      sp.drawIndexed(rp.indexCount);
    }
    if (sim.treat && sim.treat.active) {
      for (const tp of this.treatParts) {
        sp.setBindGroup(0, tp.shBG);
        sp.setVertexBuffer(0, tp.vb);
        sp.setIndexBuffer(tp.ib, 'uint32');
        sp.drawIndexed(tp.indexCount);
      }
    }
    sp.setPipeline(this.shSkinPipe);
    sp.setBindGroup(0, this.shCatBG);
    for (const cp of this.catBodyParts) {
      sp.setVertexBuffer(0, cp.vb);
      sp.setIndexBuffer(cp.ib, 'uint32');
      sp.drawIndexed(cp.indexCount);
    }
    sp.end();

    // Pass 3: Main Linear-HDR Render Pass
    const rp = enc.beginRenderPass({
      colorAttachments: [{ view: this.hdrView, clearValue: { r: 0.08, g: 0.07, b: 0.06, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
      depthStencilAttachment: { view: this.depthView, depthClearValue: 1.0, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });

    // 3a. Opaque Room, Cloud-Cat Props & Dynamic Yarn Ball / Salmon Treat
    rp.setPipeline(this.roomOpaquePipe);
    rp.setBindGroup(0, this.roomFrameBG);
    for (const p of [...this.roomParts, ...this.cloudParts, ...this.yarnParts]) {
      if (p.isTranslucent) continue;
      rp.setBindGroup(1, p.matBG);
      rp.setVertexBuffer(0, p.vb);
      rp.setIndexBuffer(p.ib, 'uint32');
      rp.drawIndexed(p.indexCount);
    }
    if (sim.treat && sim.treat.active) {
      for (const tp of this.treatParts) {
        rp.setBindGroup(1, tp.matBG);
        rp.setVertexBuffer(0, tp.vb);
        rp.setIndexBuffer(tp.ib, 'uint32');
        rp.drawIndexed(tp.indexCount);
      }
    }

    // 3b. Opaque Hero Cat Undercoat + Eyes + Nose
    rp.setPipeline(this.catBasePipe);
    rp.setBindGroup(0, this.catBaseBGs[this.furCur]);
    for (const cp of this.catBodyParts) {
      rp.setVertexBuffer(0, cp.vb);
      rp.setIndexBuffer(cp.ib, 'uint32');
      rp.drawIndexed(cp.indexCount);
    }

    // Eyelids now close seamlessly in cat_v3.wgsl fsBase over both exact emerald eyes (zero floating plastic bean!)
    if (false && this.catEyelidParts.length > 0) {
      rp.setPipeline(this.eyelidPipe);
      rp.setBindGroup(0, this.eyelidBG);
      for (const ep of this.catEyelidParts) {
        rp.setVertexBuffer(0, ep.vb);
        rp.setIndexBuffer(ep.ib, 'uint32');
        rp.drawIndexed(ep.indexCount);
      }
    }

    // 3d. Soft Alpha-Blended Volumetric Fur Shells (back-to-front, depthWrite=false, ZERO sandpaper dots!)
    rp.setPipeline(this.catFurPipe);
    rp.setBindGroup(0, this.catFurBGs[this.furCur]);
    for (const cp of this.catBodyParts) {
      rp.setVertexBuffer(0, cp.vb);
      rp.setIndexBuffer(cp.ib, 'uint32');
      rp.drawIndexed(cp.indexCount, this.shellCount);
    }

    // 3e. Translucent Curved 3D Whiskers
    if (this.catWhiskerParts.length > 0) {
      rp.setPipeline(this.whiskerPipe);
      rp.setBindGroup(0, this.whiskerBG);
      for (const wp of this.catWhiskerParts) {
        rp.setVertexBuffer(0, wp.vb);
        rp.setIndexBuffer(wp.ib, 'uint32');
        rp.drawIndexed(wp.indexCount);
      }
    }

    // 3f. Translucent Backlit Sheer Linen Curtains & Rippling Bowl Water Surface
    rp.setPipeline(this.roomBlendPipe);
    rp.setBindGroup(0, this.roomBlendFrameBG);
    for (const p of [...this.roomParts, ...this.cloudParts]) {
      if (!p.isTranslucent) continue;
      rp.setBindGroup(1, p.matBG);
      rp.setVertexBuffer(0, p.vb);
      rp.setIndexBuffer(p.ib, 'uint32');
      rp.drawIndexed(p.indexCount);
    }

    // 3g. Sunlit Golden Dust Motes & Warm Purr Heart-Sparks
    rp.setPipeline(this.particlePipe);
    rp.setBindGroup(0, this.particleBG);
    rp.draw(6, 64);
    rp.end();

    // Pass 4: Post-Processing -> Swapchain
    const pp = enc.beginRenderPass({
      colorAttachments: [{ view: this.ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
    });
    pp.setPipeline(this.postPipe);
    pp.setBindGroup(0, this.postBG);
    pp.draw(3);
    pp.end();

    dev.queue.submit([enc.finish()]);
    if (this.captureCallback) {
      const cb = this.captureCallback;
      this.captureCallback = null;
      try { cb(this.canvas.toDataURL('image/png')); } catch {}
    }
  }
}
