// Hero Orange Tabby (橘猫) v3.0 — Film-Grade Soft Alpha-Blended Volumetric Fur (WGSL)
// Entry points:
//   Pipeline A (Opaque Undercoat + Eyes + Nose): vsBase + fsBase
//     -> @group(0) bindings 0..10 ALL statically referenced (shares exact BindGroup with fur pipeline!)
//   Pipeline B (Soft Volumetric Fur Shells, back-to-front inst = 0..shellCount-1,
//               depthWriteEnabled: false, blend: src-alpha / one-minus-src-alpha): vsFurShell + fsFur
//     -> @group(0) bindings 0..10 ALL statically referenced!
//
// Features:
//  - ZERO sandpaper discard dots: multi-scale aperiodic anisotropic coat-grain fiber clumps +
//    Gaussian-feathered continuous alpha (discard ONLY < 0.015 early-out over eyes/nose).
//  - Triplanar/coat-aligned 3D rest-space fiber noise -> zero UV seam tearing across welded islands!
//  - Natural apricot-cream root -> warm golden-ginger mid-shaft -> sunlit cream tip (preserves white bib/paws!).
//  - Marschner Dual-Highlight Anisotropic Fur Specular (shifted R white + TRT warm amber transmission).
//  - LL-016 Non-Flipped Backlit Subsurface Rim Glow (ears, cheeks, tail plume, silhouette).
//  - Exact 6-face Cycles ambient cube probes + real Cycles equirectangular env reflections (day/night).
//  - Glossy corneal eyes with sunlit window mullion catchlight + smooth dynamic pupil dilation.
//  - LL-010 safe: textureSampleLevel(..., 0.0) & textureSampleCompareLevel everywhere!

struct CatFrame {
  viewProj      : mat4x4f, //   0.. 64
  lightViewProj : mat4x4f, //  64..128
  catWorld      : mat4x4f, // 128..192
  camPos        : vec4f,   // 192..208  xyz = camera world pos, w = time (s)
  sunDir        : vec4f,   // 208..224  xyz = unit dir toward window sun, w = nightMix [0..1]
  lampPos       : vec4f,   // 224..240  xyz = brass lamp bulb world pos, w = lampPower
  touchPos      : vec4f,   // 240..256  xyz = world pointer hit pos, w = touchStrength [0..1]
  touchDir      : vec4f,   // 256..272  xyz = world stroke vel, w = isComb [0..1]
  furParams     : vec4f,   // 272..288  x = shellCount, y = baseFurLen, z = purrBreath, w = pupilDilation [0..1]
  probeXP       : vec4f,   // 288..304  rgb = Cycles ambient cube +X (linear), w = goldenMix [0..1]
  probeXN       : vec4f,   // 304..320  rgb = Cycles ambient cube -X (linear), w = tvBounce.r
  probeYP       : vec4f,   // 320..336  rgb = Cycles ambient cube +Y (linear), w = tvBounce.g
  probeYN       : vec4f,   // 336..352  rgb = Cycles ambient cube -Y (linear), w = blinkProgress [0..1]
  probeZP       : vec4f,   // 352..368  rgb = Cycles ambient cube +Z (linear), w = globalRuffle [0..1]
  probeZN       : vec4f,   // 368..384  rgb = Cycles ambient cube -Z (linear), w = tvBounce.b
}; // Total = 384 bytes (96 f32, strict 16B alignment)

// Shared 1:1 cat-body cylindrical UV (matches main.js approxCatHit!) so brush paints EXACT spot under cursor!
// Seam sits cleanly under belly (v=0/1); v=0.5 is dorsal spine; u=0 tail -> u=1 nose.
fn catRestCylUV(rp : vec3f) -> vec2f {
  let u = clamp((rp.z + 0.28) / 0.56, 0.02, 0.98);
  let dy = -(rp.y - 0.20);
  let ang = select(atan2(rp.x, dy), 0.0, abs(rp.x) < 1e-6 && abs(dy) < 1e-6); // [-PI, PI], 0 at belly, ±PI at spine
  let v = fract((ang + PI) * INV_TWO_PI);
  return vec2f(u, v);
}

// Anatomical startled-cat fluff silhouette weights: dorsal hackle ridge + bottlebrush tail + cheek/neck ruff!
fn ruffleZoneBoost(rp : vec3f, faceDist : f32) -> f32 {
  let dorsal = smoothstep(0.22, 0.32, rp.y) * (1.0 - smoothstep(0.03, 0.11, abs(rp.x))) * (1.0 - faceDist * 0.85);
  let tailB = (1.0 - smoothstep(-0.18, -0.09, rp.z)) * smoothstep(0.20, 0.32, rp.y);
  let cheekB = smoothstep(0.16, 0.24, rp.z) * smoothstep(0.26, 0.33, rp.y) * (1.0 - smoothstep(0.37, 0.41, rp.y)) * smoothstep(0.02, 0.055, abs(rp.x));
  let neckRuff = smoothstep(0.11, 0.21, rp.z) * smoothstep(0.17, 0.27, rp.y) * (1.0 - smoothstep(0.31, 0.36, rp.y));
  let shoulderB = smoothstep(0.07, 0.19, rp.z) * smoothstep(0.15, 0.27, rp.y) * smoothstep(0.03, 0.08, abs(rp.x));
  return clamp(0.68 + dorsal * 0.56 + tailB * 0.72 + cheekB * 0.58 + neckRuff * 0.48 + shoulderB * 0.26, 0.50, 1.65);
}

@group(0) @binding(0) var<uniform> F : CatFrame;
@group(0) @binding(1) var<storage, read> skinDQ : array<vec4f>; // 2 vec4f per bone: (qr, qd) Dual Quaternion!
@group(0) @binding(2) var sampL : sampler;                // linear; U repeat, V clamp-to-edge recommended
@group(0) @binding(3) var sampCmp : sampler_comparison;
@group(0) @binding(4) var tAlbedo : texture_2d<f32>;      // sRGB-encoded bytes (rgba8unorm)
@group(0) @binding(5) var tMR : texture_2d<f32>;          // R=furMask, G=roughness, B=furLengthScale, A=cavityAO
@group(0) @binding(6) var tFurMem : texture_2d<f32>;      // RG=flow (128/255 bias), B=ruffle, A=groom
@group(0) @binding(7) var tShadow : texture_depth_2d;     // 2048x2048 depth32float
@group(0) @binding(8) var tEnvDay : texture_2d<f32>;      // equirectangular Cycles day room (sRGB bytes)
@group(0) @binding(9) var tEnvNight : texture_2d<f32>;    // equirectangular Cycles night room (sRGB bytes)
@group(0) @binding(10) var sampFur : sampler;             // U=clamp-to-edge (tail->nose), V=repeat (belly wrap!)

struct VSBaseIn {
  @location(0) pos     : vec3f,
  @location(1) norm    : vec3f,
  @location(2) uv      : vec2f,
  @location(3) joints  : vec4u,
  @location(4) weights : vec4f,
};

struct VSFurIn {
  @location(0) pos     : vec3f,
  @location(1) norm    : vec3f,
  @location(2) uv      : vec2f,
  @location(3) joints  : vec4u,
  @location(4) weights : vec4f,
  @builtin(instance_index) inst : u32,
};

struct VSOut {
  @builtin(position) clipPos : vec4f,
  @location(0) worldPos    : vec3f,
  @location(1) worldNorm   : vec3f,
  @location(2) uv          : vec2f,
  @location(3) shellH      : f32,
  @location(4) restPos     : vec3f,
  @location(5) restNorm    : vec3f,
  @location(6) lightClip   : vec4f,
  @location(7) memRuffle   : f32,
  @location(8) memGroom    : f32,
  @location(9) touchIndent : f32,
  @location(10) memFlow    : vec2f,
  @location(11) coatMeta   : vec4f, // x=faceDist, y=faceKeep, z=furLenScale, w=earTranslucency
};

const PI : f32 = 3.14159265;
const INV_TWO_PI : f32 = 0.15915494;
const INV_PI : f32 = 0.31830989;
const V11_EYE_R : vec3f = vec3f(-0.02104, 0.33911, 0.24285); // V11_EYE_R
const V11_EYE_L : vec3f = vec3f( 0.02580, 0.34014, 0.24358); // V11_EYE_L
const V11_EYE_RAD : vec3f = vec3f(0.0150, 0.0150, 0.0150);

fn srgbToLin(c : vec3f) -> vec3f {
  let x = max(c, vec3f(0.0));
  let lo = x / 12.92;
  let hi = pow(max((x + vec3f(0.055)) / 1.055, vec3f(1e-5)), vec3f(2.4));
  return select(hi, lo, x <= vec3f(0.04045));
}

fn luma3(c : vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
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

fn dirToEquirectUV(d : vec3f) -> vec2f {
  let n = safeNorm(d);
  let u = atan2(n.z, n.x) * INV_TWO_PI + 0.5;
  let v = acos(clamp(n.y, -1.0, 1.0)) * INV_PI;
  return vec2f(fract(u), clamp(v, 0.004, 0.996));
}

fn sampleEnvEquirect(dir : vec3f, night : f32) -> vec3f {
  let euv = dirToEquirectUV(dir);
  let ed = srgbToLin(textureSampleLevel(tEnvDay, sampL, euv, 0.0).rgb);
  let en = srgbToLin(textureSampleLevel(tEnvNight, sampL, euv, 0.0).rgb);
  return mix(ed, en, night);
}

fn hash21(p : vec2f) -> f32 {
  let q = fract(p * vec2f(123.34, 456.21));
  let r = q + dot(q, q + 45.32);
  return fract(r.x * r.y);
}

fn hash31(p : vec3f) -> f32 {
  var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.x + q.y) * q.z);
}

fn valueNoise2(p : vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2f(1.0, 0.0));
  let c = hash21(i + vec2f(0.0, 1.0));
  let d = hash21(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn valueNoise3(p : vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let n000 = hash31(i + vec3f(0.0, 0.0, 0.0));
  let n100 = hash31(i + vec3f(1.0, 0.0, 0.0));
  let n010 = hash31(i + vec3f(0.0, 1.0, 0.0));
  let n110 = hash31(i + vec3f(1.0, 1.0, 0.0));
  let n001 = hash31(i + vec3f(0.0, 0.0, 1.0));
  let n101 = hash31(i + vec3f(1.0, 0.0, 1.0));
  let n011 = hash31(i + vec3f(0.0, 1.0, 1.0));
  let n111 = hash31(i + vec3f(1.0, 1.0, 1.0));
  let nx00 = mix(n000, n100, u.x);
  let nx10 = mix(n010, n110, u.x);
  let nx01 = mix(n001, n101, u.x);
  let nx11 = mix(n011, n111, u.x);
  let nxy0 = mix(nx00, nx10, u.y);
  let nxy1 = mix(nx01, nx11, u.y);
  return mix(nxy0, nxy1, u.z);
}

// Anatomical coat growth direction in glTF rest space (+X left, +Y up, +Z nose, -Z tail)
fn coatGrainRest(rp : vec3f, rn : vec3f) -> vec3f {
  let onLeg = 1.0 - smoothstep(0.11, 0.19, rp.y);
  let onTail = (1.0 - smoothstep(-0.22, -0.14, rp.z)) * smoothstep(0.18, 0.28, rp.y);
  let onCheek = smoothstep(0.11, 0.18, rp.z) * smoothstep(0.21, 0.28, rp.y) * (1.0 - smoothstep(0.36, 0.42, rp.y));
  let bodyFlow = vec3f(0.10 * sign(rp.x) * (1.0 - abs(rn.y)), -0.24 * (1.0 - max(rn.y, 0.0)), -1.0);
  let legFlow = vec3f(0.0, -1.0, -0.22);
  let tailFlow = vec3f(0.0, 0.16, -1.0);
  let cheekFlow = vec3f(0.55 * sign(rp.x), -0.18, -0.82);
  var dir = mix(bodyFlow, legFlow, onLeg * 0.85);
  dir = mix(dir, tailFlow, onTail * 0.90);
  dir = mix(dir, cheekFlow, onCheek * 0.55);
  // Project tangent onto surface plane
  let tang = dir - rn * dot(dir, rn);
  return safeNorm(tang + vec3f(0.0, -1e-4, -1e-3));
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

fn blendDQ(joints : vec4u, weights : vec4f) -> array<vec4f, 2> {
  let r0 = skinDQ[joints.x * 2u];
  let d0 = skinDQ[joints.x * 2u + 1u];
  var r1 = skinDQ[joints.y * 2u];
  var d1 = skinDQ[joints.y * 2u + 1u];
  var r2 = skinDQ[joints.z * 2u];
  var d2 = skinDQ[joints.z * 2u + 1u];
  var r3 = skinDQ[joints.w * 2u];
  var d3 = skinDQ[joints.w * 2u + 1u];
  var refR = r0;
  var maxW = weights.x;
  if (weights.y > maxW) { refR = r1; maxW = weights.y; }
  if (weights.z > maxW) { refR = r2; maxW = weights.z; }
  if (weights.w > maxW) { refR = r3; }
  let br = r0 * (weights.x * select(1.0, -1.0, dot(refR, r0) < 0.0))
         + r1 * (weights.y * select(1.0, -1.0, dot(refR, r1) < 0.0))
         + r2 * (weights.z * select(1.0, -1.0, dot(refR, r2) < 0.0))
         + r3 * (weights.w * select(1.0, -1.0, dot(refR, r3) < 0.0));
  let bd = d0 * (weights.x * select(1.0, -1.0, dot(refR, r0) < 0.0))
         + d1 * (weights.y * select(1.0, -1.0, dot(refR, r1) < 0.0))
         + d2 * (weights.z * select(1.0, -1.0, dot(refR, r2) < 0.0))
         + d3 * (weights.w * select(1.0, -1.0, dot(refR, r3) < 0.0));
  let len = max(length(br), 1e-6);
  return array<vec4f, 2>(br / len, bd / len);
}

fn dqTransformPos(dq : array<vec4f, 2>, p : vec3f) -> vec3f {
  let r = dq[0].xyz; let w = dq[0].w;
  let d = dq[1].xyz; let dw = dq[1].w;
  let rot = p + 2.0 * cross(r, cross(r, p) + w * p);
  let tr = 2.0 * (w * d - dw * r + cross(r, d));
  return rot + tr;
}

fn dqTransformDir(dq : array<vec4f, 2>, v : vec3f) -> vec3f {
  let r = dq[0].xyz; let w = dq[0].w;
  return v + 2.0 * cross(r, cross(r, v) + w * v);
}

fn evalCatVertex(pos : vec3f, norm : vec3f, uv : vec2f, joints : vec4u, weights : vec4f, shellH : f32) -> VSOut {
  let dq = blendDQ(joints, weights);

  // Soft ribcage breathing expansion (shared identically across base + all fur shells!)
  let breath = sin(F.camPos.w * 2.10) * F.furParams.z;
  let torsoMask = smoothstep(0.10, 0.20, pos.y) * (1.0 - smoothstep(0.29, 0.38, pos.y))
                * (1.0 - smoothstep(0.11, 0.19, abs(pos.z)));
  let localP = pos + norm * (breath * 0.0046 * torsoMask);

  let skPos = dqTransformPos(dq, localP);
  let skNrm = safeNorm(dqTransformDir(dq, norm));

  var wp = (F.catWorld * vec4f(skPos, 1.0)).xyz;
  let wn = safeNorm((F.catWorld * vec4f(skNrm, 0.0)).xyz);

  let uvSafe = clamp(uv, vec2f(0.001), vec2f(0.999));
  let furUV = catRestCylUV(pos);
  let mrV = textureSampleLevel(tMR, sampL, uvSafe, 0.0);
  let furMaskRaw = mrV.r;
  // Safe fallback if v2 asset packs 0 in B channel; honors baked [0.05..1.0] scale in v3!
  let texLenScale = select(mrV.b, 1.0, mrV.b < 0.01);

  let furMem = textureSampleLevel(tFurMem, sampFur, furUV, 0.0);
  let zb = 128.0 / 255.0;
  let memFlow = (furMem.rg - vec2f(zb)) * 2.0;
  let globalRuffle = clamp(F.probeZP.w, 0.0, 1.0);
  let memRuffle = clamp(max(furMem.b, globalRuffle * 0.92), 0.0, 1.0);
  let memGroom = furMem.a * (1.0 - globalRuffle * 0.75);

  // Anatomical plush coat zones matched to hero_cat_v11.glb (domestic shorthair Orange Tabby 0.48m, +Z nose, +Y up, -Z tail)
  let faceDist = smoothstep(0.175, 0.245, pos.z) * smoothstep(0.265, 0.335, pos.y);
  let frontEyeZone = smoothstep(0.222, 0.252, pos.z)
                   * smoothstep(0.324, 0.334, pos.y)
                   * (1.0 - smoothstep(0.352, 0.364, pos.y));
  let chinCrease = smoothstep(0.19, 0.255, pos.z)
                 * (1.0 - smoothstep(0.295, 0.320, pos.y))
                 * smoothstep(0.245, 0.280, pos.y);
  let pawSleek = mix(0.26, 1.0, smoothstep(0.035, 0.155, pos.y));
  let chestBib = smoothstep(0.08, 0.18, pos.z) * smoothstep(0.13, 0.22, pos.y) * (1.0 - smoothstep(0.28, 0.33, pos.y));
  let tailPlush = mix(1.0, 1.24, (1.0 - smoothstep(-0.18, -0.09, pos.z)) * smoothstep(0.22, 0.34, pos.y));
  let earTrans = smoothstep(0.380, 0.460, pos.y) * smoothstep(0.015, 0.052, abs(pos.x))
               * smoothstep(0.13, 0.19, pos.z) * (1.0 - smoothstep(0.245, 0.270, pos.z));
  // Exact rest-space almond eye socket masks measured from cat_v11_meta.json!
  let blinkAmtV = clamp(F.probeYN.w, 0.0, 1.0);
  let dEyeR = (pos - V11_EYE_R) / V11_EYE_RAD; // V11_EYE_R
  let dEyeL = (pos - V11_EYE_L) / V11_EYE_RAD; // V11_EYE_L
  let clearEyeR = 1.0 - smoothstep(0.66, 1.05, length(dEyeR));
  let clearEyeL = 1.0 - smoothstep(0.66, 1.05, length(dEyeL));
  // Allow short velvety fur fibers back over closed eyelids when sleeping/blinking!
  let eyeShellClear = max(clearEyeR, clearEyeL) * (1.0 - 0.62 * smoothstep(0.65, 0.98, blinkAmtV));
  let faceScale = (1.0 - 0.72 * faceDist) * (1.0 - 0.96 * frontEyeZone * (1.0 - 0.58 * blinkAmtV)) * (1.0 - 0.80 * chinCrease) * (1.0 - 0.96 * eyeShellClear);
  let faceKeep = (1.0 - 0.94 * frontEyeZone * (1.0 - 0.62 * blinkAmtV)) * (1.0 - 0.76 * chinCrease) * (1.0 - 0.96 * eyeShellClear);

  // Soft-flesh dimple indentation under pointer petting/combing
  var indent = 0.0;
  if (F.touchPos.w > 0.01) {
    let dt = length(wp - F.touchPos.xyz);
    let q = clamp(1.0 - dt / 0.078, 0.0, 1.0);
    indent = q * q * (3.0 - 2.0 * q) * F.touchPos.w;
    wp -= wn * (indent * (0.0040 + 0.0075 * shellH));
  }

  let effectiveMask = furMaskRaw * smoothstep(0.45, 0.88, furMaskRaw);
  let baseLen = max(0.001, F.furParams.y);
  let ruffBoost = ruffleZoneBoost(pos, faceDist);
  let zoneLen = pawSleek * (tailPlush + chestBib * 0.24) * faceScale * texLenScale;
  // Plush 48-layer velvety domestic shorthair fur + airy puffed bottlebrush/hackle expansion on 炸毛!
  let ruffleScale = 1.0 + memRuffle * 1.85 * ruffBoost - memGroom * 0.18;
  let furLen = min(mix(0.020, 0.032, memRuffle), baseLen * zoneLen * effectiveMask * ruffleScale);

  if (shellH > 0.001 && furLen > 0.00022) {
    let curve = shellH * shellH;
    let grainR = coatGrainRest(pos, norm);
    let grainSk = safeNorm(dqTransformDir(dq, grainR));
    let grainW = safeNorm((F.catWorld * vec4f(grainSk, 0.0)).xyz);
    let bitanW = safeNorm(cross(wn, grainW));

    // Comb/pet deflection follows user stroke + natural silky coat sweep along flanks!
    let brushWorld = (bitanW * memFlow.x + grainW * memFlow.y) * 0.0072 * curve * (1.0 - faceDist * 0.82);
    let strokeDrag = F.touchDir.xyz * (indent * 0.011 * curve);
    // When ruffled, hairs stand fluffily perpendicular to skin (reduced gravity + reduced sweep!)
    let gravity = vec3f(0.0, -0.0034, 0.0) * curve * (1.0 - memRuffle * 0.82) * (1.0 - faceDist * 0.78);
    let coatSweep = grainW * (furLen * 0.44 * curve * (1.0 - faceDist * 0.65) * (1.0 - memRuffle * 0.90));
    // SMOOTH multi-vertex plush cowlick puff (ZERO hash31(pos) vertex crumpling/tin-foil spikes!)
    let pLow = pos * 15.0;
    let tuftA = valueNoise3(pLow) - 0.5;
    let tuftB = valueNoise3(pLow + vec3f(7.3, 13.1, 4.7)) - 0.5;
    let ruffCurl = (bitanW * tuftA + grainW * tuftB) * (0.0086 * memRuffle * shellH * ruffBoost * (1.0 - faceDist * 0.84));
    let ruffLift = wn * (max(0.0, tuftA + 0.30) * 0.0064 * memRuffle * shellH * ruffBoost * (1.0 - faceDist * 0.84));

    wp += wn * (shellH * furLen) + brushWorld + strokeDrag + gravity + coatSweep + ruffCurl + ruffLift;
  }

  var o : VSOut;
  o.clipPos = F.viewProj * vec4f(wp, 1.0);
  o.worldPos = wp;
  o.worldNorm = wn;
  o.uv = uvSafe;
  o.shellH = shellH;
  o.restPos = pos;
  o.restNorm = safeNorm(norm);
  o.lightClip = F.lightViewProj * vec4f(wp, 1.0);
  o.memRuffle = memRuffle;
  o.memGroom = memGroom;
  o.touchIndent = indent;
  o.memFlow = memFlow;
  o.coatMeta = vec4f(faceDist, faceKeep, zoneLen, earTrans);
  return o;
}

@vertex
fn vsBase(in : VSBaseIn) -> VSOut {
  return evalCatVertex(in.pos, in.norm, in.uv, in.joints, in.weights, 0.0);
}

@vertex
fn vsFurShell(in : VSFurIn) -> VSOut {
  let shellCount = max(1.0, F.furParams.x);
  // Start strictly above opaque base (shellH in (0, 1]), rendered back-to-front!
  let shellH = (f32(in.inst) + 1.0) / shellCount;
  return evalCatVertex(in.pos, in.norm, in.uv, in.joints, in.weights, shellH);
}

// Soft rounded-rectangle window catchlight with delicate walnut cross-mullions inside glossy cat cornea
fn evalWindowCatchlight(reflDir : vec3f) -> f32 {
  let winDir = safeNorm(vec3f(-0.62, 0.36, 0.70));
  let winRight = safeNorm(cross(vec3f(0.0, 1.0, 0.0), winDir));
  let winUp = cross(winDir, winRight);
  let dz = dot(reflDir, winDir);
  if (dz <= 0.15) { return 0.0; }
  let dx = dot(reflDir, winRight) / max(dz, 0.15);
  let dy = dot(reflDir, winUp) / max(dz, 0.15);
  // Soft rounded pane
  let q = abs(vec2f(dx * 2.5, dy * 2.1)) - vec2f(0.55, 0.58);
  let pane = 1.0 - smoothstep(0.0, 0.18, length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0));
  // Cross mullions
  let mulV = smoothstep(0.03, 0.09, abs(dx));
  let mulH = smoothstep(0.03, 0.09, abs(dy - 0.02));
  return pane * mulV * mulH;
}

fn evalFurLighting(
  in : VSOut,
  baseLin : vec3f,
  albedo : vec3f,
  N : vec3f,
  furMask : f32,
  cavityAO : f32,
  tipT : f32,
  isShell : f32,
) -> vec3f {
  let V = safeNorm(F.camPos.xyz - in.worldPos);
  let Lsun = safeNorm(F.sunDir.xyz);
  let night = clamp(F.sunDir.w, 0.0, 1.0);
  let golden = clamp(F.probeXP.w, 0.0, 1.0);

  // Exact 6-face Cycles Ambient Cube passed directly from CPU (already Day/Golden/Night blended!)
  let ambIrr = wcAmbientCubeEval(
    F.probeXP.rgb, F.probeXN.rgb,
    F.probeYP.rgb, F.probeYN.rgb,
    F.probeZP.rgb, F.probeZN.rgb,
    N
  );

  // Soft wrap diffuse for silky translucent fur volume
  let ndlRaw = dot(N, Lsun);
  let ndlWrap = clamp((ndlRaw + 0.34) / 1.34, 0.0, 1.0);
  let ndlHard = max(0.0, ndlRaw);
  let shadow = sampleShadowPCF(in.lightClip, ndlHard);

  let daySunCol = mix(vec3f(2.35, 1.98, 1.56), vec3f(2.85, 1.62, 0.78), golden);
  let sunCol = mix(daySunCol, vec3f(0.08, 0.13, 0.28), night);

  let toLamp = F.lampPos.xyz - in.worldPos;
  let lampDist = length(toLamp);
  let Llamp = toLamp / max(lampDist, 0.01);
  let ndlLampWrap = clamp((dot(N, Llamp) + 0.28) / 1.28, 0.0, 1.0);
  let lampAtten = F.lampPos.w / (1.0 + lampDist * lampDist * mix(1.42, 4.10, night));
  let lampCol = vec3f(3.85, 2.08, 0.86) * lampAtten;

  // Soft Cycles equirectangular ambient sheen bounce (keeps both tEnvDay & tEnvNight active!)
  let reflDir = reflect(-V, N);
  let envBounce = sampleEnvEquirect(reflDir, night);

  let touchAO = 1.0 - in.touchIndent * 0.16;
  let ambMix = ambIrr * (0.86 + 0.14 * cavityAO) + envBounce * mix(0.08, 0.16, tipT) * isShell * (0.5 + 0.5 * furMask);
  var irr = ambMix * mix(0.62, 1.0, cavityAO);
  irr += sunCol * (mix(ndlHard, ndlWrap, furMask * 0.65) * (0.18 + 0.82 * shadow));
  irr += lampCol * (0.20 + 0.80 * ndlLampWrap);

  // Dynamic TV screen bounce glow on cat's fur when sitting/watching TV (packed into probeXN/YP/ZN .w!)
  let tvBounce = vec3f(F.probeXN.w, F.probeYP.w, F.probeZN.w);
  if (tvBounce.r + tvBounce.g + tvBounce.b > 0.002) {
    let toTv = vec3f(0.0, 0.87, 2.90) - in.worldPos;
    let tvDist = max(length(toTv), 0.35);
    let Ltv = toTv / tvDist;
    let ndlTv = clamp((dot(N, Ltv) + 0.35) / 1.35, 0.0, 1.0);
    let tvAtten = 1.0 / (1.0 + tvDist * tvDist * 0.36);
    irr += tvBounce * ndlTv * tvAtten * mix(0.32, 1.15, night);
  }

  var col = albedo * irr * touchAO;

  // Marschner Dual-Highlight Anisotropic Specular (shifted R white + TRT warm amber transmission!)
  let grainR = coatGrainRest(in.restPos, in.restNorm);
  let grainW0 = safeNorm((F.catWorld * vec4f(grainR, 0.0)).xyz);
  let bitanW = safeNorm(cross(N, grainW0));
  let T = safeNorm(grainW0 + bitanW * in.memFlow.x * 0.85 - N * dot(grainW0, N));

  let Hsun = safeNorm(V + Lsun);
  let Hlamp = safeNorm(V + Llamp);
  let thSun = dot(T, Hsun);
  let thLamp = dot(T, Hlamp);

  let shiftR = 0.075;
  let shiftTRT = -0.115;
  let sinRSun = sqrt(max(1.0 - min((thSun + shiftR) * (thSun + shiftR), 1.0), 0.0));
  let sinTRTSun = sqrt(max(1.0 - min((thSun + shiftTRT) * (thSun + shiftTRT), 1.0), 0.0));
  let sinRLamp = sqrt(max(1.0 - min((thLamp + shiftR) * (thLamp + shiftR), 1.0), 0.0));
  let sinTRTLamp = sqrt(max(1.0 - min((thLamp + shiftTRT) * (thLamp + shiftTRT), 1.0), 0.0));

  let silk = smoothstep(0.0, 0.45, in.memGroom);
  let expR = mix(28.0, 68.0, silk);
  let expTRT = mix(9.5, 22.0, silk);
  let trtTint = sqrt(max(baseLin, vec3f(0.04))) * vec3f(1.22, 0.88, 0.48);
  let specWeight = furMask * (0.28 + 0.72 * tipT) * (1.0 + silk * 0.85);

  let specRSun = pow(max(sinRSun, 1e-5), expR) * (0.048 + 0.115 * silk);
  let specTRTSun = pow(max(sinTRTSun, 1e-5), expTRT) * (0.090 + 0.185 * silk);
  let specRLamp = pow(max(sinRLamp, 1e-5), expR * 0.8) * (0.042 + 0.095 * silk);
  let specTRTLamp = pow(max(sinTRTLamp, 1e-5), expTRT * 0.85) * (0.095 + 0.175 * silk);

  col += (sunCol * (0.25 + 0.75 * shadow) * (vec3f(specRSun) + trtTint * specTRTSun)
       + lampCol * (vec3f(specRLamp) + trtTint * specTRTLamp)) * specWeight;

  // Velvet Fresnel + LL-016 Non-Flipped Backlit Subsurface Rim Glow (ears, cheeks, tail plume, silhouette!)
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let ruffHalo = 1.0 + in.memRuffle * 0.58;
  let rim = pow(max(1.0 - ndv, 1e-5), 2.45) * (0.28 + 0.72 * tipT) * furMask * ruffHalo;
  let velvet = pow(max(1.0 - ndv, 1e-5), 3.4) * (0.16 + 0.22 * silk + 0.14 * in.memRuffle) * furMask * (0.4 + 0.6 * tipT);
  let backSun = pow(max(dot(-V, Lsun), 1e-5), 2.2);
  let backLamp = pow(max(dot(-V, Llamp), 1e-5), 2.0) * lampAtten * 0.80;
  let earGlow = in.coatMeta.w * (0.35 + 0.65 * backSun) * vec3f(1.30, 0.46, 0.26) * (1.0 - night * 0.72);

  let sssDay = mix(vec3f(1.32, 0.90, 0.48), vec3f(1.75, 0.92, 0.34), golden) * rim * (0.18 + 0.84 * backSun);
  let sssNight = vec3f(1.42, 0.74, 0.26) * rim * (0.14 + 0.95 * backLamp)
               + vec3f(0.08, 0.13, 0.28) * rim * 0.34;
  col += mix(sssDay, sssNight, night) * (0.40 + 0.60 * shadow);
  col += earGlow * (0.18 + 0.30 * rim) * (0.35 + 0.65 * shadow);
  col += mix(vec3f(1.0, 0.94, 0.84), vec3f(0.95, 0.70, 0.42), night) * velvet * (0.22 + 0.35 * ambIrr);

  return max(col, vec3f(0.0));
}

@fragment
fn fsBase(in : VSOut) -> @location(0) vec4f {
  // LL-010 uniform mip sampling
  let albSrgb = textureSampleLevel(tAlbedo, sampL, in.uv, 0.0).rgb;
  let mr = textureSampleLevel(tMR, sampL, in.uv, 0.0);
  let furUV = catRestCylUV(in.restPos);
  let furMem = textureSampleLevel(tFurMem, sampFur, furUV, 0.0);
  let effRuffle = clamp(max(furMem.b, F.probeZP.w * 0.92), 0.0, 1.0);
  let furMask = mr.r;
  let rough = clamp(mr.g, 0.025, 0.92);
  let cavityAO = select(mr.a, 1.0, mr.a < 0.01);
  let night = clamp(F.sunDir.w, 0.0, 1.0);
  let golden = clamp(F.probeXP.w, 0.0, 1.0);

  // Exact rest-space dual-eye masks measured from cat_v11_meta.json!
  let pR = in.restPos - V11_EYE_R; // V11_EYE_R
  let nR = safeNorm(vec3f(-0.21173, 0.00982, 0.97728));
  let tR = safeNorm(cross(vec3f(0.0, 1.0, 0.0), nR));
  let eyeGeoR = (1.0 - smoothstep(0.62, 0.94, length(pR / V11_EYE_RAD))) * smoothstep(0.10, 0.42, dot(in.restNorm, nR));

  let pL = in.restPos - V11_EYE_L; // V11_EYE_L
  let nL = safeNorm(vec3f( 0.24111, -0.06013, 0.96863));
  let tL = safeNorm(cross(vec3f(0.0, 1.0, 0.0), nL));
  let eyeGeoL = (1.0 - smoothstep(0.62, 0.94, length(pL / V11_EYE_RAD))) * smoothstep(0.10, 0.42, dot(in.restNorm, nL));

  let eyeGeo = max(eyeGeoR, eyeGeoL);
  let isEyeL = step(eyeGeoR, eyeGeoL);
  let eyeU = clamp(mix(dot(pR, tR) / 0.014, dot(pL, tL) / 0.014, isEyeL), -1.0, 1.0);
  let eyeV = clamp((in.restPos.y - 0.3265) / 0.0265, 0.0, 1.0);

  let albLuma = luma3(albSrgb);
  let isIrisHue = smoothstep(0.025, 0.085, albSrgb.g - albSrgb.b * 0.96) * (1.0 - smoothstep(0.12, 0.24, albSrgb.r - albSrgb.g));
  let isDarkPupil = 1.0 - smoothstep(0.09, 0.22, albLuma);
  let isEyeTex = max(1.0 - smoothstep(0.18, 0.55, furMask), max(isIrisHue, isDarkPupil));
  let eyeMask = eyeGeo * smoothstep(0.22, 0.58, isEyeTex);

  // Clean smooth pupil dilation (only kicks in above resting daylight dilate=0.25 so sunlit emerald eyes stay crystal clear!)
  var albAdj = albSrgb;
  let dilate = clamp(F.furParams.w, 0.0, 1.0);
  let dilateOn = smoothstep(0.28, 0.55, dilate);
  if (dilateOn > 0.01 && eyeMask > 0.15 && isIrisHue > 0.15) {
    let thresh = mix(0.10, 0.40, dilate);
    let pupilExpand = (1.0 - smoothstep(thresh - 0.05, thresh + 0.06, albLuma)) * eyeMask * isIrisHue * dilateOn;
    albAdj = mix(albAdj, vec3f(0.012, 0.010, 0.012), pupilExpand * 0.88);
  }

  // SEAMLESS dual-eye blinking & sleeping eyelid closure (100% lower tear-duct & eyeliner coverage!)
  let blinkAmt = clamp(F.probeYN.w, 0.0, 1.0);
  let lidRad = vec3f(0.0196, 0.0196, 0.0196);
  let lidGeoR = (1.0 - smoothstep(0.68, 1.02, length(pR / lidRad))) * smoothstep(-0.22, 0.18, dot(in.restNorm, nR));
  let lidGeoL = (1.0 - smoothstep(0.68, 1.02, length(pL / lidRad))) * smoothstep(-0.22, 0.18, dot(in.restNorm, nL));
  let lidGeo = max(lidGeoR, lidGeoL);
  var lidCover = 0.0;
  if (blinkAmt > 0.01 && lidGeo > 0.02) {
    let sweepLine = 1.10 - blinkAmt * 1.38;
    let rawLid = smoothstep(sweepLine - 0.14, sweepLine + 0.10, eyeV);
    let fullCloseBoost = smoothstep(0.68, 0.94, blinkAmt);
    let closeMask = mix(max(eyeMask, lidGeo * isEyeTex), 1.0, fullCloseBoost * smoothstep(0.12, 0.52, lidGeo));
    lidCover = rawLid * closeMask * smoothstep(0.03, 0.34, lidGeo);
    let fg = valueNoise3(in.restPos * 380.0) * 0.14 + 0.93;
    let lidFur = mix(vec3f(0.73, 0.47, 0.25), vec3f(0.84, 0.58, 0.34), eyeV) * fg;
    let curveY = 0.20 + 0.20 * eyeU * eyeU;
    let ds = (eyeV - curveY) / 0.064;
    let slitMask = exp(-(ds * ds)) * smoothstep(0.45, 0.90, blinkAmt);
    let closedCol = mix(lidFur, vec3f(0.16, 0.092, 0.056), slitMask * 0.86);
    albAdj = mix(albAdj, closedCol, lidCover);
  }

  let baseLin = srgbToLin(albAdj);
  let N = safeNorm(in.worldNorm);
  let V = safeNorm(F.camPos.xyz - in.worldPos);
  let Lsun = safeNorm(F.sunDir.xyz);
  let toLamp = F.lampPos.xyz - in.worldPos;
  let lampDist = length(toLamp);
  let Llamp = toLamp / max(lampDist, 0.01);
  let lampAtten = F.lampPos.w / (1.0 + lampDist * lampDist * mix(1.42, 4.10, night));

  // Bright warm downy undercoat exposure when ruffled (NO dirty grey-brown oil stain darkening!)
  let underCoatTint = mix(vec3f(0.92, 0.80, 0.66), vec3f(1.04, 0.96, 0.84), effRuffle * 0.72);
  let ruffleUnder = 1.0 - effRuffle * furMask * 0.08;
  let underTint = mix(vec3f(1.0), underCoatTint, furMask * 0.52);
  let underAlbedo = baseLin * underTint * mix(1.0, 0.88, furMask) * ruffleUnder;

  var col = evalFurLighting(in, baseLin, underAlbedo, N, furMask, cavityAO, 0.0, 0.0);

  // Glossy Corneal Eyes & Wet Pink Nose real Cycles room reflections + window mullion catchlight!
  let noseMask = (1.0 - smoothstep(0.10, 0.42, furMask))
               * smoothstep(0.08, 0.16, rough)
               * (1.0 - smoothstep(0.24, 0.40, rough))
               * (1.0 - eyeGeo);
  let glossMask = clamp(eyeMask * (1.0 - lidCover) + noseMask * 0.85, 0.0, 1.0);
  if (glossMask > 0.02) {
    let ndv = clamp(dot(N, V), 0.0, 1.0);
    let f0 = mix(0.04, 0.032, eyeMask);
    let fres = f0 + (1.0 - f0) * pow(max(1.0 - ndv, 1e-5), 5.0);
    let reflDir = reflect(-V, N);
    let envRefl = sampleEnvEquirect(reflDir, night);
    let envGain = mix(0.65, 0.85, eyeMask) * mix(1.0, 0.55, noseMask * (1.0 - eyeMask));
    col += envRefl * fres * envGain * glossMask;

    // Crisp sun & lamp corneal sparkles
    let shadow = sampleShadowPCF(in.lightClip, max(0.0, dot(N, Lsun)));
    let sunCol = mix(mix(vec3f(2.4, 2.0, 1.6), vec3f(2.8, 1.6, 0.8), golden), vec3f(0.10, 0.15, 0.30), night);
    let lampCol = vec3f(3.85, 2.10, 0.90) * lampAtten;
    let specPow = mix(42.0, 260.0, eyeMask * (1.0 - clamp(rough, 0.02, 0.25) * 3.0));
    col += sunCol * pow(max(dot(N, safeNorm(V + Lsun)), 1e-5), specPow) * shadow * glossMask * (0.28 + 1.35 * fres);
    col += lampCol * pow(max(dot(N, safeNorm(V + Llamp)), 1e-5), specPow * 0.72) * glossMask * (0.25 + 1.45 * fres);

    // Sunlit window mullion reflection catchlight inside open glossy eyes (suppressed when eyelids close!)
    let openEyeW = eyeMask * (1.0 - lidCover);
    if (openEyeW > 0.25) {
      let catchW = evalWindowCatchlight(reflDir) * openEyeW;
      let catchDay = mix(vec3f(1.85, 1.80, 1.72), vec3f(2.1, 1.55, 1.05), golden);
      let catchNight = vec3f(0.22, 0.32, 0.56);
      col += mix(catchDay, catchNight, night) * catchW * 0.85;
      // Cozy tiny amber lamp pinpoint glint in dark eyes
      let lampCatch = pow(max(dot(reflDir, Llamp), 1e-5), 96.0) * openEyeW;
      col += vec3f(2.4, 1.45, 0.65) * lampCatch * clamp(F.lampPos.w, 0.0, 1.5);
    }
  }

  return vec4f(max(col, vec3f(0.0)), 1.0);
}

@fragment
fn fsFur(in : VSOut) -> @location(0) vec4f {
  // LL-010 uniform mip sampling BEFORE any early-out discard
  let albSrgb = textureSampleLevel(tAlbedo, sampL, in.uv, 0.0).rgb;
  let mr = textureSampleLevel(tMR, sampL, in.uv, 0.0);
  let furUV = catRestCylUV(in.restPos);
  let furMem = textureSampleLevel(tFurMem, sampFur, furUV, 0.0);
  let furMask = mr.r;
  let cavityAO = select(mr.a, 1.0, mr.a < 0.01);

  // Strictly NO fur shells over glossy eyes, nose & inner lips
  let furMaskGate = smoothstep(0.42, 0.82, furMask);
  let faceFade = clamp(in.coatMeta.y, 0.0, 1.0);
  let tipT = clamp(in.shellH, 0.0, 1.0);
  let shellCount = max(1.0, F.furParams.x);

  // Local coat-aligned 3D rest-space coordinates -> ZERO UV seam tearing & ZERO stretched dots!
  let grainR = coatGrainRest(in.restPos, in.restNorm);
  let acrossR = safeNorm(cross(in.restNorm, grainR));
  let zb = 128.0 / 255.0;
  let memFlow = (furMem.rg - vec2f(zb)) * 2.0;
  let memRuffle = clamp(max(furMem.b, F.probeZP.w * 0.92), 0.0, 1.0);
  let memGroom = furMem.a * (1.0 - F.probeZP.w * 0.75);

  // Soft wavy domain warp + radiating cowlick parting when ruffled (tousled plush tufts, NOT smeared stripes!)
  let warpN = valueNoise3(in.restPos * 28.0 + vec3f(3.7, 9.2, 5.1)) - 0.5;
  let cowlick = (valueNoise3(in.restPos * 19.0 + vec3f(14.1, 2.3, 8.7)) - 0.5) * 0.012 * memRuffle;
  let pRest = in.restPos
    - (grainR * (0.0065 + memFlow.y * 0.008) + acrossR * (memFlow.x * 0.009 + cowlick + warpN * 0.0022)) * tipT;
  let uAlong = dot(pRest, grainR);
  let vAcross = dot(pRest, acrossR);
  let wDepth = dot(pRest, in.restNorm);

  // Variance-preserving AA fade for ultra-fine silk strands (razor-sharp close-up, zero shimmer far!)
  let fwUltra = fwidth(vAcross * 1850.0);
  let ultraFade = 1.0 - smoothstep(0.32, 1.15, fwUltra);
  let fwMicro = fwidth(vAcross * 960.0);
  let microFade = 1.0 - smoothstep(0.45, 1.45, fwMicro);

  // 4-octave ULTRA-FINE feline hair strands (185 / 440 / 960 / 1850 across -> ~0.5mm silk threads up close!)
  let pMacro = vec3f(vAcross * 185.0, uAlong * 34.0, wDepth * 80.0);
  let pMeso  = vec3f(vAcross * 440.0, uAlong * 82.0, wDepth * 140.0);
  let pMicro = vec3f(vAcross * 960.0, uAlong * 185.0, wDepth * 220.0);
  let pUltra = vec3f(vAcross * 1850.0, uAlong * 340.0, wDepth * 340.0);

  let nMacro = valueNoise3(pMacro);
  let nMeso  = valueNoise3(pMeso + vec3f(11.3, 4.7, 2.1));
  let nMicro = mix(0.52, valueNoise3(pMicro + vec3f(27.1, 13.9, 7.3)), microFade);
  let nUltra = mix(0.52, valueNoise3(pUltra + vec3f(43.7, 21.3, 12.9)), ultraFade);

  // When ruffled, lift macro clump contrast so soft separated fluffy tufts & spiky tips emerge naturally!
  let wMacro = mix(0.28, 0.42, memRuffle);
  let wMeso  = mix(0.32, 0.28, memRuffle);
  let wMicro = mix(0.26, 0.20, memRuffle);
  let wUltra = mix(0.14, 0.10, memRuffle);
  let rawH = nMacro * wMacro + nMeso * wMeso + nMicro * wMicro + nUltra * wUltra;
  let hField = clamp((rawH - mix(0.21, 0.19, memRuffle)) * mix(1.72, 1.85, memRuffle), 0.0, 1.0);

  // Delicate Gaussian-tapered silky tips (fuller airy plush tufts & bottlebrush tail when ruffled!)
  let taperPow = mix(0.86, 0.66, memRuffle * 0.88) + (1.0 - memGroom) * 0.08;
  let margin = hField - pow(max(tipT, 1e-4), taperPow) * mix(0.88, 0.82, memRuffle);
  let feather = smoothstep(mix(-0.22, -0.20, memRuffle), mix(0.24, 0.18, memRuffle), margin);
  let strandSoft = mix(0.52, 1.14, hField);
  let shellDensityNorm = clamp(24.0 / max(shellCount, 12.0), 0.30, 1.25);
  let baseOp = mix(0.56, 0.20, tipT) * shellDensityNorm;
  // Visibly fluffy puffed tips on 炸毛 without dark stain buildup!
  let ruffleLift = mix(0.95, 1.38, memRuffle * (0.35 + 0.65 * tipT));
  let alpha = clamp(feather * strandSoft * baseOp * furMaskGate * faceFade * ruffleLift, 0.0, 0.88);
  if (alpha < 0.012) { discard; }

  // Natural orange tabby hair shading (preserves snowy cream-white bib & paws without yellowing!)
  let baseLin = srgbToLin(albSrgb);
  let baseSat = (max(baseLin.r, max(baseLin.g, baseLin.b)) - min(baseLin.r, min(baseLin.g, baseLin.b)))
              / max(max(baseLin.r, max(baseLin.g, baseLin.b)), 1e-4);
  let isWarmFur = smoothstep(0.14, 0.42, baseSat);
  let rootColor = mix(vec3f(0.90, 0.86, 0.82), vec3f(0.92, 0.76, 0.58), isWarmFur);
  let tipColor  = mix(vec3f(1.06, 1.04, 1.02), vec3f(1.12, 1.04, 0.92), isWarmFur);
  let furTint = mix(rootColor, tipColor, pow(max(tipT, 1e-4), 0.62));

  // Plush root-to-tip self-AO + warm bright downy undercoat reveal inside ruffled tuft valleys!
  let rootAO = mix(mix(0.68, 0.78, memRuffle), 1.08, pow(max(tipT, 1e-4), 0.48));
  let tuftShade = mix(0.86, 1.13, nMacro * 0.42 + hField * 0.58);
  let downyGlow = mix(vec3f(1.0), mix(vec3f(1.05, 1.04, 1.02), vec3f(1.16, 1.06, 0.92), isWarmFur), memRuffle * (1.0 - tipT) * 0.52);
  let combSheen = 1.0 + smoothstep(0.15, 0.70, memGroom) * tipT * 0.14;
  let albedo = baseLin * furTint * rootAO * tuftShade * downyGlow * combSheen;

  // Perturb surface normal subtly per tuft so silky locks & ruffled crowns catch luminous directional relief
  let N0 = safeNorm(in.worldNorm);
  let clumpTilt = (nMacro - 0.5) * 0.34 + (nMeso - 0.5) * 0.18 + (nMicro - 0.5) * 0.08;
  let grainW = safeNorm((F.catWorld * vec4f(grainR, 0.0)).xyz);
  let acrossW = safeNorm(cross(N0, grainW));
  let N = safeNorm(N0 + acrossW * clumpTilt * (0.38 + 1.08 * memRuffle));

  let col = evalFurLighting(in, baseLin, albedo, N, furMaskGate, cavityAO, tipT, 1.0);
  return vec4f(col, alpha);
}
