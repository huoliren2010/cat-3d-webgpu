// Skinned Cat Directional Shadow Pass (depth32float)
struct ShadowUniforms {
  lightViewProj : mat4x4f,
  catWorld      : mat4x4f,
};

@group(0) @binding(0) var<uniform> S : ShadowUniforms;
@group(0) @binding(1) var<storage, read> skinMats : array<mat4x4f>;

struct VSIn {
  @location(0) pos     : vec3f,
  @location(1) norm    : vec3f,
  @location(2) uv      : vec2f,
  @location(3) joints  : vec4u,
  @location(4) weights : vec4f,
};

@vertex
fn vsCatShadow(in : VSIn) -> @builtin(position) vec4f {
  let m0 = skinMats[in.joints.x];
  let m1 = skinMats[in.joints.y];
  let m2 = skinMats[in.joints.z];
  let m3 = skinMats[in.joints.w];
  let sp = (m0 * in.weights.x + m1 * in.weights.y + m2 * in.weights.z + m3 * in.weights.w) * vec4f(in.pos, 1.0);
  let wp = S.catWorld * sp;
  return S.lightViewProj * wp;
}

@vertex
fn vsStaticShadow(@location(0) pos : vec3f) -> @builtin(position) vec4f {
  return S.lightViewProj * vec4f(pos, 1.0);
}
