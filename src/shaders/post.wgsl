// Cinema Post-Processing Pass (WGSL) — adapted from Wing Canyon v5.0 reusable_wgsl_patterns.md
// Linear HDR -> subtle bloom/halation -> ACES filmic shoulder -> optical-density grain -> OETF sRGB

struct PostUniforms {
  params : vec4f, // x=exposure, y=nightMix, z=frameIdx, w=vignette
  res    : vec4f, // xy=size, zw=invSize
};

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

fn acesFilm(x : vec3f) -> vec3f {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}

fn ign(px : vec2f, frame : f32) -> f32 {
  let q = px + vec2f(frame * 5.588238, frame * 2.1342);
  return fract(52.9829189 * fract(dot(q, vec2f(0.06711056, 0.00583715))));
}

@fragment
fn fsMain(in : VSOut) -> @location(0) vec4f {
  let inv = P.res.zw;
  var col = textureSampleLevel(hdrTex, sampL, in.uv, 0.0).rgb * P.params.x;

  // Lightweight 9-tap warm bloom + halation strictly on bright sunlit window/lamp highlights
  let o1 = inv * 5.5;
  let o2 = inv * 13.0;
  var bloom = vec3f(0.0);
  bloom += textureSampleLevel(hdrTex, sampL, in.uv + vec2f(o1.x, 0.0), 0.0).rgb;
  bloom += textureSampleLevel(hdrTex, sampL, in.uv - vec2f(o1.x, 0.0), 0.0).rgb;
  bloom += textureSampleLevel(hdrTex, sampL, in.uv + vec2f(0.0, o1.y), 0.0).rgb;
  bloom += textureSampleLevel(hdrTex, sampL, in.uv - vec2f(0.0, o1.y), 0.0).rgb;
  bloom += textureSampleLevel(hdrTex, sampL, in.uv + vec2f(o2.x, o2.y), 0.0).rgb;
  bloom += textureSampleLevel(hdrTex, sampL, in.uv - vec2f(o2.x, o2.y), 0.0).rgb;
  bloom += textureSampleLevel(hdrTex, sampL, in.uv + vec2f(o2.x, -o2.y), 0.0).rgb;
  bloom += textureSampleLevel(hdrTex, sampL, in.uv + vec2f(-o2.x, o2.y), 0.0).rgb;
  bloom = (bloom * 0.125) * P.params.x;

  let bExcess = max(bloom - vec3f(0.75), vec3f(0.0));
  let halGate = smoothstep(0.65, 2.2, luma(bloom));
  col += bExcess * mix(vec3f(0.18, 0.14, 0.09), vec3f(0.24, 0.13, 0.04), P.params.y) * halGate;

  // Warm cozy filmic tint
  col *= mix(vec3f(1.02, 1.00, 0.97), vec3f(1.03, 0.99, 0.96), P.params.y);

  // Subtle lens vignette
  let vd = length((in.uv - vec2f(0.5)) * vec2f(1.18, 1.08));
  let vig = mix(1.0, 1.0 - P.params.w, smoothstep(0.42, 1.05, vd));
  col *= vig;

  // ACES Filmic shoulder -> prevents white chest/window harsh clipping!
  var mapped = acesFilm(col);

  // Optical-density silver grain (zero dark shadow floor lift per Wing Canyon v5.0)
  let ym = luma(mapped);
  let g = ign(in.pos.xy, P.params.z) - 0.5;
  let densityW = sqrt(clamp(ym, 0.0, 1.0)) * (1.0 - 0.65 * ym);
  mapped = clamp(mapped * exp2(vec3f(g * 0.032 * densityW)), vec3f(0.0), vec3f(1.0));

  // Linear -> sRGB OETF (swapchain is bgra8unorm)
  let lo = mapped * 12.92;
  let hi = 1.055 * pow(max(mapped, vec3f(0.0)), vec3f(1.0 / 2.4)) - 0.055;
  let srgb = select(hi, lo, mapped <= vec3f(0.0031308));
  return vec4f(srgb, 1.0);
}
