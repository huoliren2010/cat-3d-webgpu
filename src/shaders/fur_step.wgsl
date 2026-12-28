// 512x512 Ping-Pong Persistent Fur Groom & Ruffle Memory (WGSL)
// RG = brushed tangential fur deflection (biased at 128/255 = 0.50196)
// B  = ruffle / tousled puffiness [0..1] (sticks fur shells out in 3D silhouette!)
// A  = combed silky alignment [0..1] (Marschner anisotropic golden silk highlight!)
// Uses sub-LSB constant-step deadzone decay (LL-019) -> zero permanent 8-bit residue at rest!

struct FurUniforms {
  brushUv : vec4f,   // xy = hit UV, zw = stroke UV dir (normalized)
  params  : vec4f,   // x = radius, y = active (1/0), z = mode (0=pet, 1=comb, 2=ruffle, 3=reset), w = doDecay (1/0)
  extra   : vec4f,   // x = strength, y = dt, z = grainAlign (-1..1), w = 0
};

@group(0) @binding(0) var sampL : sampler;
@group(0) @binding(1) var prevFur : texture_2d<f32>;
@group(0) @binding(2) var<uniform> U : FurUniforms;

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
  // Flip Y strictly once for texture lookup matching screen/UV space
  o.uv = vec2f(xy.x * 0.5 + 0.5, 0.5 - xy.y * 0.5);
  return o;
}

@fragment
fn fsMain(in : VSOut) -> @location(0) vec4f {
  let ZB = 128.0 / 255.0;
  let prev = textureSampleLevel(prevFur, sampL, in.uv, 0.0);
  if (U.params.z > 2.5) {
    return vec4f(ZB, ZB, 0.0, 0.0);
  }
  var flow = prev.rg - vec2f(ZB);
  var ruffle = prev.b;
  var groom = prev.a;

  if (U.params.w > 0.5) {
    // Slow natural relaxation over ~25s while hitting exact 0 residue (LL-019)
    let stepF = max(abs(flow) * 0.018, vec2f(1.08 / 255.0));
    flow = sign(flow) * max(abs(flow) - stepF, vec2f(0.0));
    if (abs(flow.x) <= 1.15 / 255.0) { flow.x = 0.0; }
    if (abs(flow.y) <= 1.15 / 255.0) { flow.y = 0.0; }
    ruffle = max(0.0, ruffle * 0.992 - (1.05 / 255.0));
    groom  = max(0.0, groom  * 0.990 - (1.05 / 255.0));
  }

  if (U.params.y > 0.5) {
    let rad = max(0.015, U.params.x);
    let d = length(in.uv - U.brushUv.xy);
    if (d < rad) {
      let q = 1.0 - d / rad;
      let w = q * q * (3.0 - 2.0 * q) * U.extra.x;
      let mode = U.params.z;
      let targetFlow = clamp(U.brushUv.zw * 0.48, vec2f(-0.49), vec2f(0.49));
      if (mode > 0.5 && mode < 1.5) {
        // Comb tool: polishes ruffled fur flat immediately + paints silky sheen grooves!
        flow = mix(flow, targetFlow, clamp(w * 0.85, 0.0, 1.0));
        ruffle *= (1.0 - clamp(w * 0.96, 0.0, 0.99));
        groom = max(groom, clamp(w * 0.98, 0.0, 1.0));
      } else if (mode > 1.5 || U.extra.z < -0.22) {
        // Against-grain ruffle or dedicated ruffle: lifts dramatic fluffy tousled tufts!
        flow = mix(flow, targetFlow * -0.8, clamp(w * 0.72, 0.0, 1.0));
        ruffle = clamp(ruffle + w * 0.68, 0.0, 1.0);
        groom *= (1.0 - clamp(w * 0.85, 0.0, 1.0));
      } else {
        // Gentle petting stroke
        flow = mix(flow, targetFlow * 0.75, clamp(w * 0.55, 0.0, 1.0));
        ruffle *= (1.0 - clamp(w * 0.35, 0.0, 1.0));
        groom = max(groom, clamp(w * 0.32, 0.0, 0.85));
      }
    }
  }

  let outRG = clamp(vec2f(ZB) + flow, vec2f(1.0 / 255.0), vec2f(1.0));
  return vec4f(outRG, clamp(ruffle, 0.0, 1.0), clamp(groom, 0.0, 1.0));
}
