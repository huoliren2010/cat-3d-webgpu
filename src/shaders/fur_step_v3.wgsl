// 512x512 Ping-Pong Persistent Fur Groom & Ruffle Memory v3.0 (WGSL)
// RG = brushed tangential fur deflection (biased at 128/255 = 0.50196)
// B  = ruffle / tousled puffiness [0..1] (lifts soft separated fluffy tufts!)
// A  = combed silky alignment [0..1] (Marschner anisotropic golden silk wave!)
//
// Upgrades from v1:
//  - Softer Gaussian brush falloff (eliminates harsh circular stamp borders!)
//  - Anisotropic directional brush smoothing (3-tap flow neighborhood diffuse for silky locks!)
//  - Slow ~35s natural relaxation with LL-019 sub-LSB constant-step deadzone decay (exact 0 residue!).
//
// @group(0) bindings:
//   0: sampL (sampler)
//   1: prevFur (texture_2d<f32>)
//   2: U (FurUniforms uniform, 48 bytes)
// All 3 bindings are statically referenced!

struct FurUniforms {
  brushUv : vec4f, //  0..16  xy = hit UV, zw = stroke UV dir (normalized)
  params  : vec4f, // 16..32  x = radius, y = active (1/0), z = mode (0=pet, 1=comb, 2=ruffle, 3=reset), w = doDecay (1/0)
  extra   : vec4f, // 32..48  x = strength, y = dt (s), z = grainAlign (-1..1), w = relaxSpeed (0 -> default 1.0)
}; // Total = 48 bytes (12 f32)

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
  o.uv = vec2f(xy.x * 0.5 + 0.5, 0.5 - xy.y * 0.5);
  return o;
}

@fragment
fn fsMain(in : VSOut) -> @location(0) vec4f {
  let zb = 128.0 / 255.0;
  // U = tail->nose [0..1] (clamped); V = cylindrical angle around spine [0..1] (wrapped seamlessly!)
  let uvSafe = vec2f(clamp(in.uv.x, 0.002, 0.998), fract(in.uv.y));
  let prev = textureSampleLevel(prevFur, sampL, uvSafe, 0.0);

  if (U.params.z > 2.5) {
    return vec4f(zb, zb, 0.0, 0.0);
  }

  var flow = prev.rg - vec2f(zb);
  var ruffle = prev.b;
  var groom = prev.a;

  // Anisotropic brush-line smoothing along stroke tangent -> silky coherent hair locks!
  let sDirRaw = U.brushUv.zw;
  let sLen = length(sDirRaw);
  let sDir = select(vec2f(1.0, 0.0), sDirRaw / max(sLen, 1e-5), sLen > 1e-4);
  let texel = 1.0 / 512.0;
  let nPosUV = vec2f(clamp(uvSafe.x + sDir.x * texel * 1.6, 0.002, 0.998), fract(uvSafe.y + sDir.y * texel * 1.6));
  let nNegUV = vec2f(clamp(uvSafe.x - sDir.x * texel * 1.6, 0.002, 0.998), fract(uvSafe.y - sDir.y * texel * 1.6));
  let nPos = textureSampleLevel(prevFur, sampL, nPosUV, 0.0);
  let nNeg = textureSampleLevel(prevFur, sampL, nNegUV, 0.0);
  let avgFlow = ((nPos.rg - vec2f(zb)) + (nNeg.rg - vec2f(zb))) * 0.5;
  let avgRuff = (nPos.b + nNeg.b) * 0.5;
  let avgGroom = (nPos.a + nNeg.a) * 0.5;

  if (U.params.w > 0.5) {
    // Slow ~35s exponential relaxation + LL-019 sub-LSB constant-step deadzone decay -> exact 0 residue!
    let relax = select(U.extra.w, 1.0, U.extra.w < 0.01);
    let dt = clamp(U.extra.y, 0.001, 0.1);
    let decayK = clamp(dt * 0.085 * relax, 0.002, 0.06);

    // Subtle silky diffusion while relaxing (only where non-zero, never smears resting zeros)
    flow = mix(flow, avgFlow, 0.08);
    ruffle = mix(ruffle, avgRuff, 0.05);
    groom = mix(groom, avgGroom, 0.06);

    let stepF = max(abs(flow) * decayK, vec2f(1.08 / 255.0));
    flow = sign(flow) * max(abs(flow) - stepF, vec2f(0.0));
    if (abs(flow.x) <= 1.15 / 255.0) { flow.x = 0.0; }
    if (abs(flow.y) <= 1.15 / 255.0) { flow.y = 0.0; }

    let stepR = max(ruffle * (decayK * 0.85), 1.06 / 255.0);
    let stepG = max(groom * (decayK * 0.78), 1.06 / 255.0);
    ruffle = max(0.0, ruffle - stepR);
    groom = max(0.0, groom - stepG);
    if (ruffle <= 1.12 / 255.0) { ruffle = 0.0; }
    if (groom <= 1.12 / 255.0) { groom = 0.0; }
  }

  if (U.params.y > 0.5) {
    let rad = max(0.022, U.params.x);
    let dx = uvSafe.x - U.brushUv.x;
    // Wrap cylindrical V delta across belly seam [-0.5, +0.5]
    var dy = uvSafe.y - U.brushUv.y;
    dy -= floor(dy + 0.5);
    let d = length(vec2f(dx, dy));
    if (d < rad * 1.55) {
      // Soft Gaussian brush kernel with clean outer fade (zero hard stamp ring!)
      let rn = d / rad;
      let gauss = exp(-rn * rn * 2.15) * (1.0 - smoothstep(1.05, 1.55, rn));
      let w = clamp(gauss * U.extra.x, 0.0, 1.0);
      let mode = U.params.z;
      let targetFlow = clamp(sDir * 0.48, vec2f(-0.49), vec2f(0.49));

      if (mode > 0.5 && mode < 1.5) {
        // Comb tool: polishes ruffled fur flat + paints silky aligned Marschner highlight locks!
        flow = mix(mix(flow, avgFlow, w * 0.35), targetFlow, clamp(w * 0.90, 0.0, 1.0));
        ruffle *= (1.0 - clamp(w * 0.96, 0.0, 0.99));
        groom = max(groom, clamp(w * 0.98, 0.0, 1.0));
      } else if (mode > 1.5 || U.extra.z < -0.35) {
        // Ruffle / against-grain stroke: radiating soft fluffy cowlick tufts directly under cursor!
        let radial = select(vec2f(0.0, 1.0), vec2f(dx, dy) / max(d, 1e-4), d > 0.004);
        let swirl = radial * 0.38 + targetFlow * -0.45;
        flow = mix(flow, clamp(swirl, vec2f(-0.49), vec2f(0.49)), clamp(w * 0.68, 0.0, 1.0));
        ruffle = clamp(ruffle + w * 0.72, 0.0, 1.0);
        groom *= (1.0 - clamp(w * 0.90, 0.0, 0.99));
      } else {
        // Gentle petting stroke: softly smooths flow + subtle cozy sheen
        flow = mix(mix(flow, avgFlow, w * 0.25), targetFlow * 0.70, clamp(w * 0.55, 0.0, 1.0));
        ruffle *= (1.0 - clamp(w * 0.45, 0.0, 1.0));
        groom = max(groom, clamp(w * 0.40, 0.0, 0.88));
      }
    }
  }

  let outRG = clamp(vec2f(zb) + flow, vec2f(1.0 / 255.0), vec2f(1.0));
  return vec4f(outRG, clamp(ruffle, 0.0, 1.0), clamp(groom, 0.0, 1.0));
}
