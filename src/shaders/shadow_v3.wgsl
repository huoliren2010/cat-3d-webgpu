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
@group(0) @binding(1) var<storage, read> skinDQ : array<vec4f>;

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
  let r0 = skinDQ[in.joints.x * 2u];
  let d0 = skinDQ[in.joints.x * 2u + 1u];
  let r1 = skinDQ[in.joints.y * 2u];
  let d1 = skinDQ[in.joints.y * 2u + 1u];
  let r2 = skinDQ[in.joints.z * 2u];
  let d2 = skinDQ[in.joints.z * 2u + 1u];
  let r3 = skinDQ[in.joints.w * 2u];
  let d3 = skinDQ[in.joints.w * 2u + 1u];
  var refR = r0;
  var maxW = in.weights.x;
  if (in.weights.y > maxW) { refR = r1; maxW = in.weights.y; }
  if (in.weights.z > maxW) { refR = r2; maxW = in.weights.z; }
  if (in.weights.w > maxW) { refR = r3; }
  let s0 = in.weights.x * select(1.0, -1.0, dot(refR, r0) < 0.0);
  let s1 = in.weights.y * select(1.0, -1.0, dot(refR, r1) < 0.0);
  let s2 = in.weights.z * select(1.0, -1.0, dot(refR, r2) < 0.0);
  let s3 = in.weights.w * select(1.0, -1.0, dot(refR, r3) < 0.0);
  let br = r0 * s0 + r1 * s1 + r2 * s2 + r3 * s3;
  let bd = d0 * s0 + d1 * s1 + d2 * s2 + d3 * s3;
  let len = max(length(br), 1e-6);
  let qr = br / len; let qd = bd / len;
  let rot = in.pos + 2.0 * cross(qr.xyz, cross(qr.xyz, in.pos) + qr.w * in.pos);
  let tr = 2.0 * (qr.w * qd.xyz - qd.w * qr.xyz + cross(qr.xyz, qd.xyz));
  let wp = S.model * vec4f(rot + tr, 1.0);
  return S.lightViewProj * wp;
}
