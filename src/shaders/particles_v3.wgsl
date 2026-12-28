// Stateless Closed-Form Atmospheric Particles v3.0 (WGSL)
// Renders via draw(6, totalCount) — zero CPU vertex/sim buffer needed!
// Blend: src-alpha / one (additive), depthWriteEnabled: false, depthCompare: 'less'.
//  - Particles 0 .. heartStartIdx-1: peaceful sunlit floating dust motes drifting inside
//    the left window sunbeam via closed-form damped ballistic/helical curl (flyClosedForm),
//    fading gently into warm amber ambient sparkles near the brass floor lamp at night!
//  - Particles heartStartIdx .. totalCount-1: subtle rising warm golden comfort dust &
//    tiny glowing soft-heart sparks above petPos while petting/combing!
//
// @group(0) binding 0: P (ParticleFrame uniform, 144 bytes) — ONLY binding, strictly used!

struct ParticleFrame {
  viewProj : mat4x4f, //   0.. 64
  camRight : vec4f,   //  64.. 80  xyz = camera right unit vec, w = time (s)
  camUp    : vec4f,   //  80.. 96  xyz = camera up unit vec, w = nightMix [0..1]
  lampPos  : vec4f,   //  96..112  xyz = brass lamp bulb world pos, w = goldenMix [0..1]
  petPos   : vec4f,   // 112..128  xyz = world petting pos, w = petStrength [0..1]
  params   : vec4f,   // 128..144  x = totalCount, y = heartStartIdx, z = sizeScale (0->1.0), w = sunPower (0->1.0)
}; // Total = 144 bytes (36 f32)

@group(0) @binding(0) var<uniform> P : ParticleFrame;

struct VSOut {
  @builtin(position) clipPos : vec4f,
  @location(0) quadUv : vec2f,  // [-1, 1]
  @location(1) color  : vec3f,
  @location(2) alpha  : f32,
  @location(3) kind   : f32,    // 0 = soft bokeh dust mote, 1 = soft glowing heart-spark
};

fn hash11(n : f32) -> f32 {
  return fract(sin(n * 127.1 + 311.7) * 43758.5453123);
}

// Exact closed-form solution to dv/dt = -dragK * v + (0, gy, 0) (reusable_wgsl_patterns.md §7)
fn flyClosedForm(p0 : vec3f, v0 : vec3f, tau : f32, dragK : f32, gy : f32) -> vec3f {
  if (tau <= 0.0) { return p0; }
  if (dragK < 1e-4) {
    return vec3f(p0.x + v0.x * tau, p0.y + v0.y * tau + 0.5 * gy * tau * tau, p0.z + v0.z * tau);
  }
  let ex = exp(-dragK * tau);
  let intE = (1.0 - ex) / dragK;
  let vt = gy / dragK;
  return vec3f(
    p0.x + v0.x * intE,
    p0.y + vt * tau + (v0.y - vt) * intE,
    p0.z + v0.z * intE
  );
}

@vertex
fn vsParticle(
  @builtin(vertex_index) vid : u32,
  @builtin(instance_index) iid : u32,
) -> VSOut {
  var corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
    vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0)
  );
  let q = corners[vid];
  let fi = f32(iid);
  let time = P.camRight.w;
  let night = clamp(P.camUp.w, 0.0, 1.0);
  let golden = clamp(P.lampPos.w, 0.0, 1.0);
  let heartStart = max(1.0, P.params.y);
  let sizeScale = select(P.params.z, 1.0, P.params.z < 0.01);
  let sunPower = select(P.params.w, 1.0, P.params.w < 0.01);

  let r1 = hash11(fi * 1.13 + 0.7);
  let r2 = hash11(fi * 2.37 + 1.9);
  let r3 = hash11(fi * 3.71 + 4.3);
  let r4 = hash11(fi * 5.09 + 7.1);

  var wp = vec3f(0.0, -10.0, 0.0);
  var col = vec3f(1.0);
  var alpha = 0.0;
  var pSize = 0.012 * sizeScale;
  var kind = 0.0;

  if (fi < heartStart) {
    // Window sunbeam volume floating dust motes (day/golden) + warm lamp motes (night)
    let cycle = 16.0 + r4 * 12.0;
    let tau = fract((time + r1 * cycle) / cycle) * cycle;
    let lifeFade = smoothstep(0.0, 2.2, tau) * (1.0 - smoothstep(cycle - 2.6, cycle, tau));

    let beamP0 = vec3f(-2.25 + r1 * 2.95, 0.35 + r2 * 1.75, -0.78 + r3 * 1.95);
    let lampP0 = P.lampPos.xyz + vec3f((r1 - 0.5) * 0.95, -0.35 + r2 * 0.85, (r3 - 0.5) * 0.95);
    let p0 = mix(beamP0, lampP0, night);
    let v0 = vec3f((r2 - 0.45) * 0.06, 0.032 + r3 * 0.028, (r1 - 0.5) * 0.05);
    wp = flyClosedForm(p0, v0, tau, 0.14, 0.0028);
    // Gentle lazy convective sway
    wp.x += sin(time * 0.45 + r1 * 6.28) * 0.045;
    wp.z += cos(time * 0.38 + r3 * 6.28) * 0.040;

    let twinkle = 0.58 + 0.42 * sin(time * (0.9 + r4 * 1.4) + r2 * 12.0);
    let dayCol = mix(vec3f(1.65, 1.38, 0.92), vec3f(2.10, 1.25, 0.52), golden);
    let nightCol = vec3f(1.95, 1.08, 0.42);
    col = mix(dayCol, nightCol, night);
    pSize = mix(0.006, 0.020, r4 * r4) * sizeScale;
    let modeAlpha = mix(0.38 * sunPower, 0.24, night);
    alpha = lifeFade * twinkle * modeAlpha;
    kind = 0.0;
  } else {
    // Rising warm golden comfort dust & tiny glowing soft hearts during petting/combing
    let petStr = clamp(P.petPos.w, 0.0, 1.0);
    let subIdx = fi - heartStart;
    let cycle = 2.6 + r3 * 1.8;
    let tau = fract((time + r1 * cycle) / cycle) * cycle;
    let lifeFade = smoothstep(0.0, 0.28, tau) * (1.0 - smoothstep(cycle * 0.55, cycle, tau));

    let p0 = P.petPos.xyz + vec3f((r1 - 0.5) * 0.26, 0.04 + r2 * 0.10, (r3 - 0.5) * 0.26);
    let v0 = vec3f((r2 - 0.5) * 0.09, 0.16 + r4 * 0.11, (r3 - 0.5) * 0.09);
    wp = flyClosedForm(p0, v0, tau, 0.72, 0.025);
    wp.x += sin(tau * 3.1 + subIdx * 2.0) * 0.018;

    let isHeart = select(0.0, 1.0, (iid % 3u) == 0u);
    col = mix(vec3f(2.15, 1.48, 0.62), vec3f(2.35, 1.15, 0.78), isHeart);
    pSize = mix(0.012, 0.024, isHeart * 0.7 + r4 * 0.3) * sizeScale;
    alpha = lifeFade * petStr * mix(0.45, 0.62, isHeart);
    kind = isHeart;
  }

  let worldCorner = wp + (P.camRight.xyz * q.x + P.camUp.xyz * q.y) * pSize;
  var o : VSOut;
  o.clipPos = P.viewProj * vec4f(worldCorner, 1.0);
  o.quadUv = q;
  o.color = col;
  o.alpha = alpha;
  o.kind = kind;
  return o;
}

@fragment
fn fsParticle(in : VSOut) -> @location(0) vec4f {
  if (in.alpha < 0.005) { discard; }
  let q = in.quadUv;
  var mask = 0.0;
  if (in.kind > 0.5) {
    // Plump soft glowing analytic mini-heart bokeh (Inigo Quilez exact sdHeart)
    let p = vec2f(abs(q.x * 0.90), q.y * 0.90 + 0.54);
    var d = 0.0;
    if (p.y + p.x > 1.0) {
      let d1 = p - vec2f(0.25, 0.75);
      d = sqrt(dot(d1, d1)) - 0.35355339;
    } else {
      let d1 = p - vec2f(0.0, 1.0);
      let k = 0.5 * max(p.x + p.y, 0.0);
      let d2 = p - vec2f(k, k);
      d = sqrt(min(dot(d1, d1), dot(d2, d2))) * sign(p.x - p.y);
    }
    mask = exp(-max(d, 0.0) * 6.5) * (1.0 - smoothstep(0.68, 1.0, length(q)));
  } else {
    // Soft circular optical bokeh dust mote
    let r2 = dot(q, q);
    mask = exp(-r2 * 4.2) * (1.0 - smoothstep(0.62, 1.0, r2));
  }
  return vec4f(in.color, mask * in.alpha);
}
