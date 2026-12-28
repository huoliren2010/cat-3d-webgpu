// Clean Directional Shadow-Map Depth Pass v3.0 (WGSL, depth32float)
// Supports both static room meshes (vsStatic) and skinned cat meshes (vsSkinned).
// Note with layout: 'auto':
//   - vsStatic pipeline references @group(0) binding 0 ONLY (S).
//   - vsSkinned pipeline references @group(0) bindings 0 (S) and 1 (skinMats).

struct ShadowUniforms {
  lightViewProj : mat4x4f, //   0.. 64
  model         : mat4x4f, //  64..128  catWorld for vsSkinned; node world matrix (or identity) for vsStatic
}; // Total = 128 bytes (32 f32)

@group(0) @binding(0) var<uniform> S : ShadowUniforms;
@group(0) @binding(1) var<storage, read> skinMats : array<mat4x4f>;

struct StaticVSIn {
  @location(0) pos : vec3f,
};

struct SkinnedVSIn {
  @location(0) pos     : vec3f,
  @location(1) norm    : vec3f,
  @location(2) uv      : vec2f,
  @location(3) joints  : vec4u,
  @location(4) weights : vec4f,
};

@vertex
fn vsStatic(in : StaticVSIn) -> @builtin(position) vec4f {
  let wp = S.model * vec4f(in.pos, 1.0);
  return S.lightViewProj * wp;
}

@vertex
fn vsSkinned(in : SkinnedVSIn) -> @builtin(position) vec4f {
  let m0 = skinMats[in.joints.x];
  let m1 = skinMats[in.joints.y];
  let m2 = skinMats[in.joints.z];
  let m3 = skinMats[in.joints.w];
  let skinM = m0 * in.weights.x + m1 * in.weights.y + m2 * in.weights.z + m3 * in.weights.w;
  let sp = skinM * vec4f(in.pos, 1.0);
  let wp = S.model * sp;
  return S.lightViewProj * wp;
}
