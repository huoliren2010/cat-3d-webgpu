// Cozy Sunlit Living Room & Interactive Toys PBR Shader (WGSL) — Round 2 Lookdev
// Balanced Day exposure (rich warm oak floor + detailed cream braided rug!),
// TRUE Moody Night Bedroom (deep velvet indigo shadows + moonlit window + tight 2700K brass lamp pool!)

struct FrameUniforms {
  viewProj      : mat4x4f,
  lightViewProj : mat4x4f,
  catWorld      : mat4x4f,
  camPos        : vec4f,
  sunDir        : vec4f,
  lampPos       : vec4f,
  laserPos      : vec4f,
  touchPos      : vec4f,
  catPosRad     : vec4f,
};

@group(0) @binding(0) var<uniform> F : FrameUniforms;
@group(0) @binding(1) var sampCmp : sampler_comparison;
@group(0) @binding(2) var tShadow : texture_depth_2d;

struct VSIn {
  @location(0) pos   : vec3f,
  @location(1) norm  : vec3f,
  @location(2) uv    : vec2f,
  @location(3) matId : f32,
};

struct VSOut {
  @builtin(position) clipPos : vec4f,
  @location(0) worldPos : vec3f,
  @location(1) worldNorm : vec3f,
  @location(2) uv : vec2f,
  @location(3) matId : f32,
  @location(4) lightClip : vec4f,
};

fn hash21(p : vec2f) -> f32 {
  let q = fract(p * vec2f(127.1, 311.7));
  let r = q + dot(q, q + 34.12);
  return fract(r.x * r.y);
}

fn vnoise(p : vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2f(1.0, 0.0)), u.x),
             mix(hash21(i + vec2f(0.0, 1.0)), hash21(i + vec2f(1.0, 1.0)), u.x), u.y);
}

fn fbm(p : vec2f) -> f32 {
  var v = 0.0;
  var a = 0.5;
  var q = p;
  for (var i = 0; i < 3; i++) {
    v += a * vnoise(q);
    q *= 2.07;
    a *= 0.5;
  }
  return v;
}

fn wcAmbientCubeEval(xp: vec3f, xn: vec3f, yp: vec3f, yn: vec3f, zp: vec3f, zn: vec3f, n: vec3f) -> vec3f {
  let p = max(n, vec3f(0.0)) * n;
  let m = min(n, vec3f(0.0)) * n;
  let e = (n - n * abs(n)) * 0.5;
  let s = xp * p.x + xn * m.x + yp * p.y + yn * m.y + zp * p.z + zn * m.z;
  let q = s + (xp - xn) * e.x + (yp - yn) * e.y + (zp - zn) * e.z;
  let y = q - s * 0.4;
  return max((y + sqrt(y * y + s * s * 0.09)) * 0.5 + s * 0.36459, vec3f(0.0));
}

fn sampleShadowPCF(lightClip : vec4f, ndl : f32) -> f32 {
  let proj = lightClip.xyz / max(lightClip.w, 1e-4);
  let uv = vec2f(proj.x * 0.5 + 0.5, 0.5 - proj.y * 0.5);
  if (uv.x < 0.002 || uv.x > 0.998 || uv.y < 0.002 || uv.y > 0.998 || proj.z < 0.0 || proj.z > 1.0) {
    return 1.0;
  }
  let bias = max(0.0020 * (1.0 - ndl), 0.0006);
  let z = proj.z - bias;
  let texel = 1.0 / 2048.0;
  var acc = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      acc += textureSampleCompareLevel(tShadow, sampCmp, uv + vec2f(f32(dx), f32(dy)) * texel * 1.9, z);
    }
  }
  return acc / 9.0;
}

@vertex
fn vsRoom(in : VSIn) -> VSOut {
  var o : VSOut;
  o.clipPos = F.viewProj * vec4f(in.pos, 1.0);
  o.worldPos = in.pos;
  o.worldNorm = in.norm;
  o.uv = in.uv;
  o.matId = in.matId;
  o.lightClip = F.lightViewProj * vec4f(in.pos, 1.0);
  return o;
}

@fragment
fn fsRoom(in : VSOut) -> @location(0) vec4f {
  let night = F.sunDir.w;
  let N = normalize(in.worldNorm);
  let V = normalize(F.camPos.xyz - in.worldPos);
  let Lsun = normalize(F.sunDir.xyz);
  let m = i32(round(in.matId));

  // Window pane: sunlit warm morning sheer curtain vs starry midnight blue moonlit window!
  if (m == 5) {
    let curt = 0.86 + 0.14 * fbm(vec2f(in.uv.x * 26.0, in.uv.y * 2.5));
    let sunHot = pow(max(0.0, 1.0 - length(in.uv - vec2f(0.45, 0.42)) * 1.25), 2.5);
    let dayWin = mix(vec3f(0.76, 0.86, 1.02), vec3f(2.65, 2.28, 1.68), sunHot) * curt;
    // Midnight moon + deep cobalt sky
    let moonD = length((in.uv - vec2f(0.68, 0.28)) * vec2f(1.2, 1.0));
    let moonDisc = smoothstep(0.085, 0.068, moonD);
    let moonHalo = exp(-moonD * 5.2) * 0.42;
    let nightWin = (vec3f(0.012, 0.025, 0.072) + vec3f(0.24, 0.34, 0.56) * moonHalo + vec3f(1.35, 1.38, 1.28) * moonDisc) * curt;
    return vec4f(mix(dayWin, nightWin, night), 1.0);
  }

  // Brass lampshade
  if (m == 8) {
    let weave = 0.90 + 0.10 * fbm(in.uv * vec2f(32.0, 18.0));
    let shadeDay = vec3f(0.74, 0.65, 0.52) * weave;
    let shadeNight = vec3f(2.35, 1.22, 0.42) * weave;
    return vec4f(mix(shadeDay, shadeNight, max(night, F.lampPos.w * 0.25)), 1.0);
  }

  var albedo = vec3f(0.35);
  var rough = 0.78;
  var metal = 0.0;

  if (m == 0) {
    // Rich warm honey-oak parquet planks
    let p = in.worldPos.xz * vec2f(2.6, 0.82);
    let row = floor(p.y);
    let stagger = (row % 2.0) * 0.5;
    let cell = vec2f(fract(p.x + stagger), fract(p.y));
    let plankSeed = hash21(vec2f(floor(p.x + stagger), row));
    let grain = fbm(vec2f(p.x * 2.4, p.y * 28.0) + plankSeed * 12.0);
    let seam = smoothstep(0.0, 0.024, min(cell.x, 1.0 - cell.x)) * smoothstep(0.0, 0.034, min(cell.y, 1.0 - cell.y));
    let oakA = vec3f(0.18, 0.105, 0.055);
    let oakB = vec3f(0.32, 0.20, 0.105);
    albedo = mix(oakA, oakB, grain * 0.72 + plankSeed * 0.28) * mix(0.45, 1.0, seam);
    rough = mix(0.28, 0.44, grain);
  } else if (m == 1) {
    // Organic plush cream bouclé wool rug (aperiodic multi-octave weave, ZERO dot grid!)
    let wCoord = in.worldPos.xz;
    let warp = vec2f(fbm(wCoord * 4.2 + vec2f(1.3, 5.7)), fbm(wCoord * 4.2 + vec2f(7.1, 2.4)));
    let plush = fbm(wCoord * 16.0 + warp * 1.4);
    let nap = fbm(wCoord * 48.0 + vec2f(warp.y, warp.x) * 2.1);
    let edgeD = max(abs(in.uv.x - 0.5), abs(in.uv.y - 0.5)) * 2.0;
    let border = smoothstep(0.84, 0.90, edgeD) * (1.0 - smoothstep(0.92, 0.96, edgeD));
    albedo = mix(vec3f(0.32, 0.275, 0.228), vec3f(0.50, 0.445, 0.375), plush * 0.62 + nap * 0.38);
    albedo = mix(albedo, vec3f(0.24, 0.20, 0.16), border * 0.48);
    rough = 0.95;
  } else if (m == 2) {
    // Warm greige limewash plaster walls
    let plaster = fbm(in.uv * vec2f(8.0, 5.0));
    albedo = mix(vec3f(0.32, 0.28, 0.24), vec3f(0.41, 0.37, 0.32), plaster);
    rough = 0.90;
  } else if (m == 3) {
    // Cozy taupe-linen bouclé sofa
    let weave = fbm(in.uv * 48.0);
    albedo = mix(vec3f(0.18, 0.155, 0.135), vec3f(0.29, 0.25, 0.215), weave);
    rough = 0.92;
  } else if (m == 4) {
    // Cream knitted throw blanket / accent pillow
    let knit = fbm(in.uv * vec2f(36.0, 22.0));
    albedo = mix(vec3f(0.38, 0.33, 0.27), vec3f(0.56, 0.49, 0.41), knit);
    rough = 0.95;
  } else if (m == 6) {
    // Walnut wood trim / window frame / table legs
    let g = fbm(in.uv * vec2f(4.0, 18.0));
    albedo = mix(vec3f(0.08, 0.045, 0.025), vec3f(0.15, 0.088, 0.050), g);
    rough = 0.38;
  } else if (m == 7) {
    // Brushed antique brass
    albedo = vec3f(0.76, 0.56, 0.25);
    rough = 0.24;
    metal = 0.88;
  } else if (m == 9) {
    // Terracotta pot
    albedo = mix(vec3f(0.30, 0.12, 0.065), vec3f(0.40, 0.17, 0.095), fbm(in.uv * 16.0));
    rough = 0.78;
  } else if (m == 10) {
    // Monstera green leaf
    albedo = mix(vec3f(0.04, 0.14, 0.05), vec3f(0.09, 0.23, 0.085), fbm(in.uv * 10.0));
    rough = 0.36;
  } else if (m == 11) {
    // Cozy coral-cream fuzzy yarn ball!
    let swirl = fbm(in.uv * vec2f(24.0, 24.0));
    let stripe = fract(in.uv.y * 8.0 + swirl * 0.45);
    albedo = mix(vec3f(0.62, 0.15, 0.12), vec3f(0.84, 0.68, 0.52), smoothstep(0.42, 0.58, stripe));
    rough = 0.90;
  }

  // Soft floor AO directly beneath the cat
  var floorAO = 1.0;
  if (m == 0 || m == 1) {
    let dc = length(in.worldPos.xz - F.catPosRad.xz);
    let r = max(0.18, F.catPosRad.w);
    floorAO = mix(0.42, 1.0, smoothstep(0.04, r * 1.15, dc));
  }

  // Balanced Day ambient vs genuinely DARK moody velvet Night bedroom!
  let dayAmb = wcAmbientCubeEval(
    vec3f(0.32, 0.29, 0.26), vec3f(0.20, 0.22, 0.26),
    vec3f(0.30, 0.34, 0.42), vec3f(0.20, 0.17, 0.14),
    vec3f(0.38, 0.33, 0.28), vec3f(0.16, 0.16, 0.18),
    N
  );
  let nightAmb = wcAmbientCubeEval(
    vec3f(0.008, 0.012, 0.028), vec3f(0.006, 0.010, 0.022),
    vec3f(0.010, 0.016, 0.036), vec3f(0.006, 0.005, 0.005),
    vec3f(0.012, 0.018, 0.040), vec3f(0.005, 0.008, 0.018),
    N
  );
  var irr = mix(dayAmb, nightAmb, night);

  // Subtle wall-floor contact corner darkening (grounds the room like Cycles AO!)
  let wallCornerAO = smoothstep(0.0, 0.32, in.worldPos.y) * 0.25 + 0.75;
  irr *= select(1.0, wallCornerAO, m == 2 || m == 3);

  let ndlSun = max(0.0, dot(N, Lsun));
  let shadow = sampleShadowPCF(in.lightClip, ndlSun);
  let sunCol = mix(vec3f(2.05, 1.76, 1.40), vec3f(0.05, 0.09, 0.20), night);
  var beamMask = 1.0;
  if (m == 0 || m == 1) {
    let bx = abs(in.worldPos.x - 0.10 + in.worldPos.z * 0.22);
    // Warm sunlit window shafts across the rug & oak planks!
    beamMask = 0.42 + 0.85 * (1.0 - smoothstep(0.55, 1.25, bx));
  }
  irr += sunCol * (ndlSun * shadow * beamMask);

  // Tight cozy 2700K Brass Floor Lamp Pool (creates gorgeous dramatic light pool at night!)
  let toLamp = F.lampPos.xyz - in.worldPos;
  let lDist = length(toLamp);
  let Llamp = toLamp / max(lDist, 0.01);
  let ndlLamp = max(0.0, dot(N, Llamp));
  let lampAtten = F.lampPos.w / (1.0 + lDist * lDist * mix(1.6, 3.6, night));
  let lampCol = vec3f(3.8, 1.98, 0.78) * lampAtten;
  irr += lampCol * (0.16 + 0.84 * ndlLamp);

  let diffCol = albedo * (1.0 - metal);
  var col = diffCol * irr * floorAO;

  let Hsun = normalize(V + Lsun);
  let Hlamp = normalize(V + Llamp);
  let sp = mix(96.0, 8.0, rough);
  let f0 = mix(vec3f(0.04), albedo, metal);
  let fres = f0 + (vec3f(1.0) - f0) * pow(1.0 - max(0.0, dot(N, V)), 5.0);
  col += sunCol * shadow * fres * pow(max(0.0, dot(N, Hsun)), sp) * (0.35 + 0.65 * (1.0 - rough));
  col += lampCol * fres * pow(max(0.0, dot(N, Hlamp)), sp * 0.8) * (0.35 + 0.65 * (1.0 - rough));

  // Soft red glowing laser dot projected cleanly onto 3D floor/rug
  if (F.laserPos.w > 0.05) {
    let dl = length(in.worldPos - F.laserPos.xyz);
    let core = exp(-dl * dl * 2600.0);
    let halo = exp(-dl * dl * 220.0) * 0.42;
    col += vec3f(5.2, 0.25, 0.12) * (core + halo) * F.laserPos.w;
  }

  // Subtle invisible-hand hover ring on rug
  if (F.touchPos.w > 0.05 && m == 1) {
    let dt = length(in.worldPos - F.touchPos.xyz);
    let ring = exp(-pow((dt - 0.055) / 0.012, 2.0)) * 0.22;
    col += vec3f(1.0, 0.84, 0.56) * ring * F.touchPos.w;
  }

  return vec4f(max(col, vec3f(0.0)), 1.0);
}
