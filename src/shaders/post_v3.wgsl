// Warm Cinema Post-Processing Pass v3.0 (WGSL)
// Linear HDR -> Luminance-gated multi-tap warm window/lampshade bloom & halation (zero hazy fog!) ->
// Kodak Portra / AgX-inspired filmic shoulder (preserves delicate peach-white sunlit fur & curtains!) ->
// Gentle lens vignette -> Optical-density silver grain (zero shadow floor lift!) -> Linear-to-sRGB OETF.
//
// @group(0) bindings (ALL 3 statically referenced):
//   0: sampL (sampler)
//   1: hdrTex (texture_2d<f32>, rgba16float linear HDR)
//   2: P (PostUniforms uniform, 48 bytes)

struct PostUniforms {
  params : vec4f, //  0..16  x = exposure, y = nightMix [0..1], z = frameIdx, w = vignette
  res    : vec4f, // 16..32  xy = viewport size, zw = invSize
  grade  : vec4f, // 32..48  x = goldenMix [0..1], y = bloomScale (0->1.0), z = grainScale (0->1.0), w = saturation (0->1.04)
}; // Total = 48 bytes (12 f32)

@group(0) @binding(0) var sampL : sampler;
@group(0) @binding(1) var hdrTex : texture_2d<f32>;
@group(0) @binding(2) var<uniform> P : PostUniforms;

struct VSOut {
  @builtin(position) pos : vec4f,
  @location(0) uv : vec2f,
};

@vertex
fn vsMain(@builtin(vertex_index) vid : u32) -> VSOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o : VSOut;
  let xy = p[vid];
  o.pos = vec4f(xy, 0.0, 1.0);
  o.uv = vec2f(xy.x * 0.5 + 0.5, 0.5 - xy.y * 0.5);
  return o;
}

fn luma(c : vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}

fn ign(px : vec2f, frame : f32) -> f32 {
  let q = px + vec2f(frame * 5.588238, frame * 2.1342);
  return fract(52.9829189 * fract(dot(q, vec2f(0.06711056, 0.00583715))));
}

// AgX-inspired default contrast approximation (preserves bright warm highlights cleanly without hue skew!)
fn agxDefaultContrastApprox(x : vec3f) -> vec3f {
  let x2 = x * x;
  let x4 = x2 * x2;
  return 15.5 * x4 * x2
       - 40.14 * x4 * x
       + 31.96 * x4
       - 6.868 * x2 * x
       + 0.4298 * x2
       + 0.1191 * x
       - 0.00232;
}

fn agxPortraTone(colIn : vec3f, golden : f32, night : f32, satBoost : f32) -> vec3f {
  // AgX inset matrix (column-major WGSL mat3x3f)
  let agxInset = mat3x3f(
    vec3f(0.84247906, 0.04232824, 0.04237565),
    vec3f(0.07843360, 0.87846864, 0.07843360),
    vec3f(0.07922375, 0.07916613, 0.87914297)
  );
  let agxOutset = mat3x3f(
    vec3f(1.19687900, -0.05289685, -0.05297164),
    vec3f(-0.09802088, 1.15190313, -0.09804345),
    vec3f(-0.09902974, -0.09896118, 1.15107368)
  );

  var c = max(colIn, vec3f(0.0));
  c = agxInset * c;
  // Log2 encoding spanning AgX dynamic range [-12.47393 .. +4.026069] EV
  c = clamp((log2(max(c, vec3f(1e-6))) + 12.47393) / 16.5, vec3f(0.0), vec3f(1.0));
  c = clamp(agxDefaultContrastApprox(c), vec3f(0.0), vec3f(1.0));

  // Subtle Kodak Portra golden highlight roll-off & cozy night contrast
  let l = luma(c);
  let powGrade = mix(vec3f(0.99, 1.00, 1.02), vec3f(0.97, 1.00, 1.05), golden * 0.65);
  c = pow(max(c, vec3f(1e-5)), powGrade);
  // Gentle saturation compensation for AgX punch (slightly warmer & richer ginger coat!)
  let sat = mix(satBoost, satBoost * 1.06, golden) * mix(1.0, 0.96, night);
  c = mix(vec3f(l), c, sat);

  c = agxOutset * c;
  // Back to linear display space (matches AgX ~2.2 curve)
  return pow(max(c, vec3f(1e-5)), vec3f(2.2));
}

fn sanitizeHdr(s : vec3f) -> vec3f {
  let clean = select(vec3f(0.0), s, s == s);
  return clamp(clean, vec3f(0.0), vec3f(32.0));
}

@fragment
fn fsMain(in : VSOut) -> @location(0) vec4f {
  let inv = P.res.zw;
  let expo = P.params.x;
  let night = clamp(P.params.y, 0.0, 1.0);
  let golden = clamp(P.grade.x, 0.0, 1.0);
  let bloomScale = select(P.grade.y, 1.0, P.grade.y < 0.001);
  let grainScale = select(P.grade.z, 1.0, P.grade.z < 0.001);
  let satBoost = select(P.grade.w, 1.04, P.grade.w < 0.01);

  var col = sanitizeHdr(textureSampleLevel(hdrTex, sampL, in.uv, 0.0).rgb) * expo;

  // Dual-ring 16-tap warm sunlit window & pleated lampshade bloom (strictly luminance-gated!)
  let r1 = inv * 5.0;
  let r2 = inv * 13.5;
  var bloom = vec3f(0.0);
  var wSum = 0.0;
  for (var i = 0; i < 8; i++) {
    let ang = f32(i) * 0.78539816;
    let dir = vec2f(cos(ang), sin(ang));
    let s1 = sanitizeHdr(textureSampleLevel(hdrTex, sampL, clamp(in.uv + dir * r1, vec2f(0.001), vec2f(0.999)), 0.0).rgb) * expo;
    let s2 = sanitizeHdr(textureSampleLevel(hdrTex, sampL, clamp(in.uv + dir * r2, vec2f(0.001), vec2f(0.999)), 0.0).rgb) * expo;
    let g1 = smoothstep(0.95, 2.35, luma(s1));
    let g2 = smoothstep(1.10, 2.65, luma(s2));
    bloom += max(s1 - vec3f(0.88), vec3f(0.0)) * g1 * 0.65;
    bloom += max(s2 - vec3f(0.92), vec3f(0.0)) * g2 * 0.35;
    wSum += 1.0;
  }
  bloom /= max(wSum, 1.0);
  let halTint = mix(mix(vec3f(0.18, 0.14, 0.09), vec3f(0.26, 0.14, 0.06), golden), vec3f(0.26, 0.13, 0.04), night);
  col += bloom * halTint * bloomScale;

  // Subtle warm Portra color balance
  let bal = mix(mix(vec3f(1.02, 1.00, 0.98), vec3f(1.05, 1.00, 0.94), golden), vec3f(1.02, 0.99, 0.97), night);
  col *= bal;

  // Gentle optical lens vignette
  let vd = length((in.uv - vec2f(0.5)) * vec2f(1.16, 1.06));
  let vig = mix(1.0, 1.0 - clamp(P.params.w, 0.0, 0.55), smoothstep(0.45, 1.08, vd));
  col *= vig;

  // AgX + Portra filmic tone mapping (peach-white highlights, zero clipping!)
  var mapped = clamp(agxPortraTone(col, golden, night, satBoost), vec3f(0.0), vec3f(1.0));

  // Optical-density silver grain (zero dark shadow floor lift per Wing Canyon v5.0 / LL-019!)
  let ym = luma(mapped);
  let g = ign(in.pos.xy, P.params.z) - 0.5;
  let densityW = sqrt(clamp(ym, 0.0, 1.0)) * (1.0 - 0.68 * ym);
  mapped = clamp(mapped * exp2(vec3f(g * 0.028 * densityW * grainScale)), vec3f(0.0), vec3f(1.0));

  // Linear -> sRGB OETF (for bgra8unorm swapchain)
  let lo = mapped * 12.92;
  let hi = 1.055 * pow(max(mapped, vec3f(1e-5)), vec3f(1.0 / 2.4)) - 0.055;
  let srgb = select(hi, lo, mapped <= vec3f(0.0031308));
  return vec4f(clamp(srgb, vec3f(0.0), vec3f(1.0)), 1.0);
}
