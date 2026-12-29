// Fur-Matched Blinking Upper Eyelids v3.0 (WGSL)
// Uses exact same 384-byte CatFrame uniform, 6-face Cycles ambient cube, PCF shadow,
// warm 2700K floor lamp & LL-016 backlit rim as cat_v3.wgsl so closed/slow-blinking eyes look seamless!
// @group(0) bindings:
//   0: F (CatFrame uniform)
//   1: skinMats (array<mat4x4f> storage, read)
//   2: sampCmp (sampler_comparison)
//   3: tShadow (texture_depth_2d)
// All 4 bindings are statically referenced!

struct CatFrame {
  viewProj      : mat4x4f, //   0.. 64
  lightViewProj : mat4x4f, //  64..128
  catWorld      : mat4x4f, // 128..192
  camPos        : vec4f,   // 192..208
  sunDir        : vec4f,   // 208..224
  lampPos       : vec4f,   // 224..240
  touchPos      : vec4f,   // 240..256
  touchDir      : vec4f,   // 256..272
  furParams     : vec4f,   // 272..288
  probeXP       : vec4f,   // 288..304  w = goldenMix
  probeXN       : vec4f,   // 304..320
  probeYP       : vec4f,   // 320..336
  probeYN       : vec4f,   // 336..352
  probeZP       : vec4f,   // 352..368
  probeZN       : vec4f,   // 368..384
};

@group(0) @binding(0) var<uniform> F : CatFrame;
@group(0) @binding(1) var<storage, read> skinDQ : array<vec4f>;
@group(0) @binding(2) var sampCmp : sampler_comparison;
@group(0) @binding(3) var tShadow : texture_depth_2d;

struct VSIn {
  @location(0) pos     : vec3f,
  @location(1) norm    : vec3f,
  @location(2) uv      : vec2f,
  @location(3) joints  : vec4u,
  @location(4) weights : vec4f,
};

struct VSOut {
  @builtin(position) clipPos : vec4f,
  @location(0) worldPos  : vec3f,
  @location(1) worldNorm : vec3f,
  @location(2) uv        : vec2f,
  @location(3) lightClip : vec4f,
};

fn srgbToLin(c : vec3f) -> vec3f {
  let x = max(c, vec3f(0.0));
  let lo = x / 12.92;
  let hi = pow(max((x + vec3f(0.055)) / 1.055, vec3f(1e-5)), vec3f(2.4));
  return select(hi, lo, x <= vec3f(0.04045));
}

fn safeNorm(v : vec3f) -> vec3f {
  let d2 = dot(v, v);
  if (d2 < 1e-10) { return vec3f(0.0, 1.0, 0.0); }
  return v * inverseSqrt(d2);
}

fn wcAmbientCubeEval(xp : vec3f, xn : vec3f, yp : vec3f, yn : vec3f, zp : vec3f, zn : vec3f, n : vec3f) -> vec3f {
  let p = max(n, vec3f(0.0)) * n;
  let m = min(n, vec3f(0.0)) * n;
  let e = (n - n * abs(n)) * 0.5;
  let s = xp * p.x + xn * m.x + yp * p.y + yn * m.y + zp * p.z + zn * m.z;
  let q = s + (xp - xn) * e.x + (yp - yn) * e.y + (zp - zn) * e.z;
  let y = q - s * 0.4;
  return max((y + sqrt(max(y * y + s * s * 0.09, vec3f(0.0)))) * 0.5 + s * 0.36459, vec3f(0.0));
}

fn sampleShadowPCF(lightClip : vec4f, ndl : f32) -> f32 {
  let proj = lightClip.xyz / max(lightClip.w, 1e-4);
  let suv = vec2f(proj.x * 0.5 + 0.5, 0.5 - proj.y * 0.5);
  if (suv.x < 0.002 || suv.x > 0.998 || suv.y < 0.002 || suv.y > 0.998 || proj.z < 0.0 || proj.z > 1.0) {
    return 1.0;
  }
  let bias = max(0.0022 * (1.0 - ndl), 0.00065);
  let z = proj.z - bias;
  let texel = 1.0 / 2048.0;
  var acc = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      acc += textureSampleCompareLevel(tShadow, sampCmp, suv + vec2f(f32(dx), f32(dy)) * texel * 1.45, z);
    }
  }
  return acc / 9.0;
}

@vertex
fn vsEyelid(in : VSIn) -> VSOut {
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
  let skP = in.pos + 2.0 * cross(qr.xyz, cross(qr.xyz, in.pos) + qr.w * in.pos)
          + 2.0 * (qr.w * qd.xyz - qd.w * qr.xyz + cross(qr.xyz, qd.xyz));
  let skN = in.norm + 2.0 * cross(qr.xyz, cross(qr.xyz, in.norm) + qr.w * in.norm);
  let wp = (F.catWorld * vec4f(skP, 1.0)).xyz;
  let wn = safeNorm((F.catWorld * vec4f(skN, 0.0)).xyz);

  var o : VSOut;
  o.clipPos = F.viewProj * vec4f(wp, 1.0);
  o.worldPos = wp;
  o.worldNorm = wn;
  o.uv = in.uv;
  o.lightClip = F.lightViewProj * vec4f(wp, 1.0);
  return o;
}

@fragment
fn fsEyelid(in : VSOut) -> @location(0) vec4f {
  let N = safeNorm(in.worldNorm);
  let V = safeNorm(F.camPos.xyz - in.worldPos);
  let Lsun = safeNorm(F.sunDir.xyz);
  let night = clamp(F.sunDir.w, 0.0, 1.0);
  let golden = clamp(F.probeXP.w, 0.0, 1.0);

  // Safe fallback when eyelid mesh has no UV layer: blend from warm ginger brow (top) to soft lash line (bottom)!
  let lidV = select(in.uv.y, clamp(N.y * 1.15 + 0.58, 0.0, 1.0), dot(in.uv, in.uv) < 1e-6);
  let uvF = select(in.uv * vec2f(140.0, 48.0), in.worldPos.xz * 180.0 + in.worldPos.y * 90.0, dot(in.uv, in.uv) < 1e-6);
  let furGrain = fract(sin(dot(floor(uvF), vec2f(127.1, 311.7))) * 43758.5453);
  let microFur = mix(0.90, 1.10, furGrain);
  let rimBand = smoothstep(0.0, 0.16, lidV);
  let gingerBrow = srgbToLin(vec3f(0.86, 0.52, 0.23) * microFur);
  let creamLid = srgbToLin(vec3f(0.91, 0.67, 0.42) * microFur);
  let lashLine = srgbToLin(vec3f(0.24, 0.14, 0.09));
  let alb = mix(lashLine, mix(creamLid, gingerBrow, smoothstep(0.22, 0.86, lidV)), mix(0.32, 1.0, rimBand));

  let amb = wcAmbientCubeEval(
    F.probeXP.rgb, F.probeXN.rgb,
    F.probeYP.rgb, F.probeYN.rgb,
    F.probeZP.rgb, F.probeZN.rgb,
    N
  );
  let ndlWrap = clamp((dot(N, Lsun) + 0.30) / 1.30, 0.0, 1.0);
  let shadow = sampleShadowPCF(in.lightClip, max(0.0, dot(N, Lsun)));
  let daySun = mix(vec3f(2.35, 1.98, 1.56), vec3f(2.85, 1.62, 0.78), golden);
  let sunCol = mix(daySun, vec3f(0.08, 0.13, 0.28), night);

  let toLamp = F.lampPos.xyz - in.worldPos;
  let lDist = length(toLamp);
  let Llamp = toLamp / max(lDist, 0.01);
  let ndlLamp = clamp((dot(N, Llamp) + 0.25) / 1.25, 0.0, 1.0);
  let lampAtten = F.lampPos.w / (1.0 + lDist * lDist * mix(1.42, 4.10, night));
  let lampCol = vec3f(3.85, 2.08, 0.86) * lampAtten;

  var col = alb * (amb + sunCol * ndlWrap * (0.20 + 0.80 * shadow) + lampCol * (0.22 + 0.78 * ndlLamp));

  // LL-016 soft backlit rim matching cat_v3.wgsl
  let rim = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 1e-5), 2.8);
  let backSun = pow(max(dot(-V, Lsun), 1e-5), 2.2);
  let backLamp = pow(max(dot(-V, Llamp), 1e-5), 2.0) * lampAtten * 0.75;
  let sssDay = vec3f(1.25, 0.82, 0.42) * rim * (0.12 + 0.65 * backSun);
  let sssNight = vec3f(1.30, 0.68, 0.24) * rim * (0.10 + 0.78 * backLamp);
  col += mix(sssDay, sssNight, night) * (0.45 + 0.55 * shadow);

  return vec4f(max(col, vec3f(0.0)), 1.0);
}
