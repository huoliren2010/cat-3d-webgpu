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
//   0: F (RoomFrame uniform, 352 bytes)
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
  probeXP       : vec4f,   // 240..256  rgb = Cycles ambient cube +X (linear), w = tvChannel (0..3)
  probeXN       : vec4f,   // 256..272  rgb = Cycles ambient cube -X (linear), w = drinkRipple [0..1]
  probeYP       : vec4f,   // 272..288  rgb = Cycles ambient cube +Y (linear), w = 0
  probeYN       : vec4f,   // 288..304  rgb = Cycles ambient cube -Y (linear), w = 0
  probeZP       : vec4f,   // 304..320  rgb = Cycles ambient cube +Z (linear), w = 0
  probeZN       : vec4f,   // 320..336  rgb = Cycles ambient cube -Z (linear), w = 0
  tvGlow        : vec4f,   // 336..352  rgb = dynamic TV screen bounce color, w = 1 if TV on
}; // Total = 352 bytes (88 f32, strict 16B alignment)

struct MatParams {
  model    : mat4x4f, //   0.. 64
  baseCol  : vec4f,   //  64.. 80  rgb = factor, a = alphaCutoff (0 = opaque)
  pbr      : vec4f,   //  80.. 96  x = roughFactor, y = metalFactor, z = emissiveKind (0..5), w = isFloorOrRug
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
  let az = select(atan2(n.z, n.x), 0.0, abs(n.x) < 1e-6 && abs(n.z) < 1e-6);
  let u = az * INV_TWO_PI + 0.5;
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
fn fsRoom(in : VSOut) -> @location(0) vec4f {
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
    let mp = in.uv - vec2f(0.62, 0.36);
    let moonOuter = 1.0 - smoothstep(0.074, 0.088, length(mp));
    let moonCut = smoothstep(0.072, 0.084, length(mp - vec2f(0.032, 0.020)));
    let crescent = moonOuter * moonCut;
    let moonGlow = exp(-length(mp) * 5.2) * 0.36;
    nightSky += vec3f(0.88, 0.94, 1.18) * crescent * 1.65 + vec3f(0.24, 0.34, 0.58) * moonGlow;
    let starCell = floor(in.uv * vec2f(54.0, 40.0));
    let starHash = hash21(starCell);
    let starPt = fract(in.uv * vec2f(54.0, 40.0)) - vec2f(0.5);
    let star = step(0.978, starHash) * (1.0 - smoothstep(0.02, 0.18, length(starPt)))
             * (0.65 + 0.35 * sin(time * 2.2 + starHash * 41.0)) * smoothstep(0.20, 0.55, h);
    nightSky += vec3f(0.75, 0.84, 1.05) * star * 0.85;

    return vec4f(mix(daySky, nightSky, night), 1.0);
  }

  // emissiveKind == 2: Warm pleated rough-linen floor lampshade
  if (eKind > 1.5 && eKind < 2.5) {
    let weave = 0.96 + 0.04 * valueNoise2(in.uv * vec2f(180.0, 120.0));
    let pleat = 0.88 + 0.12 * cos(in.uv.x * 160.0);
    let vGrad = mix(0.82, 1.12, clamp(1.0 - abs(in.uv.y - 0.52) * 1.8, 0.0, 1.0));
    let daySh = vec3f(0.94, 0.85, 0.72) * pleat * weave * vGrad;
    let lampGlow = max(night, clamp(F.lampPos.w * 0.42, 0.0, 1.0));
    let ngtSh = vec3f(2.95, 1.52, 0.54) * pleat * weave * vGrad;
    return vec4f(mix(daySh, ngtSh, lampGlow), 1.0);
  }

  // emissiveKind == 4: Real-time 4-channel Smart Cat TV (0=OLED Off, 1=Birds, 2=Fireplace, 3=Aquarium!)
  if (eKind > 3.5 && eKind < 4.5) {
    let ch = F.probeXP.w;
    let uv = vec2f(clamp(in.uv.x, 0.0, 1.0), clamp(1.0 - in.uv.y, 0.0, 1.0)); // uv.y=1 top, 0 bottom
    let refl = sampleEnvEquirect(reflect(-V, safeNorm(in.worldNorm)), night);
    let ndvTv = clamp(dot(safeNorm(in.worldNorm), V), 0.0, 1.0);
    let fresTv = 0.04 + 0.55 * pow(max(1.0 - ndvTv, 1e-5), 4.0);
    if (ch < 0.5) {
      return vec4f(vec3f(0.015, 0.016, 0.020) + refl * fresTv * 0.65, 1.0);
    }
    var scr = vec3f(0.0);
    if (ch < 1.5) {
      // Channel 1: Sunlit Garden Window "Cat TV" — strict ascending smoothstep, leaves hugging branch, expressive songbirds!
      let skyG = mix(vec3f(1.22, 1.38, 1.18), vec3f(0.42, 0.80, 1.38), pow(max(uv.y, 1e-4), 0.72));
      let cl = smoothstep(0.46, 0.78, cloudFbm(vec2f(uv.x * 3.0 + time * 0.018, uv.y * 2.0)));
      scr = mix(skyG, vec3f(1.92, 1.88, 1.76), cl * 0.58);
      scr += vec3f(1.35, 1.10, 0.65) * exp(-length(uv - vec2f(0.76, 0.76)) * 3.6) * 0.52;
      let hillFar = 1.0 - smoothstep(-0.015, 0.015, uv.y - (0.31 + 0.055 * sin(uv.x * 4.4 + 1.2)));
      scr = mix(scr, vec3f(0.28, 0.48, 0.28), hillFar);
      let hillNear = 1.0 - smoothstep(-0.015, 0.015, uv.y - (0.20 + 0.05 * sin(uv.x * 5.8)));
      scr = mix(scr, vec3f(0.14, 0.31, 0.13), hillNear);
      // Curved tapered tree branch with smooth end fade (no blunt step cut)
      let branchY = 0.24 + 0.18 * uv.x + 0.025 * sin(uv.x * 7.0) + 0.008 * sin(time * 1.1 + uv.x * 4.0);
      let bw = max(0.007, 0.022 - uv.x * 0.016);
      let brFade = 1.0 - smoothstep(0.62, 0.76, uv.x);
      let br = (1.0 - smoothstep(0.004, bw, abs(uv.y - branchY))) * brFade;
      scr = mix(scr, vec3f(0.12, 0.08, 0.05), br);
      for (var li = 0; li < 6; li++) {
        let fl = f32(li);
        let lx = 0.08 + fl * 0.11;
        let ly = 0.24 + 0.18 * lx + 0.025 * sin(lx * 7.0) + 0.018 + 0.008 * sin(time * 1.4 + fl);
        let leaf = 1.0 - smoothstep(0.022, 0.072, length((uv - vec2f(lx, ly)) * vec2f(1.2, 1.65)));
        scr = mix(scr, mix(vec3f(0.16, 0.42, 0.15), vec3f(0.32, 0.58, 0.20), fract(fl * 0.37)), leaf * 0.76);
      }
      // 3 fluttering songbirds (head, body, tail, tapered flapping wings, dark eye + golden beak!)
      for (var bi = 0; bi < 3; bi++) {
        let fb = f32(bi);
        let spd = 0.075 + fb * 0.028;
        let bx = fract(time * spd + fb * 0.37) * 1.28 - 0.14;
        let by = 0.50 + fb * 0.13 + 0.042 * sin(time * (1.8 + fb * 0.4) + fb * 2.1);
        let dp = (uv - vec2f(bx, by)) * vec2f(1.75, 1.0);
        let body = 1.0 - smoothstep(0.016, 0.036, length(dp * vec2f(0.76, 1.38)));
        let head = 1.0 - smoothstep(0.009, 0.022, length(dp - vec2f(0.042, 0.016)));
        let tail = 1.0 - smoothstep(0.005, 0.020, length((dp - vec2f(-0.058, -0.008)) * vec2f(0.75, 1.8)));
        let flap = sin(time * (13.0 + fb * 3.0) + fb) * 0.030;
        let wingTip = 1.0 - smoothstep(0.055, 0.088, abs(dp.x));
        let wing = (1.0 - smoothstep(0.005, 0.020, abs(dp.y - flap * (1.0 - abs(dp.x) * 8.0) - abs(dp.x) * 0.30))) * wingTip;
        let birdShade = 0.78 + 0.22 * clamp(dp.y * 22.0 + 0.5, 0.0, 1.0);
        let birdCol = select(vec3f(0.92, 0.42, 0.14), vec3f(0.18, 0.50, 0.86), bi == 1) * birdShade;
        let mB = clamp(body + head + tail + wing, 0.0, 1.0);
        scr = mix(scr, birdCol, mB);
        let eye = 1.0 - smoothstep(0.0025, 0.005, length(dp - vec2f(0.050, 0.020)));
        scr = mix(scr, vec3f(0.03, 0.03, 0.03), eye);
      }
    } else if (ch < 2.5) {
      // Channel 2: Cozy Brick Hearth Fireplace — aspect-corrected bricks/sparks, balanced HDR flames, logs beneath!
      let glowBg = exp(-length((uv - vec2f(0.5, 0.24)) * vec2f(1.2, 1.0)) * 2.1);
      scr = mix(vec3f(0.035, 0.020, 0.015), vec3f(0.24, 0.09, 0.03), glowBg);
      let bRow = floor(uv.y * 9.0);
      let bX = fract(uv.x * 9.5 + step(0.5, fract(bRow * 0.5)) * 0.5);
      let bY = fract(uv.y * 9.0);
      let mX = 1.0 - smoothstep(0.02, 0.075, min(bX, 1.0 - bX));
      let mY = 1.0 - smoothstep(0.02, 0.095, min(bY, 1.0 - bY));
      let mortar = max(mX, mY);
      let archD = length((uv - vec2f(0.5, 0.36)) * vec2f(1.08, 1.12));
      let hearthMask = smoothstep(0.42, 0.48, archD);
      scr = mix(scr, vec3f(0.16, 0.065, 0.04) * (1.0 - mortar * 0.65) + vec3f(0.18, 0.06, 0.02) * glowBg, hearthMask * 0.80);
      // Crossed firewood logs (drawn beneath dancing flames!)
      let endL = 1.0 - smoothstep(0.16, 0.20, abs(uv.x - 0.44));
      let endR = 1.0 - smoothstep(0.16, 0.20, abs(uv.x - 0.56));
      let logL = (1.0 - smoothstep(0.024, 0.052, abs(uv.y - (0.13 + (uv.x - 0.42) * 0.16)))) * endL;
      let logR = (1.0 - smoothstep(0.024, 0.052, abs(uv.y - (0.13 - (uv.x - 0.58) * 0.16)))) * endR;
      let n1 = cloudFbm(vec2f(uv.x * 7.5, uv.y * 5.8 - time * 2.9));
      let n2 = cloudFbm(vec2f(uv.x * 11.5 + 4.2, uv.y * 8.2 - time * 4.2));
      scr = mix(scr, vec3f(0.09, 0.042, 0.020) + vec3f(0.95, 0.28, 0.05) * smoothstep(0.52, 0.90, n1) * 0.55, max(logL, logR) * 0.92);
      // 3 gently swaying flame tongues capped cleanly so AgX never clips flat white
      var flOut = vec3f(0.0);
      for (var fi = 0; fi < 3; fi++) {
        let off = (f32(fi) - 1.0) * 0.115;
        let tall = select(0.50, 0.66, fi == 1);
        let sway = sin(time * (3.2 + f32(fi) * 0.7) + uv.y * 6.0) * 0.045 * max(0.0, uv.y - 0.10);
        let fx = (uv.x - (0.5 + off + sway)) * select(3.6, 2.8, fi == 1);
        let wOuter = max(0.03, 0.56 - max(0.0, uv.y - 0.10) * (0.70 / tall));
        let wInner = max(0.02, 0.27 - max(0.0, uv.y - 0.10) * 0.42);
        let fShape = (1.0 - smoothstep(0.0, wOuter, max(0.0, abs(fx) + (n1 - 0.5) * 0.30 + (n2 - 0.5) * 0.16)))
                   * smoothstep(0.08, 0.18, uv.y) * (1.0 - smoothstep(tall * 0.48, tall + 0.08, uv.y));
        let fCore = (1.0 - smoothstep(0.0, wInner, max(0.0, abs(fx) + (n2 - 0.5) * 0.14)))
                  * smoothstep(0.09, 0.19, uv.y) * (1.0 - smoothstep(0.24, 0.46, uv.y));
        flOut += vec3f(1.45, 0.42, 0.06) * fShape + vec3f(1.85, 1.18, 0.42) * fCore;
      }
      scr += min(flOut, vec3f(3.2, 1.95, 0.78));
      for (var si = 0; si < 6; si++) {
        let fs = f32(si);
        let sy = fract(time * (0.28 + fs * 0.04) + fs * 0.17) * 0.72 + 0.12;
        let sx = 0.5 + sin(time * 2.2 + fs * 3.1) * 0.14 + (fs - 2.5) * 0.026;
        let sd = length((uv - vec2f(sx, sy)) * vec2f(1.78, 1.0));
        scr += vec3f(2.1, 1.05, 0.24) * exp(-sd * 68.0) * (1.0 - sy);
      }
    } else {
      // Channel 3: Shimmering Zen Goldfish Aquarium — aspect-corrected bubbles, smooth pebbles, natural koi w/ eyes!
      let caust = pow(max(0.5 + 0.5 * sin(uv.x * 32.0 + sin(uv.y * 16.0 + time * 1.4) * 1.3), 1e-5), 6.0) * smoothstep(0.28, 0.95, uv.y);
      scr = mix(vec3f(0.015, 0.14, 0.26), vec3f(0.05, 0.48, 0.64), uv.y) + vec3f(0.32, 0.70, 0.86) * caust * 0.22;
      let sand = 1.0 - smoothstep(0.04, 0.11, uv.y + 0.016 * sin(uv.x * 8.5));
      scr = mix(scr, vec3f(0.56, 0.46, 0.32) * (0.88 + 0.12 * valueNoise2(uv * 28.0)), sand);
      // Smooth river pebbles nestled on sand bed
      for (var pi = 0; pi < 5; pi++) {
        let fp = f32(pi);
        let pd = (uv - vec2f(0.16 + fp * 0.17, 0.055 + 0.01 * sin(fp * 2.7))) * vec2f(1.5, 2.8);
        let peb = 1.0 - smoothstep(0.032, 0.055, length(pd));
        scr = mix(scr, vec3f(0.30, 0.28, 0.25) * (0.85 + 0.25 * fract(fp * 0.43)), peb * 0.85);
      }
      // Gently tapered undulating kelp blades
      for (var ki = 0; ki < 5; ki++) {
        let fk = f32(ki);
        let kh = 0.38 + 0.16 * sin(fk * 2.1 + 0.5);
        let kx = 0.10 + fk * 0.20 + 0.018 * sin(time * 1.1 + uv.y * 5.0 + fk * 1.4);
        let kw = max(0.005, 0.018 * (1.0 - 0.55 * clamp(uv.y / kh, 0.0, 1.0)));
        let kFade = 1.0 - smoothstep(kh - 0.05, kh, uv.y);
        let kelp = (1.0 - smoothstep(0.003, kw, abs(uv.x - kx))) * kFade;
        scr = mix(scr, mix(vec3f(0.07, 0.34, 0.17), vec3f(0.14, 0.50, 0.24), uv.y), kelp * 0.84);
      }
      // 4 always-visible calico & golden koi (smoothly turning scale, natural luminance, tiny eyes!)
      for (var fi = 0; fi < 4; fi++) {
        let ff = f32(fi);
        let phase = time * (0.28 + ff * 0.05) + ff * 1.55;
        let dirRaw = cos(phase);
        let dirS = select(-1.0, 1.0, dirRaw >= 0.0);
        let turnScale = 0.55 + 0.45 * abs(dirRaw); // gently foreshortens while turning!
        let fx = 0.5 + 0.34 * sin(phase);
        let fy = 0.28 + ff * 0.15 + 0.025 * sin(time * 1.4 + ff * 2.2);
        let dp = (uv - vec2f(fx, fy)) * vec2f(1.65 / turnScale, 1.0);
        let sway = 0.014 * sin(time * 10.0 + ff);
        let body = 1.0 - smoothstep(0.020, 0.060, length(dp * vec2f(0.60, 1.52)));
        let fin = 1.0 - smoothstep(0.010, 0.042, length((dp - vec2f(-dirS * 0.088, sway)) * vec2f(0.85, 1.40)));
        let spot = 1.0 - smoothstep(0.008, 0.024, length(dp - vec2f(dirS * 0.020, 0.008)));
        let koiBase = select(vec3f(1.05, 0.38, 0.09), vec3f(1.18, 1.12, 1.00), fi == 1 || fi == 3);
        let koiCol = mix(koiBase, vec3f(1.08, 0.24, 0.07), spot * select(0.0, 0.9, fi == 1 || fi == 3));
        scr = mix(scr, koiCol, clamp(fin * 0.72 + body, 0.0, 1.0));
        let kEye = 1.0 - smoothstep(0.0025, 0.006, length(dp - vec2f(dirS * 0.048, 0.010)));
        scr = mix(scr, vec3f(0.03, 0.04, 0.05), kEye);
      }
      // Aspect-corrected delicate rising bubbles
      for (var bi = 0; bi < 5; bi++) {
        let fb = f32(bi);
        let by = fract(time * (0.14 + fb * 0.025) + fb * 0.21) * 0.86 + 0.10;
        let bx = 0.18 + fb * 0.15 + 0.012 * sin(time * 2.6 + fb);
        let bd = length((uv - vec2f(bx, by)) * vec2f(1.78, 1.0));
        scr += vec3f(0.45, 0.78, 0.92) * (1.0 - smoothstep(0.003, 0.009, abs(bd - 0.014))) * 0.34;
      }
    }
    let edgeVig = smoothstep(0.0, 0.035, uv.x) * smoothstep(0.0, 0.035, 1.0 - uv.x) * smoothstep(0.0, 0.045, uv.y) * smoothstep(0.0, 0.045, 1.0 - uv.y);
    return vec4f(scr * (0.28 + 0.72 * edgeVig) + refl * fresTv * 0.14, 1.0);
  }

  // emissiveKind == 5: Physically lit translucent drinking water with exact radial ripple derivative!
  if (eKind > 4.5 && eKind < 5.5) {
    let rp = (in.uv - vec2f(0.5)) * 2.0;
    let dR = max(length(rp), 1e-4);
    let rDir = rp / dR;
    let ripAmp = 0.018 + 0.095 * clamp(F.probeXN.w, 0.0, 1.0);
    let dWave = cos(dR * 22.0 - time * 6.5) * exp(-dR * 2.4) * ripAmp;
    let Nw = safeNorm(vec3f(-rDir.x * dWave, 1.0, -rDir.y * dWave));
    let ambW = wcAmbientCubeEval(F.probeXP.rgb, F.probeXN.rgb, F.probeYP.rgb, F.probeYN.rgb, F.probeZP.rgb, F.probeZN.rgb, Nw);
    let shW = sampleShadowPCF(in.lightClip, max(0.0, dot(Nw, Lsun)));
    let toLampW = F.lampPos.xyz - in.worldPos;
    let lDistW = length(toLampW);
    let LlampW = toLampW / max(lDistW, 0.01);
    let lampAttW = F.lampPos.w / (1.0 + lDistW * lDistW * mix(1.42, 4.10, night));
    let lampColW = vec3f(3.85, 2.08, 0.86) * lampAttW;
    let reflW = sampleEnvEquirect(reflect(-V, Nw), night);
    let fresW = 0.05 + 0.80 * pow(max(1.0 - clamp(dot(Nw, V), 0.0, 1.0), 1e-5), 4.0);
    let waterIrr = ambW + F.sunColor.rgb * max(0.0, dot(Nw, Lsun)) * shW + lampColW * max(0.0, dot(Nw, LlampW));
    let baseW = vec3f(0.36, 0.56, 0.62) * waterIrr;
    let specSunW = pow(max(dot(Nw, safeNorm(V + Lsun)), 1e-5), 96.0) * F.sunColor.rgb * shW * 0.55;
    let specLampW = pow(max(dot(Nw, safeNorm(V + LlampW)), 1e-5), 72.0) * lampColW * 0.45;
    return vec4f(mix(baseW, reflW, clamp(fresW, 0.14, 0.86)) + specSunW + specLampW, clamp(0.34 + fresW * 0.52, 0.34, 0.84));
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

  // Dynamic TV Screen bounce glow across living-room rug, parquet & front sofa face!
  if (F.tvGlow.w > 0.05) {
    let tvPos = vec3f(0.0, 0.87, 2.90);
    let toSurf = in.worldPos - tvPos;
    let tDist = max(length(toSurf), 0.25);
    let tDir = toSurf / tDist;
    let frontLobe = max(0.0, -tDir.z); // shines strictly toward -Z!
    let tvAtten = frontLobe * frontLobe / (1.0 + tDist * tDist * 0.48);
    let tvNdl = max(0.10, dot(N, -tDir));
    col += albedo * (1.0 - metal) * F.tvGlow.rgb * tvAtten * tvNdl * mix(0.28, 0.92, night);
  }

  return vec4f(max(col, vec3f(0.0)), 1.0);
}
