// Photorealistic Multi-Texture PBR Room Shader v3.0 (WGSL)
// Features:
//  - Exact 6-face Cycles Ambient Cube probes (probeXP..probeZN, blended Day / Golden / Night on CPU)
//  - Real Cycles Equirectangular Reflections (tEnvDay / tEnvNight) for oak parquet, brass lamp,
//    glazed ceramic vase & mug + GGX-like Fresnel specular + wcAboveGeo grazing guard!
//  - Dual-source sunlit window + 2700K pleated brass lamp + golden-hour preset (goldenMix)
//  - emissiveKind == 1: Window glass w/ painted sunlit sky gradient & drifting soft clouds (or indigo moonlit sky + crescent moon!)
//  - emissiveKind == 2: Warm pleated rough-linen lampshade
//  - emissiveKind == 3: Translucent backlit sheer linen curtains (LL-016 non-flipped transmission!)
//  - Alpha-cutout plants (Calathea/Monstera) with LL-016 backlit emerald-leaf translucency!
//  - Soft elongated elliptical cat contact shadow + ambient occlusion underneath cat (catPosRad + catDir)
//  - Red laser dot + subtle rug bounce glow
//  - LL-010 safe: textureSampleLevel(..., 0.0) & textureSampleCompareLevel everywhere!
//
// @group(0) bindings (ALL 6 statically referenced):
//   0: F (RoomFrame uniform, 336 bytes)
//   1: sampL (sampler; linear, repeat U/V for tiled room PBR textures)
//   2: sampCmp (sampler_comparison)
//   3: tShadow (texture_depth_2d, 2048x2048)
//   4: tEnvDay (texture_2d<f32>, equirectangular Cycles day room, sRGB bytes)
//   5: tEnvNight (texture_2d<f32>, equirectangular Cycles night room, sRGB bytes)
//
// @group(1) bindings (ALL 4 statically referenced):
//   0: M (MatParams uniform, 112 bytes)
//   1: tBase (texture_2d<f32>, sRGB bytes)
//   2: tMR (texture_2d<f32>, G=roughness, B=metallic)
//   3: tNorm (texture_2d<f32>, tangent-space normal)

struct RoomFrame {
  viewProj      : mat4x4f, //   0.. 64
  lightViewProj : mat4x4f, //  64..128
  camPos        : vec4f,   // 128..144  xyz = camera world pos, w = time (s)
  sunDir        : vec4f,   // 144..160  xyz = unit dir toward window sun, w = nightMix [0..1]
  sunColor      : vec4f,   // 160..176  rgb = direct sun/moon linear HDR color, w = goldenMix [0..1]
  lampPos       : vec4f,   // 176..192  xyz = lamp bulb world pos, w = lampPower
  laserPos      : vec4f,   // 192..208  xyz = laser dot world pos, w = active [0..1]
  catPosRad     : vec4f,   // 208..224  xyz = cat center world pos, w = contact radius
  catDir        : vec4f,   // 224..240  xyz = cat forward unit dir, w = elongation [0..1]
  probeXP       : vec4f,   // 240..256  rgb = Cycles ambient cube +X (linear), w = 0
  probeXN       : vec4f,   // 256..272  rgb = Cycles ambient cube -X (linear), w = 0
  probeYP       : vec4f,   // 272..288  rgb = Cycles ambient cube +Y (linear), w = 0
  probeYN       : vec4f,   // 288..304  rgb = Cycles ambient cube -Y (linear), w = 0
  probeZP       : vec4f,   // 304..320  rgb = Cycles ambient cube +Z (linear), w = 0
  probeZN       : vec4f,   // 320..336  rgb = Cycles ambient cube -Z (linear), w = 0
}; // Total = 336 bytes (84 f32, strict 16B alignment)

struct MatParams {
  model    : mat4x4f, //   0.. 64
  baseCol  : vec4f,   //  64.. 80  rgb = factor, a = alphaCutoff (0 = opaque)
  pbr      : vec4f,   //  80.. 96  x = roughFactor, y = metalFactor, z = emissiveKind (0/1/2/3), w = isFloorOrRug
  emissive : vec4f,   //  96..112  rgb = emissiveFactor, w = doubleSided
}; // Total = 112 bytes (28 f32)

@group(0) @binding(0) var<uniform> F : RoomFrame;
@group(0) @binding(1) var sampL : sampler;
@group(0) @binding(2) var sampCmp : sampler_comparison;
@group(0) @binding(3) var tShadow : texture_depth_2d;
@group(0) @binding(4) var tEnvDay : texture_2d<f32>;
@group(0) @binding(5) var tEnvNight : texture_2d<f32>;

@group(1) @binding(0) var<uniform> M : MatParams;
@group(1) @binding(1) var tBase : texture_2d<f32>;
@group(1) @binding(2) var tMR   : texture_2d<f32>;
@group(1) @binding(3) var tNorm : texture_2d<f32>;

struct VSIn {
  @location(0) pos  : vec3f,
  @location(1) norm : vec3f,
  @location(2) uv   : vec2f,
};

struct VSOut {
  @builtin(position) clipPos : vec4f,
  @location(0) worldPos  : vec3f,
  @location(1) worldNorm : vec3f,
  @location(2) uv        : vec2f,
  @location(3) lightClip : vec4f,
};

const INV_TWO_PI : f32 = 0.15915494;
const INV_PI : f32 = 0.31830989;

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

fn wcAboveGeo(n : vec3f, g : vec3f, v : vec3f) -> vec3f {
  let vz = dot(v, g);
  let lim = min(0.9 * vz, 0.01);
  if (2.0 * dot(n, v) * dot(n, g) - vz >= lim) { return n; }
  return safeNorm(mix(g, n, 0.42));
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

fn cloudFbm(p : vec2f) -> f32 {
  var sum = 0.0;
  var amp = 0.52;
  var q = p;
  for (var i = 0; i < 4; i++) {
    sum += valueNoise2(q) * amp;
    q = q * 2.06 + vec2f(7.3, 13.1);
    amp *= 0.48;
  }
  return sum;
}

fn sampleShadowPCF(lightClip : vec4f, ndl : f32) -> f32 {
  let proj = lightClip.xyz / max(lightClip.w, 1e-4);
  let suv = vec2f(proj.x * 0.5 + 0.5, 0.5 - proj.y * 0.5);
  if (suv.x < 0.002 || suv.x > 0.998 || suv.y < 0.002 || suv.y > 0.998 || proj.z < 0.0 || proj.z > 1.0) {
    return 1.0;
  }
  let bias = max(0.0020 * (1.0 - ndl), 0.0006);
  let z = proj.z - bias;
  let texel = 1.0 / 2048.0;
  var acc = 0.0;
  for (var dy = -2; dy <= 2; dy++) {
    for (var dx = -2; dx <= 2; dx++) {
      acc += textureSampleCompareLevel(tShadow, sampCmp, suv + vec2f(f32(dx), f32(dy)) * texel * 1.45, z);
    }
  }
  return acc / 25.0;
}

@vertex
fn vsRoom(in : VSIn) -> VSOut {
  let wp = (M.model * vec4f(in.pos, 1.0)).xyz;
  let wn = safeNorm((M.model * vec4f(in.norm, 0.0)).xyz);
  var o : VSOut;
  o.clipPos = F.viewProj * vec4f(wp, 1.0);
  o.worldPos = wp;
  o.worldNorm = wn;
  o.uv = in.uv;
  o.lightClip = F.lightViewProj * vec4f(wp, 1.0);
  return o;
}

@fragment
fn fsRoom(in : VSOut, @builtin(front_facing) ff : bool) -> @location(0) vec4f {
  // LL-010: Sample textures uniformly at mip 0 before any conditional discard
  let baseS = textureSampleLevel(tBase, sampL, in.uv, 0.0);
  let mrS = textureSampleLevel(tMR, sampL, in.uv, 0.0);
  let nrmS = textureSampleLevel(tNorm, sampL, in.uv, 0.0).xyz * 2.0 - vec3f(1.0);
  if (M.baseCol.a > 0.05 && baseS.a < M.baseCol.a) { discard; }

  let night = clamp(F.sunDir.w, 0.0, 1.0);
  let golden = clamp(F.sunColor.w, 0.0, 1.0);
  let time = F.camPos.w;
  let Lsun = safeNorm(F.sunDir.xyz);
  let V = safeNorm(F.camPos.xyz - in.worldPos);
  let eKind = M.pbr.z;

  // emissiveKind == 1: Painted sunlit exterior sky + soft drifting clouds (or moonlit indigo night sky + crescent moon!)
  if (eKind > 0.5 && eKind < 1.5) {
    let h = clamp(1.0 - in.uv.y, 0.0, 1.0);
    let dayZen = mix(vec3f(0.46, 0.72, 1.12), vec3f(0.42, 0.44, 0.78), golden);
    let dayHor = mix(vec3f(2.05, 1.88, 1.58), vec3f(3.25, 1.48, 0.58), golden);
    var daySky = mix(dayHor, dayZen, pow(max(h, 1e-4), 0.72));

    // Soft drifting sunlit cumulus wisps
    let cUV = vec2f(in.uv.x * 2.8 + time * 0.008, in.uv.y * 2.1 - 0.12);
    let cloud = smoothstep(0.44, 0.78, cloudFbm(cUV)) * smoothstep(0.05, 0.42, h);
    let cloudCol = mix(vec3f(2.45, 2.34, 2.12), vec3f(3.40, 1.98, 1.12), golden);
    daySky = mix(daySky, cloudCol, cloud * 0.70);

    // Subtle warm sun-disk bloom halo near window upper-left
    let sunDisk = exp(-length((in.uv - vec2f(0.32, 0.28)) * vec2f(1.3, 1.1)) * 3.8);
    daySky += mix(vec3f(1.4, 1.15, 0.78), vec3f(2.2, 1.05, 0.35), golden) * sunDisk;

    // Moonlit indigo night sky with clean crescent moon & delicate stars
    let nZen = vec3f(0.009, 0.018, 0.054);
    let nHor = vec3f(0.022, 0.038, 0.095);
    var nightSky = mix(nHor, nZen, pow(max(h, 1e-4), 0.75));
    let mp = in.uv - vec2f(0.64, 0.26);
    let moonOuter = smoothstep(0.088, 0.074, length(mp));
    let moonCut = smoothstep(0.072, 0.084, length(mp - vec2f(0.032, 0.020)));
    let crescent = moonOuter * moonCut;
    let moonGlow = exp(-length(mp) * 5.2) * 0.36;
    nightSky += vec3f(0.88, 0.94, 1.18) * crescent * 1.65 + vec3f(0.24, 0.34, 0.58) * moonGlow;
    let starCell = floor(in.uv * vec2f(54.0, 40.0));
    let starHash = hash21(starCell);
    let starPt = fract(in.uv * vec2f(54.0, 40.0)) - vec2f(0.5);
    let star = step(0.978, starHash) * smoothstep(0.18, 0.02, length(starPt))
             * (0.65 + 0.35 * sin(time * 2.2 + starHash * 41.0)) * smoothstep(0.20, 0.55, h);
    nightSky += vec3f(0.75, 0.84, 1.05) * star * 0.85;

    return vec4f(mix(daySky, nightSky, night), 1.0);
  }

  // emissiveKind == 2: Warm pleated rough-linen floor lampshade
  if (eKind > 1.5 && eKind < 2.5) {
    let weave = 0.96 + 0.04 * valueNoise2(in.uv * vec2f(180.0, 120.0));
    let pleat = 0.88 + 0.12 * cos(in.uv.x * 160.0);
    let vGrad = mix(0.82, 1.12, 1.0 - abs(in.uv.y - 0.52) * 1.8);
    let daySh = vec3f(0.94, 0.85, 0.72) * pleat * weave * vGrad;
    let lampGlow = max(night, clamp(F.lampPos.w * 0.42, 0.0, 1.0));
    let ngtSh = vec3f(2.95, 1.52, 0.54) * pleat * weave * vGrad;
    return vec4f(mix(daySh, ngtSh, lampGlow), 1.0);
  }

  // Safe geometric normal + tangent-space micro normal with wcAboveGeo grazing guard
  let geoN = safeNorm(in.worldNorm);
  let albedo = srgbToLin(baseS.rgb * M.baseCol.rgb);
  let rough = clamp(mrS.g * M.pbr.x, 0.06, 0.96);
  let metal = clamp(mrS.b * M.pbr.y, 0.0, 1.0);
  let refUp = select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(geoN.y) > 0.9);
  let tang = safeNorm(cross(geoN, refUp));
  let bitan = safeNorm(cross(geoN, tang));
  let bumped = safeNorm(geoN + (tang * nrmS.x + bitan * nrmS.y) * 0.16 * (1.0 - metal * 0.65));
  let N = wcAboveGeo(bumped, geoN, V);

  // Exact 6-face Cycles ambient cube probes
  let ambIrr = wcAmbientCubeEval(
    F.probeXP.rgb, F.probeXN.rgb,
    F.probeYP.rgb, F.probeYN.rgb,
    F.probeZP.rgb, F.probeZN.rgb,
    N
  );

  let ndlSun = max(0.0, dot(N, Lsun));
  let shadow = sampleShadowPCF(in.lightClip, ndlSun);
  let sunCol = F.sunColor.rgb;

  let toLamp = F.lampPos.xyz - in.worldPos;
  let lDist = length(toLamp);
  let Llamp = toLamp / max(lDist, 0.01);
  let ndlLamp = max(0.0, dot(N, Llamp));
  let lampAtten = F.lampPos.w / (1.0 + lDist * lDist * mix(1.42, 4.10, night));
  let lampCol = vec3f(3.85, 2.08, 0.86) * lampAtten;

  // emissiveKind == 3: Translucent backlit sheer linen curtains (LL-016 non-flipped transmission!)
  if (eKind > 2.5) {
    let weaveL = 0.90 + 0.10 * valueNoise2(in.uv * vec2f(220.0, 260.0));
    let foldShade = 0.72 + 0.28 * clamp(dot(geoN, safeNorm(vec3f(0.65, 0.2, 0.72))) * 0.5 + 0.5, 0.0, 1.0);
    let backSun = pow(max(dot(-V, Lsun), 1e-5), 1.6);
    let backLamp = pow(max(dot(-V, Llamp), 1e-5), 1.8) * lampAtten;
    let linenCol = mix(albedo, vec3f(0.92, 0.88, 0.80), 0.55) * weaveL;

    // Front ambient + rear warm sunlit window glow transmitting cleanly through sheer pleats!
    let frontLit = linenCol * (ambIrr + sunCol * ndlSun * 0.45 + lampCol * (0.14 + 0.86 * ndlLamp));
    let transDay = mix(vec3f(1.85, 1.68, 1.38), vec3f(2.65, 1.48, 0.72), golden)
                 * (0.35 + 0.65 * backSun) * foldShade * weaveL;
    let transNight = vec3f(0.018, 0.032, 0.072) * (0.4 + 0.6 * backSun) * foldShade
                   + vec3f(0.75, 0.38, 0.14) * backLamp * 0.32;
    let sheer = frontLit * mix(0.62, 0.48, night) + mix(transDay, transNight, night) * mix(0.72, 0.42, night);
    return vec4f(max(sheer, vec3f(0.0)), 1.0);
  }

  // Soft elongated elliptical cat contact shadow + ambient occlusion on floor/rug
  var contactAO = 1.0;
  if (M.pbr.w > 0.5 && F.catPosRad.w > 0.01) {
    let rel = in.worldPos.xz - F.catPosRad.xz;
    let fwdRaw = F.catDir.xz;
    let fwdLen = length(fwdRaw);
    let fwd = select(vec2f(0.0, 1.0), fwdRaw / max(fwdLen, 1e-5), fwdLen > 1e-4);
    let right = vec2f(-fwd.y, fwd.x);
    let along = dot(rel, fwd);
    let across = dot(rel, right);
    let elong = mix(1.22, 1.76, clamp(F.catDir.w, 0.0, 1.0));
    let rx = max(0.11, F.catPosRad.w * 0.70);
    let rz = max(0.14, F.catPosRad.w * elong * 0.70);
    let ellD = sqrt((across * across) / (rx * rx) + (along * along) / (rz * rz));
    let yGate = 1.0 - smoothstep(0.08, 0.30, max(in.worldPos.y, 0.0));
    let coreAO = mix(0.36, 1.0, smoothstep(0.18, 1.22, ellD));
    let penumbra = mix(0.76, 1.0, smoothstep(0.32, 1.78, ellD));
    contactAO = mix(1.0, coreAO * penumbra, yGate);
  }

  // Subtle floor/wall corner GI darkening
  let cornerAO = mix(0.76, 1.0, smoothstep(0.0, 0.36, in.worldPos.y));

  // LL-016 non-flipped two-sided optics (green leaf translucency strictly on alpha-cutout plants!)
  let isFoliage = M.baseCol.a > 0.05;
  let isTwoSided = (M.emissive.w > 0.5) || isFoliage;
  var wSide = 1.0;
  var diffIrr = ambIrr * cornerAO;
  if (isTwoSided) {
    wSide = clamp(0.5 + 2.5 * dot(geoN, V), 0.0, 1.0);
    let backAmb = wcAmbientCubeEval(
      F.probeXP.rgb, F.probeXN.rgb,
      F.probeYP.rgb, F.probeYN.rgb,
      F.probeZP.rgb, F.probeZN.rgb,
      -geoN
    );
    diffIrr = mix(backAmb, ambIrr, 0.38 + 0.62 * wSide) * cornerAO;
    if (isFoliage) {
      // Soft backlit leaf vein translucency from left window sun & brass lamp!
      let leafTransSun = pow(max(dot(-V, Lsun), 1e-5), 2.2) * (0.28 + 0.72 * shadow);
      let leafTransLamp = pow(max(dot(-V, Llamp), 1e-5), 2.0) * lampAtten * 0.5;
      diffIrr += (sunCol * leafTransSun + lampCol * leafTransLamp) * vec3f(0.85, 1.15, 0.52) * 0.42;
    }
  }

  diffIrr += sunCol * (select(ndlSun, max(0.0, dot(mix(-geoN, N, wSide), Lsun)), isTwoSided) * shadow);
  diffIrr += lampCol * (0.18 + 0.82 * select(ndlLamp, abs(dot(N, Llamp)), isTwoSided));

  var col = albedo * (1.0 - metal) * diffIrr * contactAO + M.emissive.rgb;

  // Real Cycles equirectangular reflections + GGX-like Fresnel specular (parquet sheen, brass lamp, ceramic!)
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let f0 = mix(vec3f(0.04), albedo, metal);
  let fres = f0 + (vec3f(1.0) - f0) * pow(max(1.0 - ndv, 1e-5), 5.0);
  let reflDir = reflect(-V, N);
  let envRefl = sampleEnvEquirect(reflDir, night);
  let gloss = 1.0 - rough;
  let envWeight = mix(0.18, 1.0, metal) * (gloss * gloss) * contactAO;
  // Softly fade specular on back faces of non-flipped two-sided meshes (LL-016)
  let frontSpecGate = select(1.0, wSide * smoothstep(-0.05, 0.22, dot(geoN, Lsun)), isTwoSided);
  col += envRefl * fres * envWeight * frontSpecGate;

  let sp = mix(128.0, 10.0, rough);
  let specSun = pow(max(dot(N, safeNorm(V + Lsun)), 1e-5), sp) * shadow * (0.24 + 0.76 * gloss);
  let specLamp = pow(max(dot(N, safeNorm(V + Llamp)), 1e-5), sp * 0.82) * (0.24 + 0.76 * gloss);
  col += (sunCol * specSun + lampCol * specLamp) * fres * frontSpecGate;

  // Red glowing laser dot + subtle warm bounce glow on rug/floor
  if (F.laserPos.w > 0.04 && M.pbr.w > 0.5) {
    let dl = length(in.worldPos - F.laserPos.xyz);
    let core = exp(-dl * dl * 2800.0);
    let halo = exp(-dl * dl * 200.0) * 0.44;
    let bounce = exp(-dl * dl * 18.0) * 0.09;
    col += vec3f(5.2, 0.22, 0.10) * (core + halo) * F.laserPos.w;
    col += albedo * vec3f(2.2, 0.18, 0.08) * bounce * F.laserPos.w;
  }

  return vec4f(max(col, vec3f(0.0)), 1.0);
}
