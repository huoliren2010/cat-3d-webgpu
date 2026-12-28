// Hero Orange Tabby (橘猫) Skinned Mesh + 24-Layer Velvety GPU Volumetric Shell Fur (WGSL)
// Round 2 Upgrade:
//  - Plush short-velvet cat coat (0.0068m torso, 0.0022m sleek muzzle/paws, ZERO porcupine spikes!)
//  - Strictly ZERO fur shells over glossy eyes, eyelids & wet pink nose (furMask gating + face distance mask!)
//  - High-density 440x440 aperiodic hair strand tufts (zero sin stripes per LL-019)
//  - True linear-HDR Day + Moody Indigo/2700K Brass Lamp Cozy Night Mode + LL-016 backlit rim glow!

struct FrameUniforms {
  viewProj      : mat4x4f,
  lightViewProj : mat4x4f,
  catWorld      : mat4x4f,
  camPos        : vec4f, // xyz=pos, w=time
  sunDir        : vec4f, // xyz=dir toward sun, w=nightMix [0..1]
  lampPos       : vec4f, // xyz=lamp bulb world pos, w=lampIntensity
  touchPos      : vec4f, // xyz=world hit pos, w=touchStrength [0..1]
  touchDir      : vec4f, // xyz=world stroke vel, w=isComb [0..1]
  furParams     : vec4f, // x=shellCount, y=baseFurLen, z=purrBreath, w=eyeBlink/mood
};

@group(0) @binding(0) var<uniform> F : FrameUniforms;
@group(0) @binding(1) var<storage, read> skinMats : array<mat4x4f>;
@group(0) @binding(2) var sampL : sampler;
@group(0) @binding(3) var sampCmp : sampler_comparison;
@group(0) @binding(4) var tAlbedo : texture_2d<f32>;
@group(0) @binding(5) var tMR : texture_2d<f32>;      // R=furMask, G=roughness, B=metallic
@group(0) @binding(6) var tNormal : texture_2d<f32>;
@group(0) @binding(7) var tFurMem : texture_2d<f32>;  // RG=flow(128/255 bias), B=ruffle, A=groom
@group(0) @binding(8) var tShadow : texture_depth_2d;

struct VSIn {
  @location(0) pos     : vec3f,
  @location(1) norm    : vec3f,
  @location(2) uv      : vec2f,
  @location(3) joints  : vec4u,
  @location(4) weights : vec4f,
  @builtin(instance_index) inst : u32,
};

struct VSOut {
  @builtin(position) clipPos : vec4f,
  @location(0) worldPos : vec3f,
  @location(1) worldNorm : vec3f,
  @location(2) uv : vec2f,
  @location(3) shellH : f32,
  @location(4) restPos : vec3f,
  @location(5) lightClip : vec4f,
  @location(6) memRuffle : f32,
  @location(7) memGroom : f32,
  @location(8) touchIndent : f32,
  @location(9) memFlow : vec2f,
  @location(10) faceKeep : f32,
};

fn wcAmbientCubeEval(xp: vec3f, xn: vec3f, yp: vec3f, yn: vec3f, zp: vec3f, zn: vec3f, n: vec3f) -> vec3f {
  let p = max(n, vec3f(0.0)) * n;
  let m = min(n, vec3f(0.0)) * n;
  let e = (n - n * abs(n)) * 0.5;
  let s = xp * p.x + xn * m.x + yp * p.y + yn * m.y + zp * p.z + zn * m.z;
  let q = s + (xp - xn) * e.x + (yp - yn) * e.y + (zp - zn) * e.z;
  let y = q - s * 0.4;
  return max((y + sqrt(y * y + s * s * 0.09)) * 0.5 + s * 0.36459, vec3f(0.0));
}

fn srgbToLin(c : vec3f) -> vec3f {
  return pow(max(c, vec3f(0.0)), vec3f(2.2));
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

fn sampleShadowPCF(lightClip : vec4f, ndl : f32) -> f32 {
  let proj = lightClip.xyz / max(lightClip.w, 1e-4);
  let uv = vec2f(proj.x * 0.5 + 0.5, 0.5 - proj.y * 0.5);
  if (uv.x < 0.002 || uv.x > 0.998 || uv.y < 0.002 || uv.y > 0.998 || proj.z < 0.0 || proj.z > 1.0) {
    return 1.0;
  }
  let bias = max(0.0022 * (1.0 - ndl), 0.0007);
  let z = proj.z - bias;
  let texel = 1.0 / 2048.0;
  var acc = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      acc += textureSampleCompareLevel(tShadow, sampCmp, uv + vec2f(f32(dx), f32(dy)) * texel * 1.4, z);
    }
  }
  return acc / 9.0;
}

@vertex
fn vsCat(in : VSIn) -> VSOut {
  let m0 = skinMats[in.joints.x];
  let m1 = skinMats[in.joints.y];
  let m2 = skinMats[in.joints.z];
  let m3 = skinMats[in.joints.w];
  let skinM = m0 * in.weights.x + m1 * in.weights.y + m2 * in.weights.z + m3 * in.weights.w;

  // Breathing ribcage expansion on upper torso
  let breath = sin(F.camPos.w * 2.15) * F.furParams.z;
  let torsoMask = smoothstep(0.10, 0.20, in.pos.y) * (1.0 - smoothstep(0.29, 0.38, in.pos.y))
                * (1.0 - smoothstep(0.11, 0.19, abs(in.pos.z)));
  let localP = in.pos + in.norm * (breath * 0.0045 * torsoMask);

  let skPos = skinM * vec4f(localP, 1.0);
  let skNrm = normalize((skinM * vec4f(in.norm, 0.0)).xyz);

  var wp = (F.catWorld * skPos).xyz;
  let wn = normalize((F.catWorld * vec4f(skNrm, 0.0)).xyz);

  let shellCount = max(1.0, F.furParams.x);
  let shellH = f32(in.inst) / shellCount;

  let furMaskRaw = textureSampleLevel(tMR, sampL, in.uv, 0.0).r;
  let furMem = textureSampleLevel(tFurMem, sampL, in.uv, 0.0);
  let ZB = 128.0 / 255.0;
  let memFlow = (furMem.rg - vec2f(ZB)) * 2.0;
  let memRuffle = furMem.b;
  let memGroom = furMem.a;

  // Anatomical smooth velvet length map (glTF rest space: +Z nose, +Y up, -Z tail):
  // - Front of face/muzzle/eyes/chin (z > 0.145, y > 0.23): ULTRA-SLEEK short velvet (0.0 on eyes/nose/lips!)
  // - Lower paws/mittens (y < 0.065): sleek 0.28x velvet so white socks stay neat & cute!
  // - Chest bib/neck/back/belly/tail: lush plush 0.90x..1.25x velvety cat coat!
  let faceDist = smoothstep(0.125, 0.195, in.pos.z) * smoothstep(0.22, 0.29, in.pos.y);
  let frontEyeZone = smoothstep(0.175, 0.215, in.pos.z) * smoothstep(0.26, 0.31, in.pos.y) * (1.0 - smoothstep(0.37, 0.41, in.pos.y));
  let chinCrease = smoothstep(0.145, 0.21, in.pos.z) * (1.0 - smoothstep(0.22, 0.28, in.pos.y)) * smoothstep(0.18, 0.23, in.pos.y);
  let pawSleek = mix(0.30, 1.0, smoothstep(0.035, 0.105, in.pos.y));
  let tailPlush = mix(1.0, 1.28, smoothstep(-0.14, -0.22, in.pos.z) * smoothstep(0.22, 0.34, in.pos.y));
  let faceScale = (1.0 - 0.80 * faceDist) * (1.0 - 0.96 * frontEyeZone) * (1.0 - 0.85 * chinCrease);

  // Soft-flesh dimple indentation under pointer hit
  var indent = 0.0;
  if (F.touchPos.w > 0.01) {
    let dt = length(wp - F.touchPos.xyz);
    let r = 0.072;
    let q = clamp(1.0 - dt / r, 0.0, 1.0);
    indent = q * q * (3.0 - 2.0 * q) * F.touchPos.w;
    wp -= wn * (indent * (0.005 + 0.008 * shellH));
  }

  let effectiveMask = furMaskRaw * smoothstep(0.55, 0.92, furMaskRaw);
  let baseLen = F.furParams.y; // ~0.0062m silky plush domestic shorthair!
  let furLen = min(0.015, baseLen * pawSleek * tailPlush * faceScale * effectiveMask * (1.0 + memRuffle * 1.45 - memGroom * 0.16));

  if (shellH > 0.001 && furLen > 0.0003) {
    let curve = shellH * shellH;
    let refUp = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(wn.y) > 0.9);
    let tangent = normalize(cross(wn, refUp) + vec3f(1e-4));
    let bitangent = normalize(cross(wn, tangent));
    let brushWorld = (tangent * memFlow.x + bitangent * memFlow.y) * 0.0075 * curve * (1.0 - faceDist * 0.85);
    let strokeDrag = F.touchDir.xyz * (indent * 0.012 * curve);
    let gravity = vec3f(0.0, -0.0034, 0.0) * curve * (1.0 - memRuffle * 0.6) * (1.0 - faceDist * 0.8);
    // Natural coat lie sweeping slightly backward (-Z) along the cat's flanks!
    let coatSweep = (F.catWorld * vec4f(0.0, -0.0012, -0.0032, 0.0)).xyz * curve * (1.0 - faceDist * 0.8) * (1.0 - memRuffle * 0.85);
    let ruffSpray = (vec3f(hash31(in.pos * 31.0), hash31(in.pos * 47.0), hash31(in.pos * 61.0)) - vec3f(0.5))
                  * (0.0042 * memRuffle * shellH * (1.0 - faceDist));
    wp += wn * (shellH * furLen) + brushWorld + strokeDrag + gravity + coatSweep + ruffSpray;
  }

  var o : VSOut;
  o.clipPos = F.viewProj * vec4f(wp, 1.0);
  o.worldPos = wp;
  o.worldNorm = wn;
  o.uv = in.uv;
  o.shellH = shellH;
  o.restPos = in.pos;
  o.lightClip = F.lightViewProj * vec4f(wp, 1.0);
  o.memRuffle = memRuffle;
  o.memGroom = memGroom;
  o.touchIndent = indent;
  o.memFlow = memFlow;
  o.faceKeep = (1.0 - 0.92 * frontEyeZone) * (1.0 - 0.80 * chinCrease);
  return o;
}

@fragment
fn fsCat(in : VSOut) -> @location(0) vec4f {
  // LL-010: uniform mip sampling safe across conditional discards
  let albSrgb = textureSampleLevel(tAlbedo, sampL, in.uv, 0.0).rgb;
  let mr = textureSampleLevel(tMR, sampL, in.uv, 0.0);
  let nrmTex = textureSampleLevel(tNormal, sampL, in.uv, 0.0).xyz * 2.0 - vec3f(1.0);
  let furMask = mr.r;
  let rough = clamp(mr.g, 0.04, 0.92);

  var strandSoft = 1.0;
  var tuftShade = 1.0;
  if (in.shellH > 0.001) {
    if (furMask < 0.72 || in.faceKeep < 0.35) { discard; }
    // High-density fine velvety domestic shorthair strands (440x440 + restPos lock, zero sin stripes!)
    let pFine = in.uv * vec2f(420.0, 420.0) + in.restPos.xz * 78.0 - in.memFlow * 1.4 * in.shellH;
    let cell = floor(pFine);
    let f = fract(pFine) - vec2f(0.5);
    let rSeed = hash21(cell);
    let clumpMacro = valueNoise2(in.uv * 72.0 + in.restPos.xy * 18.0);
    let strandLen = mix(0.32, 1.0, rSeed * 0.62 + clumpMacro * 0.38) * (1.0 + in.memRuffle * 0.20);
    // Soft tapered velvet cone (fuller coverage near root, silky fine tip)
    let radius = mix(0.66, 0.14, clamp(in.shellH / max(strandLen, 0.08), 0.0, 1.0));
    let radialDist = length(f);
    if (in.shellH > strandLen || radialDist > radius) { discard; }
    strandSoft = clamp((radius - radialDist) / max(radius, 0.01), 0.0, 1.0);
    tuftShade = mix(0.86, 1.12, clumpMacro * 0.55 + rSeed * 0.45);
  }

  let baseLin = srgbToLin(albSrgb);
  let N0 = normalize(in.worldNorm);
  let N = normalize(N0 + vec3f(nrmTex.x, nrmTex.y, 0.0) * 0.12 * furMask);
  let V = normalize(F.camPos.xyz - in.worldPos);
  let Lsun = normalize(F.sunDir.xyz);
  let night = F.sunDir.w;

  // Plush root-to-tip self-AO (gentle warm cream-apricot undercoat gradient)
  let tipT = clamp(in.shellH, 0.0, 1.0);
  let rootAO = select(1.0, mix(0.68, 1.08, pow(tipT, 0.52)) * mix(0.95, 1.05, strandSoft), in.shellH > 0.001);
  let furTint = mix(vec3f(0.94, 0.80, 0.68), vec3f(1.06, 1.01, 0.94), tipT * (0.4 + 0.6 * furMask));
  let ruffleShadow = 1.0 - in.memRuffle * (1.0 - tipT) * 0.28;
  let albedo = baseLin * furTint * rootAO * tuftShade * ruffleShadow;
  let touchAO = 1.0 - in.touchIndent * 0.18;

  // Crease-free 6-face Ambient Cube (balanced Day + genuinely moody midnight Night!)
  let dayAmb = wcAmbientCubeEval(
    vec3f(0.36, 0.32, 0.28), vec3f(0.22, 0.24, 0.28),
    vec3f(0.34, 0.38, 0.46), vec3f(0.26, 0.22, 0.18),
    vec3f(0.42, 0.37, 0.30), vec3f(0.18, 0.18, 0.20),
    N
  );
  let nightAmb = wcAmbientCubeEval(
    vec3f(0.014, 0.020, 0.044), vec3f(0.010, 0.014, 0.032),
    vec3f(0.018, 0.026, 0.056), vec3f(0.012, 0.010, 0.008),
    vec3f(0.020, 0.028, 0.060), vec3f(0.008, 0.012, 0.024),
    N
  );
  var irr = mix(dayAmb, nightAmb, night);

  let ndlSun = max(0.0, dot(N, Lsun));
  let shadow = sampleShadowPCF(in.lightClip, ndlSun);
  let sunCol = mix(vec3f(2.25, 1.94, 1.56), vec3f(0.09, 0.14, 0.28), night);
  irr += sunCol * (ndlSun * shadow);

  // Warm 2700K Brass Floor Lamp (jewel-like amber pool in Cozy Night mode!)
  let toLamp = F.lampPos.xyz - in.worldPos;
  let lampDist = length(toLamp);
  let Llamp = toLamp / max(lampDist, 0.01);
  let ndlLamp = max(0.0, dot(N, Llamp));
  let lampAtten = F.lampPos.w / (1.0 + lampDist * lampDist * mix(1.4, 2.35, night));
  let lampCol = vec3f(3.8, 2.05, 0.88) * lampAtten;
  irr += lampCol * (0.24 + 0.76 * ndlLamp);

  var col = albedo * irr * touchAO;

  // Glossy Corneal Eyes & Wet Pink Nose sparkle!
  let Hsun = normalize(V + Lsun);
  let Hlamp = normalize(V + Llamp);
  let glossMask = 1.0 - smoothstep(0.12, 0.55, furMask);
  let specPow = mix(18.0, 220.0, glossMask * (1.0 - rough));
  let fres = pow(1.0 - max(0.0, dot(N, V)), 4.0);
  col += sunCol * pow(max(0.0, dot(N, Hsun)), specPow) * shadow * mix(0.10, 1.25, glossMask) * (0.04 + 0.55 * fres * glossMask);
  col += lampCol * pow(max(0.0, dot(N, Hlamp)), specPow * 0.65) * mix(0.12, 1.55, glossMask) * (0.04 + 0.55 * fres * glossMask);
  if (glossMask > 0.35 && rough < 0.16) {
    let catchDir = normalize(vec3f(-0.48, 0.58, 0.66));
    let eyeCatch = pow(max(0.0, dot(reflect(-V, N), catchDir)), 52.0) * mix(1.65, 0.35, night);
    col += vec3f(1.0, 0.97, 0.92) * eyeCatch * glossMask;
  }

  // Marschner silky groomed sheen (smoothly faded — zero sharp UV cutoff edges!)
  let groomFade = smoothstep(0.0, 0.28, in.memGroom) * smoothstep(0.25, 0.72, furMask);
  let T_sh = normalize(cross(N, vec3f(0.0, 1.0, 0.0)) + vec3f(1e-4));
  let th_sh = dot(T_sh, normalize(V + mix(Lsun, Llamp, night)));
  let aniso_sh = pow(max(0.0, sqrt(max(0.0, 1.0 - th_sh * th_sh))), 14.0);
  col += vec3f(1.18, 0.88, 0.50) * aniso_sh * groomFade * 0.20 * (0.4 + 0.6 * tipT);

  // LL-016 Non-Flipped Backlit Fur Rim Subsurface Transmittance (golden halo!)
  let backSun = pow(max(0.0, dot(-V, Lsun)), 2.4);
  let backLamp = pow(max(0.0, dot(-V, Llamp)), 2.2) * lampAtten * 0.72;
  let rim = pow(1.0 - max(0.0, dot(N, V)), 2.6) * (0.30 + 0.70 * tipT) * furMask;
  let sssDay = vec3f(1.38, 0.88, 0.42) * rim * (0.20 + 0.78 * backSun);
  let sssNight = vec3f(1.35, 0.70, 0.24) * rim * (0.14 + 0.92 * backLamp) + vec3f(0.06, 0.11, 0.24) * rim * 0.32;
  col += mix(sssDay, sssNight, night) * (0.45 + 0.55 * shadow);

  return vec4f(max(col, vec3f(0.0)), 1.0);
}
