// Delicate Translucent Silky Ivory Cat Whiskers v3.0 (WGSL)
// Zero fur shells; rendered with blend: src-alpha / one-minus-src-alpha, depthWriteEnabled: false.
// Uses EXACT same 384-byte CatFrame uniform layout as cat_v3.wgsl!
// @group(0) bindings:
//   0: F (CatFrame uniform)
//   1: skinMats (array<mat4x4f> storage, read)
// Both bindings are statically referenced!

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
  @location(2) tipT      : f32,
};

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

@vertex
fn vsWhisker(in : VSIn) -> VSOut {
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

  // Fallback tip taper from rest-space snout distance so whiskers fade cleanly even without baked UVs!
  let tipDist = clamp((abs(in.pos.x) - 0.018) / 0.088, 0.0, 1.0);
  let tipT = max(tipDist, clamp(in.uv.x, 0.0, 1.0));

  // Subtle alive breathing micro-tremor near whisker tips
  let tremor = sin(F.camPos.w * 2.10 + in.pos.z * 40.0) * 0.0005 * tipT * tipT * F.furParams.z;
  let localP = in.pos + vec3f(0.0, tremor, 0.0);

  let skP = localP + 2.0 * cross(qr.xyz, cross(qr.xyz, localP) + qr.w * localP)
          + 2.0 * (qr.w * qd.xyz - qd.w * qr.xyz + cross(qr.xyz, qd.xyz));
  let skN = in.norm + 2.0 * cross(qr.xyz, cross(qr.xyz, in.norm) + qr.w * in.norm);
  let wp = (F.catWorld * vec4f(skP, 1.0)).xyz;
  let wn = safeNorm((F.catWorld * vec4f(skN, 0.0)).xyz);

  var o : VSOut;
  o.clipPos = F.viewProj * vec4f(wp, 1.0);
  o.worldPos = wp;
  o.worldNorm = wn;
  o.tipT = tipT;
  return o;
}

@fragment
fn fsWhisker(in : VSOut) -> @location(0) vec4f {
  let N = safeNorm(in.worldNorm);
  let V = safeNorm(F.camPos.xyz - in.worldPos);
  let Lsun = safeNorm(F.sunDir.xyz);
  let night = clamp(F.sunDir.w, 0.0, 1.0);
  let golden = clamp(F.probeXP.w, 0.0, 1.0);

  let amb = wcAmbientCubeEval(
    F.probeXP.rgb, F.probeXN.rgb,
    F.probeYP.rgb, F.probeYN.rgb,
    F.probeZP.rgb, F.probeZN.rgb,
    N
  );

  let daySun = mix(vec3f(2.35, 2.02, 1.62), vec3f(2.85, 1.65, 0.85), golden);
  let sunCol = mix(daySun, vec3f(0.10, 0.16, 0.34), night);
  let toLamp = F.lampPos.xyz - in.worldPos;
  let lDist = length(toLamp);
  let Llamp = toLamp / max(lDist, 0.01);
  let lampAtten = F.lampPos.w / (1.0 + lDist * lDist * mix(1.4, 2.2, night));
  let lampCol = vec3f(3.8, 2.1, 0.9) * lampAtten;

  // Silky ivory keratin base with LL-016 non-flipped backlit translucent scatter!
  let ivory = vec3f(0.95, 0.92, 0.86);
  let ndlWrap = 0.45 + 0.55 * abs(dot(N, Lsun));
  let backSun = pow(max(dot(-V, Lsun), 1e-5), 1.9);
  let backLamp = pow(max(dot(-V, Llamp), 1e-5), 1.8) * lampAtten;
  let rim = 0.35 + 0.65 * pow(max(1.0 - abs(dot(N, V)), 1e-5), 1.8);

  var col = ivory * (amb + sunCol * ndlWrap * 0.65 + lampCol * 0.65);
  col += mix(vec3f(1.55, 1.42, 1.18), vec3f(1.65, 1.15, 0.65), golden) * rim * (0.20 + 0.95 * backSun) * (1.0 - night * 0.85);
  col += vec3f(1.45, 0.92, 0.45) * rim * (0.18 + 0.85 * backLamp) * max(night, clamp(F.lampPos.w * 0.35, 0.0, 1.0));

  // Delicate translucent fade from root to wispy tip
  let alpha = clamp(mix(0.86, 0.24, pow(max(in.tipT, 1e-4), 1.15)) * (0.75 + 0.25 * rim), 0.0, 0.92);
  return vec4f(max(col, vec3f(0.0)), alpha);
}
