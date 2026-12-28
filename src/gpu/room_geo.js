// Procedural Cozy Sunlit Living Room Geometry Builder
// Output vertex layout: pos(3), norm(3), uv(2), matId(1) = 9 floats/vert (36 bytes/vert)
// Mat IDs: 0=oak floor, 1=wool rug, 2=plaster wall, 3=linen sofa, 4=knit throw,
//          5=window glass, 6=walnut wood trim, 7=brass, 8=lampshade, 9=terracotta, 10=leaf, 11=yarn ball

function pushTri(out, p0, p1, p2, n0, n1, n2, uv0, uv1, uv2, matId) {
  out.push(
    p0[0], p0[1], p0[2], n0[0], n0[1], n0[2], uv0[0], uv0[1], matId,
    p1[0], p1[1], p1[2], n1[0], n1[1], n1[2], uv1[0], uv1[1], matId,
    p2[0], p2[1], p2[2], n2[0], n2[1], n2[2], uv2[0], uv2[1], matId
  );
}

function pushQuad(out, a, b, c, d, n, uvScale, matId) {
  const u1 = uvScale ? uvScale[0] : 1;
  const v1 = uvScale ? uvScale[1] : 1;
  pushTri(out, a, b, c, n, n, n, [0, 0], [u1, 0], [u1, v1], matId);
  pushTri(out, a, c, d, n, n, n, [0, 0], [u1, v1], [0, v1], matId);
}

function addBox(out, cx, cy, cz, sx, sy, sz, matId, uvS = 1) {
  const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
  const x0 = cx - hx, x1 = cx + hx, y0 = cy - hy, y1 = cy + hy, z0 = cz - hz, z1 = cz + hz;
  pushQuad(out, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], [sx * uvS, sz * uvS], matId);
  pushQuad(out, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], [sx * uvS, sz * uvS], matId);
  pushQuad(out, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], [sx * uvS, sy * uvS], matId);
  pushQuad(out, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], [sx * uvS, sy * uvS], matId);
  pushQuad(out, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], [sz * uvS, sy * uvS], matId);
  pushQuad(out, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], [sz * uvS, sy * uvS], matId);
}

// Plump rounded cushion / sofa pillow generator with SMOOTH vertex normals (zero faceted blocks!)
function addPlumpBox(out, cx, cy, cz, sx, sy, sz, matId, segs = 10, bulge = 0.04) {
  const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
  const v = (u, w, t) => {
    const su = u * 2 - 1, sw = w * 2 - 1, st = t * 2 - 1;
    const p = 0.36;
    const sgn = (x) => (x < 0 ? -1 : 1);
    const ex = sgn(su) * Math.pow(Math.abs(su), p);
    const ey = sgn(sw) * Math.pow(Math.abs(sw), p);
    const ez = sgn(st) * Math.pow(Math.abs(st), p);
    const b = 1.0 + bulge * (1.0 - su * su * sw * sw * st * st);
    return [cx + ex * hx * b, cy + ey * hy * b, cz + ez * hz * b];
  };
  const vNorm = (pt) => {
    const dx = pt[0] - cx, dy = pt[1] - cy, dz = pt[2] - cz;
    const nx = dx / Math.max(hx * hx, 1e-4);
    const ny = dy / Math.max(hy * hy, 1e-4);
    const nz = dz / Math.max(hz * hz, 1e-4);
    // Bias slightly toward dominant box face for crisp pillow seams while keeping rounded edges silky smooth!
    const ax = Math.abs(dx / hx), ay = Math.abs(dy / hy), az = Math.abs(dz / hz);
    const sxn = nx * (0.4 + 0.6 * Math.pow(ax, 2.0));
    const syn = ny * (0.4 + 0.6 * Math.pow(ay, 2.0));
    const szn = nz * (0.4 + 0.6 * Math.pow(az, 2.0));
    const l = Math.hypot(sxn, syn, szn) || 1;
    return [sxn / l, syn / l, szn / l];
  };
  const evalFace = (mapFn) => {
    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < segs; j++) {
        const a0 = i / segs, a1 = (i + 1) / segs;
        const b0 = j / segs, b1 = (j + 1) / segs;
        const p0 = mapFn(a0, b0), p1 = mapFn(a1, b0), p2 = mapFn(a1, b1), p3 = mapFn(a0, b1);
        const n0 = vNorm(p0), n1 = vNorm(p1), n2 = vNorm(p2), n3 = vNorm(p3);
        pushTri(out, p0, p1, p2, n0, n1, n2, [a0, b0], [a1, b0], [a1, b1], matId);
        pushTri(out, p0, p2, p3, n0, n2, n3, [a0, b0], [a1, b1], [a0, b1], matId);
      }
    }
  };
  evalFace((a, b) => v(a, 1, 1 - b));
  evalFace((a, b) => v(a, 0, b));
  evalFace((a, b) => v(a, b, 1));
  evalFace((a, b) => v(1 - a, b, 0));
  evalFace((a, b) => v(1, b, 1 - a));
  evalFace((a, b) => v(0, b, a));
}

function addCylinder(out, cx, y0, cz, rBot, rTop, height, segs, matId, capTop = true) {
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const p0 = [cx + c0 * rBot, y0, cz + s0 * rBot];
    const p1 = [cx + c1 * rBot, y0, cz + s1 * rBot];
    const p2 = [cx + c1 * rTop, y0 + height, cz + s1 * rTop];
    const p3 = [cx + c0 * rTop, y0 + height, cz + s0 * rTop];
    const n0 = [c0, 0.15, s0], n1 = [c1, 0.15, s1];
    const nl0 = Math.hypot(...n0), nl1 = Math.hypot(...n1);
    const N0 = [n0[0] / nl0, n0[1] / nl0, n0[2] / nl0];
    const N1 = [n1[0] / nl1, n1[1] / nl1, n1[2] / nl1];
    pushTri(out, p0, p1, p2, N0, N1, N1, [i / segs, 0], [(i + 1) / segs, 0], [(i + 1) / segs, 1], matId);
    pushTri(out, p0, p2, p3, N0, N1, N0, [i / segs, 0], [(i + 1) / segs, 1], [i / segs, 1], matId);
    if (capTop) {
      pushTri(out, [cx, y0 + height, cz], p3, p2, [0, 1, 0], [0, 1, 0], [0, 1, 0], [0.5, 0.5], [c0 * 0.5 + 0.5, s0 * 0.5 + 0.5], [c1 * 0.5 + 0.5, s1 * 0.5 + 0.5], matId);
    }
  }
}

export function buildSphereGeo(radius, latSegs = 16, lonSegs = 24, matId = 11) {
  const out = [];
  for (let i = 0; i < latSegs; i++) {
    const t0 = (i / latSegs) * Math.PI;
    const t1 = ((i + 1) / latSegs) * Math.PI;
    for (let j = 0; j < lonSegs; j++) {
      const p0 = (j / lonSegs) * Math.PI * 2;
      const p1 = ((j + 1) / lonSegs) * Math.PI * 2;
      const v = (t, p) => {
        const s = Math.sin(t);
        return [radius * s * Math.cos(p), radius * Math.cos(t), radius * s * Math.sin(p)];
      };
      const n = (t, p) => {
        const s = Math.sin(t);
        return [s * Math.cos(p), Math.cos(t), s * Math.sin(p)];
      };
      const a = v(t0, p0), b = v(t0, p1), c = v(t1, p1), d = v(t1, p0);
      const na = n(t0, p0), nb = n(t0, p1), nc = n(t1, p1), nd = n(t1, p0);
      pushTri(out, a, d, c, na, nd, nc, [j / lonSegs, i / latSegs], [j / lonSegs, (i + 1) / latSegs], [(j + 1) / lonSegs, (i + 1) / latSegs], matId);
      pushTri(out, a, c, b, na, nc, nb, [j / lonSegs, i / latSegs], [(j + 1) / lonSegs, (i + 1) / latSegs], [(j + 1) / lonSegs, i / latSegs], matId);
    }
  }
  return new Float32Array(out);
}

export function buildLivingRoomGeo() {
  const out = [];

  // 1. Wide oak parquet floor (y = 0)
  pushQuad(out, [-4.5, 0, 4.5], [4.5, 0, 4.5], [4.5, 0, -3.2], [-4.5, 0, -3.2], [0, 1, 0], [1, 1], 0);

  // 2. Chunky woven cream wool rug (y = 0.004, centered under cat area)
  const rw = 2.6, rd = 2.0, ry = 0.004;
  pushQuad(out, [-rw * 0.5, ry, rd * 0.5], [rw * 0.5, ry, rd * 0.5], [rw * 0.5, ry, -rd * 0.5], [-rw * 0.5, ry, -rd * 0.5], [0, 1, 0], [1, 1], 1);
  // Subtle rug bevel rim
  addBox(out, 0, ry * 0.5, rd * 0.5, rw, ry, 0.02, 1);
  addBox(out, 0, ry * 0.5, -rd * 0.5, rw, ry, 0.02, 1);

  // 3. Enclosed seamless warm limewash plaster walls (zero blue sky gaps when orbiting 360°!)
  pushQuad(out, [-4.5, 0, -2.15], [4.5, 0, -2.15], [4.5, 3.2, -2.15], [-4.5, 3.2, -2.15], [0, 0, 1], [1, 1], 2);
  pushQuad(out, [-2.75, 0, 4.5], [-2.75, 0, -2.15], [-2.75, 3.2, -2.15], [-2.75, 3.2, 4.5], [1, 0, 0], [1, 1], 2);
  pushQuad(out, [3.2, 0, -2.15], [3.2, 0, 4.5], [3.2, 3.2, 4.5], [3.2, 3.2, -2.15], [-1, 0, 0], [1, 1], 2);
  pushQuad(out, [4.5, 0, 4.5], [-4.5, 0, 4.5], [-4.5, 3.2, 4.5], [4.5, 3.2, 4.5], [0, 0, -1], [1, 1], 2);
  pushQuad(out, [-4.5, 3.2, -2.15], [4.5, 3.2, -2.15], [4.5, 3.2, 4.5], [-4.5, 3.2, 4.5], [0, -1, 0], [1, 1], 2);
  addBox(out, 0, 0.05, -2.13, 6.4, 0.10, 0.03, 6);
  addBox(out, -2.73, 0.05, 1.0, 0.03, 0.10, 6.8, 6);
  addBox(out, 3.18, 0.05, 1.0, 0.03, 0.10, 6.8, 6);

  // 4. Big sunlit window on LEFT wall (-2.72) + walnut mullion frames + sheer glowing pane
  pushQuad(out, [-2.71, 0.55, 0.75], [-2.71, 0.55, -1.45], [-2.71, 2.35, -1.45], [-2.71, 2.35, 0.75], [1, 0, 0], [1, 1], 5);
  addBox(out, -2.69, 0.53, -0.35, 0.07, 0.05, 2.32, 6);
  addBox(out, -2.69, 2.37, -0.35, 0.07, 0.05, 2.32, 6);
  addBox(out, -2.69, 1.45, 0.77, 0.07, 1.88, 0.06, 6);
  addBox(out, -2.69, 1.45, -1.47, 0.07, 1.88, 0.06, 6);
  addBox(out, -2.69, 1.45, -0.35, 0.05, 1.82, 0.04, 6);
  addBox(out, -2.69, 1.45, -0.35, 0.05, 0.04, 2.22, 6);

  // 5. Plump Rounded Bouclé Linen Sofa behind the rug (z = -1.48) + soft pillows + knit blanket
  addBox(out, 0.25, 0.07, -1.48, 2.28, 0.08, 0.84, 6);
  addCylinder(out, -0.80, 0.0, -1.12, 0.025, 0.032, 0.08, 10, 6);
  addCylinder(out, 1.30, 0.0, -1.12, 0.025, 0.032, 0.08, 10, 6);
  addPlumpBox(out, 0.25, 0.20, -1.48, 2.38, 0.20, 0.90, 3, 6, 0.025);
  addPlumpBox(out, -0.32, 0.35, -1.43, 1.08, 0.16, 0.78, 3, 7, 0.045);
  addPlumpBox(out, 0.82, 0.35, -1.43, 1.08, 0.16, 0.78, 3, 7, 0.045);
  addPlumpBox(out, 0.25, 0.62, -1.88, 2.38, 0.72, 0.22, 3, 6, 0.030);
  addPlumpBox(out, -0.32, 0.63, -1.71, 1.02, 0.48, 0.20, 3, 7, 0.055);
  addPlumpBox(out, 0.82, 0.63, -1.71, 1.02, 0.48, 0.20, 3, 7, 0.055);
  addPlumpBox(out, -0.94, 0.44, -1.47, 0.22, 0.48, 0.90, 3, 6, 0.045);
  addPlumpBox(out, 1.44, 0.44, -1.47, 0.22, 0.48, 0.90, 3, 6, 0.045);
  // Soft draped knitted cream throw blanket & plump accent pillow
  addPlumpBox(out, 0.68, 0.44, -1.44, 0.56, 0.055, 0.76, 4, 6, 0.04);
  addPlumpBox(out, 0.68, 0.27, -1.04, 0.54, 0.33, 0.06, 4, 6, 0.04);
  addPlumpBox(out, -0.66, 0.56, -1.55, 0.36, 0.36, 0.15, 4, 7, 0.09);

  // 6. Antique Brass Floor Lamp (left-front-side of sofa at x=-1.45, z=-1.35) — focal light in Night Mode!
  addCylinder(out, -1.35, 0.0, -1.25, 0.17, 0.16, 0.03, 20, 7); // weighted brass base
  addCylinder(out, -1.35, 0.03, -1.25, 0.014, 0.014, 1.38, 12, 7); // slim brass stem
  // Warm fabric drum lampshade (matId=8 emissive glow!)
  addCylinder(out, -1.35, 1.18, -1.25, 0.22, 0.16, 0.30, 22, 8, false);
  // Small glowing bulb cap rim
  addCylinder(out, -1.35, 1.48, -1.25, 0.16, 0.16, 0.01, 22, 7, true);

  // 7. Potted Monstera Plant (terracotta pot + organic arching leaves) on the right behind sofa
  addCylinder(out, 1.92, 0.0, -1.35, 0.15, 0.20, 0.36, 18, 9);
  addCylinder(out, 1.92, 0.33, -1.35, 0.21, 0.21, 0.05, 18, 9);
  // Stems & angled leaf fans
  const leafSpecs = [
    [1.92, 0.68, -1.35, -0.22, 0.16, 0.28, 0.42],
    [1.92, 0.80, -1.35, 0.18, 0.14, 0.30, 0.38],
    [1.92, 0.72, -1.35, -0.05, -0.18, 0.32, 0.40],
    [1.92, 0.90, -1.35, -0.28, -0.05, 0.28, 0.34],
    [1.92, 0.86, -1.35, 0.24, -0.14, 0.24, 0.32],
    [1.92, 0.98, -1.35, 0.02, 0.18, 0.30, 0.35],
  ];
  for (const [bx, by, bz, dx, dz, sz, lift] of leafSpecs) {
    const tx = bx + dx * 1.4, ty = by + lift * 0.6, tz = bz + dz * 1.4;
    // Thin stem
    addBox(out, (bx + tx) * 0.5, (by * 0.6 + ty * 0.5) * 0.7, (bz + tz) * 0.5, 0.015, 0.42, 0.015, 10);
    // Diamond-shaped Monstera leaf blade
    const p0 = [bx + dx * 0.3, by, bz + dz * 0.3];
    const p1 = [tx - dz * sz * 0.6, ty + 0.04, tz + dx * sz * 0.6];
    const p2 = [tx + dx * sz * 1.2, ty - 0.08, tz + dz * sz * 1.2];
    const p3 = [tx + dz * sz * 0.6, ty + 0.04, tz - dx * sz * 0.6];
    const n = [0, 0.92, 0.38];
    pushTri(out, p0, p1, p2, n, n, n, [0.5, 0], [0, 0.5], [0.5, 1], 10);
    pushTri(out, p0, p2, p3, n, n, n, [0.5, 0], [0.5, 1], [1, 0.5], 10);
    // Underside face
    const n2 = [0, -0.92, -0.38];
    pushTri(out, p0, p2, p1, n2, n2, n2, [0.5, 0], [0.5, 1], [0, 0.5], 10);
    pushTri(out, p0, p3, p2, n2, n2, n2, [0.5, 0], [1, 0.5], [0.5, 1], 10);
  }

  // 8. Minimalist walnut low side table (right front edge at x=1.55, z=-0.35)
  addCylinder(out, 1.55, 0.38, -0.45, 0.28, 0.28, 0.03, 20, 6);
  addCylinder(out, 1.40, 0.0, -0.35, 0.018, 0.022, 0.38, 10, 6);
  addCylinder(out, 1.70, 0.0, -0.35, 0.018, 0.022, 0.38, 10, 6);
  addCylinder(out, 1.55, 0.0, -0.60, 0.018, 0.022, 0.38, 10, 6);

  return new Float32Array(out);
}
