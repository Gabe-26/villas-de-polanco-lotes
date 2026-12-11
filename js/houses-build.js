// Procedural 3D builders for the three illustrative designs (Brisa, Ceiba, Pacífico).
// Three.js is passed in (never imported here) so houses.js stays loadable by the map.
//
// House-local coordinates, metres: origin at the footprint's front-left corner as seen
// from the street, +x along the street (to the right), +z into the lot, +y up.
// The scene maps this frame onto the lot; it is mirrored relative to three.js world axes,
// which three.js handles (negative-determinant world matrices flip face winding).
//
// Parts are accumulated per (layer, material) and merged into one mesh each, so a whole
// house is ~20 draw calls. Layers: "main", "roof" and "upper" (the last two fade out
// for "Ver distribución").

// --- material kit --------------------------------------------------------------

const MAT_DEFS = {
  plasterWhite: { color: 0xf7f3ec, map: "plaster", roughness: 0.92 },
  plasterWarm: { color: 0xf5ecdc, map: "plaster", roughness: 0.92 },
  plasterSand: { color: 0xe9cf9f, map: "plaster", roughness: 0.92 },
  interior: { color: 0xf3eee6, map: "plaster", roughness: 0.95 },
  trim: { color: 0xfdfbf6, map: "plaster", roughness: 0.8 },
  base: { color: 0xa99a80, map: "plaster", roughness: 0.95 },
  stone: { color: 0xe7ddcb, map: "concrete", roughness: 0.9 },
  tile: { color: 0xffffff, map: "tile", roughness: 0.78 },
  tileCap: { color: 0x8d4426, map: "plaster", roughness: 0.8 },
  wood: { color: 0xffffff, map: "wood", roughness: 0.72 },
  woodDark: { color: 0x7b5a45, map: "wood", roughness: 0.7 },
  ceiling: { color: 0xead6bb, map: "wood", roughness: 0.85 },
  teal: { color: 0x2e6c70, roughness: 0.55 },
  frameWhite: { color: 0xf8f5ef, roughness: 0.55 },
  frameDark: { color: 0x2a3135, roughness: 0.42, metalness: 0.35 },
  glass: { color: 0x2f4c57, roughness: 0.05, metalness: 0.2, envMapIntensity: 1.8 },
  glassRail: { color: 0xa9cad1, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.28, depthWrite: false, envMapIntensity: 1.5 },
  porch: { color: 0xd99673, map: "paving", roughness: 0.85 },
  floor: { color: 0xffffff, map: "floor", roughness: 0.6 },
  concrete: { color: 0xdcd6cb, map: "concrete", roughness: 0.9 },
  roofFlat: { color: 0xcfc9bc, map: "plaster", roughness: 0.95 },
  water: { color: 0xffffff, map: "water", roughness: 0.03, metalness: 0.05, envMapIntensity: 1.5 },
  poolEdge: { color: 0xf1ebdf, map: "concrete", roughness: 0.85 },
  metal: { color: 0x2a3135, roughness: 0.4, metalness: 0.6 },
  fabric: { color: 0xbfb19b, roughness: 0.95 },
  linen: { color: 0xf4f0e8, roughness: 0.95 },
  cabinet: { color: 0xe9e2d5, roughness: 0.7 },
  counter: { color: 0x4b4741, roughness: 0.4 },
  carBody: { color: 0x3d6f80, roughness: 0.28, metalness: 0.5 },
  carGlass: { color: 0x1f2a30, roughness: 0.1, metalness: 0.3 },
  tyre: { color: 0x1c1e1f, roughness: 0.9 },
};

/**
 * Materials shared by every house (and the scene's environment, via extraDefs).
 * get(key, fade) returns a cached material; fade=true gives a separate clone so roof and
 * upper floor can fade without touching the rest. dispose() frees materials only:
 * textures belong to the caller.
 */
export function materialKit(THREE, tex, extraDefs = {}) {
  const defs = { ...MAT_DEFS, ...extraDefs };
  const cache = new Map();
  function make(key) {
    const d = defs[key];
    if (!d) throw new Error(`unknown material ${key}`);
    const { map, color, basic, ...rest } = d;
    const opts = { color: new THREE.Color(color), ...rest };
    if (map) opts.map = tex[map];
    const ctor = basic ? THREE.MeshBasicMaterial : THREE.MeshStandardMaterial;
    if (basic) { delete opts.roughness; delete opts.metalness; delete opts.envMapIntensity; }
    const m = new ctor(opts);
    m.name = key;
    return m;
  }
  return {
    tex,
    get(key, fade = false) {
      const k = fade ? `${key}@fade` : key;
      if (!cache.has(k)) {
        const m = make(key);
        if (fade) m.userData.fade = true;
        cache.set(k, m);
      }
      return cache.get(k);
    },
    dispose() {
      for (const m of cache.values()) m.dispose();
      cache.clear();
    },
  };
}

// --- geometry helpers ------------------------------------------------------------

export function boxGeo(THREE, w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const S = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let i = 0; i < uv.count; i++) {
    const s = S[i >> 2];
    uv.setXY(i, uv.getX(i) * s[0], uv.getY(i) * s[1]);
  }
  return g;
}

/** Convex polygon (3D points, any winding) → non-indexed geometry facing `hint`. */
export function polyGeo(THREE, pts, hint, uvOf) {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) { pts = [...pts].reverse(); nx = -nx; ny = -ny; nz = -nz; }
  const l = Math.hypot(nx, ny, nz) || 1;
  nx /= l; ny /= l; nz /= l;
  const tri = pts.length - 2;
  const pos = new Float32Array(tri * 9), nor = new Float32Array(tri * 9), uv = new Float32Array(tri * 6);
  for (let t = 0; t < tri; t++) {
    const idx = [0, t + 1, t + 2];
    for (let k = 0; k < 3; k++) {
      const p = pts[idx[k]], o = t * 9 + k * 3;
      pos[o] = p[0]; pos[o + 1] = p[1]; pos[o + 2] = p[2];
      nor[o] = nx; nor[o + 1] = ny; nor[o + 2] = nz;
      const [u, v] = uvOf(p);
      uv[t * 6 + k * 2] = u; uv[t * 6 + k * 2 + 1] = v;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

/** Concatenate geometries (position/normal/uv) into one non-indexed geometry. */
export function mergeGeometries(THREE, geoms) {
  const flat = geoms.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const g of flat) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  let col = null;
  if (flat.some((g) => g.attributes.color)) col = new Float32Array(n * 3).fill(1);
  let o = 0;
  for (const g of flat) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    if (col && g.attributes.color) col.set(g.attributes.color.array, o * 3);
    o += c;
  }
  for (const g of flat) g.dispose();
  for (const g of geoms) g.dispose();
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute("color", new THREE.BufferAttribute(col, 3));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

function flipWinding(g) {
  for (const name of ["position", "normal", "uv", "color"]) {
    const a = g.attributes[name];
    if (!a) continue;
    const k = a.itemSize, arr = a.array;
    for (let t = 0; t + 3 * k <= arr.length; t += 3 * k) {
      for (let j = 0; j < k; j++) {
        const i1 = t + k + j, i2 = t + 2 * k + j;
        const tmp = arr[i1]; arr[i1] = arr[i2]; arr[i2] = tmp;
      }
    }
    a.needsUpdate = true;
  }
}

function pointInPoly([x, z], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// --- builder -------------------------------------------------------------------------

const OPENING_DEFAULTS = {
  window: { y: 0.95, h: 1.35 },
  high: { y: 1.75, h: 0.55 },
  door: { y: 0, h: 2.25 },
  glass: { y: 0.02, h: 2.45 },
  open: { y: 0, h: 2.2 },
};

export class Builder {
  constructor(THREE, kit, style) {
    this.T = THREE;
    this.kit = kit;
    this.style = style;
    this.parts = new Map();
    this.m = new THREE.Matrix4();
  }

  add(geo, mat, layer = "main") {
    const key = `${layer}|${mat}`;
    if (!this.parts.has(key)) this.parts.set(key, []);
    this.parts.get(key).push(geo);
    return geo;
  }

  /** Axis-aligned box from two corners. */
  box(mat, x0, y0, z0, x1, y1, z1, layer) {
    const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0), d = Math.abs(z1 - z0);
    if (w < 1e-4 || h < 1e-4 || d < 1e-4) return null;
    const g = boxGeo(this.T, w, h, d);
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    return this.add(g, mat, layer);
  }

  /** Box given in a local frame, then transformed by matrix m. */
  boxM(mat, m, x0, y0, z0, x1, y1, z1, layer) {
    const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0), d = Math.abs(z1 - z0);
    if (w < 1e-4 || h < 1e-4 || d < 1e-4) return null;
    const g = boxGeo(this.T, w, h, d);
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    g.applyMatrix4(m);
    return this.add(g, mat, layer);
  }

  cyl(mat, x, z, r, y0, y1, seg = 12, layer) {
    const g = new this.T.CylinderGeometry(r, r, y1 - y0, seg, 1);
    g.translate(x, (y0 + y1) / 2, z);
    return this.add(g, mat, layer);
  }

  poly(mat, pts, hint, uvOf, layer) {
    return this.add(polyGeo(this.T, pts, hint, uvOf || ((p) => [p[0], p[2]])), mat, layer);
  }

  /**
   * A wall along a→b (x,z), from y0 up h metres, thickness t, with openings
   * [{s (m from a), w, kind, y?, h?}]. outward = unit (x,z) pointing outside, or null.
   */
  wall({ a, b, y0, h, t = 0.2, mat, openings = [], outward = null, layer = "main", style = this.style }) {
    const THREE = this.T;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const L = Math.hypot(dx, dz);
    const ux = dx / L, uz = dz / L;
    const m = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(ux, 0, uz), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-uz, 0, ux),
    ).setPosition(a[0], y0, a[1]);
    // +1 when the wall's local +z faces outside.
    const out = outward ? Math.sign(-uz * outward[0] + ux * outward[1]) || 1 : 1;
    const ops = openings.map((o) => ({ ...OPENING_DEFAULTS[o.kind], ...o })).sort((p, q) => p.s - q.s);
    let cur = 0;
    const ht = t / 2;
    for (const o of ops) {
      const s0 = Math.max(cur, o.s), s1 = Math.min(L, o.s + o.w);
      if (s0 > cur) this.boxM(mat, m, cur, 0, -ht, s0, h, ht, layer);
      if (o.y > 0) this.boxM(mat, m, s0, 0, -ht, s1, o.y, ht, layer);
      if (o.y + o.h < h) this.boxM(mat, m, s0, o.y + o.h, -ht, s1, h, ht, layer);
      cur = Math.max(cur, s1);
      if (o.kind !== "open") this.fill(m, { ...o, s: s0, w: s1 - s0 }, t, out, layer, style);
    }
    if (cur < L) this.boxM(mat, m, cur, 0, -ht, L, h, ht, layer);
  }

  /** Window/door/glazing inside an opening, in wall-local coordinates. */
  fill(m, o, t, out, layer, style) {
    const ft = 0.06, fd = style.frameDepth || 0.07;
    const wc = -out * (style.inset ?? 0.03); // frame plane: a little inside the wall centre
    const F = style.frame, x0 = o.s, x1 = o.s + o.w, y0 = o.y, y1 = o.y + o.h;
    const b = (mat, a0, b0, c0, a1, b1, c1) => this.boxM(mat, m, a0, b0, c0, a1, b1, c1, layer);
    const fz0 = wc - fd / 2, fz1 = wc + fd / 2;
    // jambs + head
    b(F, x0, y0, fz0, x0 + ft, y1, fz1);
    b(F, x1 - ft, y0, fz0, x1, y1, fz1);
    b(F, x0 + ft, y1 - ft, fz0, x1 - ft, y1, fz1);
    if (o.kind === "door") {
      const leaves = o.w >= 1.15 ? 2 : 1;
      const lw = (o.w - 2 * ft) / leaves;
      for (let i = 0; i < leaves; i++) {
        const a = x0 + ft + i * lw;
        b(style.door, a + 0.005, y0, wc - 0.025, a + lw - 0.005, y1 - ft, wc + 0.025);
        // raised panel lines read as a crafted door
        b(style.door, a + 0.12, y0 + 0.2, wc + out * 0.025, a + lw - 0.12, y0 + 0.95, wc + out * 0.04);
        b(style.door, a + 0.12, y0 + 1.15, wc + out * 0.025, a + lw - 0.12, y1 - ft - 0.2, wc + out * 0.04);
      }
      return;
    }
    // sill / bottom rail
    b(F, x0 + ft, y0, fz0, x1 - ft, y0 + ft, fz1);
    const gx0 = x0 + ft, gx1 = x1 - ft, gy0 = y0 + ft, gy1 = y1 - ft;
    b("glass", gx0, gy0, wc - 0.008, gx1, gy1, wc + 0.008);
    // mullions
    const pane = o.kind === "glass" ? 1.5 : style.mullion ? 0.75 : 9;
    const n = Math.max(1, Math.round((gx1 - gx0) / pane));
    for (let i = 1; i < n; i++) {
      const x = gx0 + ((gx1 - gx0) * i) / n;
      b(F, x - 0.025, gy0, fz0, x + 0.025, gy1, fz1);
    }
    if (style.transom && o.kind === "window" && o.h > 1.1) {
      const y = gy1 - 0.42;
      b(F, gx0, y - 0.02, fz0, gx1, y + 0.02, fz1);
    }
    if (style.sill && o.kind === "window") {
      const so = out * (t / 2);
      b(style.sillMat || "trim", x0 - 0.07, y0 - 0.06, so - out * 0.05, x1 + 0.07, y0, so + out * 0.06);
    }
    if (style.shutters && o.kind === "window") {
      const so = out * (t / 2);
      const sw = Math.min(0.55, o.w / 2);
      for (const [a0, a1] of [[x0 - sw - 0.04, x0 - 0.04], [x1 + 0.04, x1 + sw + 0.04]]) {
        b(style.shutterMat, a0, y0 - 0.02, so + out * 0.005, a1, y1 + 0.02, so + out * 0.04);
        for (let y = y0 + 0.12; y < y1 - 0.06; y += 0.12) {
          b(style.shutterMat, a0 + 0.04, y, so + out * 0.04, a1 - 0.04, y + 0.03, so + out * 0.06);
        }
      }
    }
    if (style.headTrim && o.kind !== "glass") {
      const so = out * (t / 2);
      b("trim", x0 - 0.1, y1, so - out * 0.02, x1 + 0.1, y1 + 0.12, so + out * 0.05);
    }
  }

  /** Exterior walls around a rectilinear outline (outer faces), with per-edge openings. */
  outline(poly, edges, { y0, h, t = 0.2, mat, layer = "main" }) {
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const P = poly[i], Q = poly[(i + 1) % n];
      const L = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
      const ux = (Q[0] - P[0]) / L, uz = (Q[1] - P[1]) / L;
      let ix = -uz, iz = ux;
      const mid = [(P[0] + Q[0]) / 2 + ix * 0.05, (P[1] + Q[1]) / 2 + iz * 0.05];
      if (!pointInPoly(mid, poly)) { ix = -ix; iz = -iz; }
      const e = edges[i] || {};
      const a = [P[0] + ix * t / 2 - ux * t / 2, P[1] + iz * t / 2 - uz * t / 2];
      const b = [Q[0] + ix * t / 2 + ux * t / 2, Q[1] + iz * t / 2 + uz * t / 2];
      this.wall({
        a, b, y0, h, t, mat: e.mat || mat, layer,
        outward: [-ix, -iz],
        openings: (e.open || []).map((o) => ({ ...o, s: o.s + t / 2 })),
      });
    }
  }

  /** Hip roof over the rectangle (already including overhangs); eave edge top at yE. */
  hipRoof(x0, z0, x1, z1, yE, pitch, { layer = "roof", fascia = "trim", mat = "tile", cap = "tileCap", soffit = true } = {}) {
    const tp = Math.tan(pitch), cp = Math.cos(pitch);
    const W = x1 - x0, D = z1 - z0;
    const faces = [];
    if (W >= D) {
      const hh = D / 2, yR = yE + hh * tp, zc = (z0 + z1) / 2;
      const r0 = [x0 + hh, yR, zc], r1 = [x1 - hh, yR, zc];
      faces.push([[[x0, yE, z0], [x1, yE, z0], r1, r0], [0, 0, 1], z0]);
      faces.push([[[x1, yE, z1], [x0, yE, z1], r0, r1], [0, 0, -1], -z1]);
      faces.push([[[x0, yE, z1], [x0, yE, z0], r0], [1, 0, 0], x0]);
      faces.push([[[x1, yE, z0], [x1, yE, z1], r1], [-1, 0, 0], -x1]);
      if (cap) this.box(cap, r0[0] - 0.1, yR - 0.04, zc - 0.11, r1[0] + 0.1, yR + 0.08, zc + 0.11, layer);
    } else {
      const hh = W / 2, yR = yE + hh * tp, xc = (x0 + x1) / 2;
      const r0 = [xc, yR, z0 + hh], r1 = [xc, yR, z1 - hh];
      faces.push([[[x0, yE, z1], [x0, yE, z0], r0, r1], [1, 0, 0], x0]);
      faces.push([[[x1, yE, z0], [x1, yE, z1], r1, r0], [-1, 0, 0], -x1]);
      faces.push([[[x0, yE, z0], [x1, yE, z0], r0], [0, 0, 1], z0]);
      faces.push([[[x1, yE, z1], [x0, yE, z1], r1], [0, 0, -1], -z1]);
      if (cap) this.box(cap, xc - 0.11, yR - 0.04, r0[2] - 0.1, xc + 0.11, yR + 0.08, r1[2] + 0.1, layer);
    }
    for (const [pts, s, s0] of faces) {
      const e = [s[2], 0, -s[0]]; // horizontal, along the eave
      this.poly(mat, pts, [0, 1, 0], (p) => [p[0] * e[0] + p[2] * e[2], (p[0] * s[0] + p[2] * s[2] - s0) / cp], layer);
    }
    if (!soffit) return yE + (Math.min(W, D) / 2) * tp;
    // fascia band and flat soffit (also the ceiling seen from the corredor)
    const fb = yE - 0.2, f = 0.05;
    this.box(fascia, x0 - f, fb, z0 - f, x1 + f, yE + 0.02, z0, layer);
    this.box(fascia, x0 - f, fb, z1, x1 + f, yE + 0.02, z1 + f, layer);
    this.box(fascia, x0 - f, fb, z0, x0, yE + 0.02, z1, layer);
    this.box(fascia, x1, fb, z0, x1 + f, yE + 0.02, z1, layer);
    this.box("ceiling", x0, fb, z0, x1, fb + 0.02, z1, layer);
    return yE + (Math.min(W, D) / 2) * tp;
  }

  /** Gable roof with the ridge along z at xm; slopes reach yE at x0 and x1. */
  gableRoof(x0, x1, z0, z1, yE, pitch, { layer = "roof", fascia = "trim" } = {}) {
    const THREE = this.T;
    const tp = Math.tan(pitch), cp = Math.cos(pitch);
    const xm = (x0 + x1) / 2, yR = yE + (xm - x0) * tp, th = 0.12;
    for (const [xe, s] of [[x0, 1], [x1, -1]]) {
      const pts = [[xe, yE, z0], [xe, yE, z1], [xm, yR, z1], [xm, yR, z0]];
      this.poly("tile", pts, [0, 1, 0], (p) => [p[2], ((p[0] - xe) * s) / cp], layer);
      this.poly("ceiling", pts.map((p) => [p[0], p[1] - th, p[2]]), [0, -1, 0], (p) => [p[2], p[0]], layer);
      // eave fascia
      const fx0 = s > 0 ? xe - 0.05 : xe, fx1 = s > 0 ? xe : xe + 0.05;
      this.box(fascia, fx0, yE - th - 0.12, z0 - 0.05, fx1, yE + 0.02, z1 + 0.05, layer);
      // barge boards along the rakes
      const len = (xm - x0) / cp;
      for (const [z, dz] of [[z0, -1], [z1, 1]]) {
        const m = new THREE.Matrix4().makeRotationZ(s * pitch).setPosition((xe + xm) / 2, (yE + yR) / 2 - 0.08, z + dz * 0.025);
        this.boxM(fascia, m, -len / 2 - 0.03, -0.12, -0.025, len / 2 + 0.03, 0.1, 0.025, layer);
      }
    }
    this.box("tileCap", xm - 0.12, yR - 0.04, z0 - 0.06, xm + 0.12, yR + 0.08, z1 + 0.06, layer);
    return yR;
  }

  /** Triangular gable infill in the plane z, from x0..x1 at yB to the apex (xm, yA). */
  gable(mat, x0, x1, yB, yA, z, t, layer = "roof") {
    const xm = (x0 + x1) / 2;
    const tri = [[x0, yB, z], [x1, yB, z], [xm, yA, z]];
    this.poly(mat, tri.map((p) => [p[0], p[1], p[2] - t / 2]), [0, 0, -1], (p) => [p[0], p[1]], layer);
    this.poly(mat, tri.map((p) => [p[0], p[1], p[2] + t / 2]), [0, 0, 1], (p) => [p[0], p[1]], layer);
  }

  // --- furniture & details -----------------------------------------------------

  bed(x0, z0, x1, z1, y, head) {
    this.box("woodDark", x0, y, z0, x1, y + 0.32, z1);
    this.box("linen", x0 + 0.03, y + 0.32, z0 + 0.03, x1 - 0.03, y + 0.55, z1 - 0.03);
    const hz = head === "z1" ? [z1 - 0.08, z1] : [z0, z0 + 0.08];
    this.box("woodDark", x0, y, hz[0], x1, y + 1.0, hz[1]);
    const pz = head === "z1" ? [z1 - 0.55, z1 - 0.15] : [z0 + 0.15, z0 + 0.55];
    this.box("linen", x0 + 0.12, y + 0.55, pz[0], x1 - 0.12, y + 0.68, pz[1]);
    const bz = head === "z1" ? [z0 + 0.03, z0 + 0.8] : [z1 - 0.8, z1 - 0.03];
    this.box("fabric", x0 + 0.01, y + 0.5, bz[0], x1 - 0.01, y + 0.58, bz[1]);
  }

  sofa(x0, z0, x1, z1, y, backSide) {
    this.box("fabric", x0, y, z0, x1, y + 0.42, z1);
    const t = 0.2;
    const back = { z0: [x0, z0, x1, z0 + t], z1: [x0, z1 - t, x1, z1], x0: [x0, z0, x0 + t, z1], x1: [x1 - t, z0, x1, z1] }[backSide];
    this.box("fabric", back[0], y, back[1], back[2], y + 0.82, back[3]);
  }

  table(x0, z0, x1, z1, y, h = 0.75) {
    this.box("wood", x0, y + h - 0.05, z0, x1, y + h, z1);
    const l = 0.06;
    for (const [x, z] of [[x0 + 0.05, z0 + 0.05], [x1 - 0.05 - l, z0 + 0.05], [x0 + 0.05, z1 - 0.05 - l], [x1 - 0.05 - l, z1 - 0.05 - l]]) {
      this.box("woodDark", x, y, z, x + l, y + h - 0.05, z + l);
    }
  }

  counter(x0, z0, x1, z1, y) {
    this.box("cabinet", x0, y, z0, x1, y + 0.86, z1);
    this.box("counter", x0 - 0.02, y + 0.86, z0 - 0.02, x1 + 0.02, y + 0.9, z1 + 0.02);
  }

  /** Low-poly car: body along z, nose toward −z (the street). */
  car(xc, z0, y = 0.12) {
    const w = 1.78, L = 4.4, x0 = xc - w / 2, x1 = xc + w / 2;
    this.box("carBody", x0, y + 0.28, z0, x1, y + 0.82, z0 + L);
    this.box("carBody", x0 + 0.12, y + 0.82, z0 + 1.25, x1 - 0.12, y + 1.38, z0 + 3.6);
    this.box("carGlass", x0 + 0.1, y + 0.86, z0 + 1.32, x1 - 0.1, y + 1.3, z0 + 3.5);
    for (const zz of [z0 + 0.85, z0 + L - 0.85]) {
      for (const xx of [x0 + 0.05, x1 - 0.05]) {
        const g = new this.T.CylinderGeometry(0.33, 0.33, 0.22, 10);
        g.rotateZ(Math.PI / 2);
        g.translate(xx, y + 0.33, zz);
        this.add(g, "tyre");
      }
    }
  }

  steps(x0, x1, zFront, yTop, n = 3, depth = 0.3, mat = "stone") {
    for (let i = 0; i < n; i++) {
      const y = (yTop * (i + 1)) / n;
      this.box(mat, x0, 0, zFront + i * depth, x1, y, zFront + n * depth);
    }
  }

  railing(x0, z0, x1, z1, y, h, mat, step = 0.13) {
    const L = Math.hypot(x1 - x0, z1 - z0);
    const ux = (x1 - x0) / L, uz = (z1 - z0) / L;
    const r = 0.035;
    const along = (u0, u1, yy0, yy1, rr) => {
      const ax = x0 + ux * u0, az = z0 + uz * u0, bx = x0 + ux * u1, bz = z0 + uz * u1;
      this.box(mat, Math.min(ax, bx) - (ux ? 0 : rr), yy0, Math.min(az, bz) - (uz ? 0 : rr),
        Math.max(ax, bx) + (ux ? 0 : rr), yy1, Math.max(az, bz) + (uz ? 0 : rr));
    };
    along(0, L, y + h - 0.07, y + h, 0.05);
    along(0, L, y + 0.1, y + 0.15, 0.03);
    for (let u = step / 2; u < L; u += step) {
      const cx = x0 + ux * u, cz = z0 + uz * u;
      this.box(mat, cx - r / 2, y + 0.1, cz - r / 2, cx + r / 2, y + h - 0.07, cz + r / 2);
    }
  }

  /**
   * Hand over the raw parts as [{mat, layer, geometry}], transformed by m. Mirroring
   * matrices are allowed: triangle winding is fixed so the result can be merged and
   * drawn with an identity world matrix.
   */
  take(m) {
    const out = [];
    const flip = m && m.determinant() < 0;
    for (const [key, geoms] of this.parts) {
      const [layer, mat] = key.split("|");
      for (let g of geoms) {
        if (g.index) { const n = g.toNonIndexed(); g.dispose(); g = n; }
        if (m) g.applyMatrix4(m);
        if (flip) flipWinding(g);
        out.push({ mat, layer, geometry: g });
      }
    }
    this.parts.clear();
    return out;
  }

  /** Merge parts into one mesh per (layer, material). */
  bake() {
    const THREE = this.T;
    const group = new THREE.Group();
    const roofParts = [], upperParts = [];
    let tris = 0;
    for (const [key, geoms] of this.parts) {
      const [layer, mat] = key.split("|");
      const g = mergeGeometries(THREE, geoms);
      tris += g.attributes.position.count / 3;
      const mesh = new THREE.Mesh(g, this.kit.get(mat, layer !== "main"));
      mesh.name = key;
      mesh.castShadow = mat !== "water" && mat !== "glassRail";
      mesh.receiveShadow = true;
      group.add(mesh);
      if (layer === "roof") roofParts.push(mesh);
      if (layer === "upper") upperParts.push(mesh);
    }
    this.parts.clear();
    group.userData.roofParts = roofParts;
    group.userData.upperParts = upperParts;
    group.userData.tris = tris;
    return group;
  }
}

// --- designs ------------------------------------------------------------------------

const FL_LOW = 0.45;

function brisa(B) {
  const FL = FL_LOW, H = 2.7, yW = FL + H, w = 10, d = 8.5;
  B.box("base", 0, 0, 0, w, FL - 0.02, d);
  B.box("floor", 0.1, FL - 0.02, 2.2, w - 0.1, FL, d - 0.1);
  B.box("porch", 0, FL - 0.02, 0, w, FL, 2.2);
  B.outline([[0, 2.2], [w, 2.2], [w, d], [0, d]], [
    { open: [{ s: 0.9, w: 1.6, kind: "window" }, { s: 4.5, w: 1.0, kind: "door" }, { s: 7.4, w: 1.5, kind: "window", y: 1.05, h: 1.2 }] },
    { open: [{ s: 0.9, w: 1.0, kind: "window", y: 1.05, h: 1.2 }, { s: 3.9, w: 1.4, kind: "window" }] },
    { open: [{ s: 1.3, w: 1.4, kind: "window" }, { s: 4.1, w: 0.7, kind: "high" }, { s: 7.3, w: 1.4, kind: "window" }] },
    { open: [{ s: 1.0, w: 1.4, kind: "window" }, { s: 3.8, w: 1.4, kind: "window" }] },
  ], { y0: FL, h: H, mat: "plasterWarm" });
  // interior partitions
  const iw = (a, b, open = []) => B.wall({ a, b, y0: FL, h: H, t: 0.12, mat: "interior", openings: open });
  iw([0.2, 5.4], [9.8, 5.4], [{ s: 2.7, w: 0.85, kind: "open" }, { s: 4.2, w: 0.7, kind: "open" }, { s: 6.4, w: 0.85, kind: "open" }]);
  iw([4.2, 5.46], [4.2, 8.3]);
  iw([6.0, 5.46], [6.0, 8.3]);
  // furniture
  B.sofa(0.5, 4.45, 2.9, 5.3, FL, "z1");
  B.table(1.1, 3.4, 2.3, 3.95, FL, 0.42);
  B.table(4.6, 3.2, 6.0, 4.2, FL);
  B.counter(6.5, 2.3, 9.9, 2.9, FL);
  B.counter(9.3, 2.9, 9.9, 4.6, FL);
  B.bed(0.9, 6.3, 2.5, 8.3, FL, "z1");
  B.bed(7.2, 6.3, 8.8, 8.3, FL, "z1");
  B.counter(4.35, 7.7, 5.85, 8.3, FL);
  // porch: wooden posts, beam, railings, steps
  for (const x of [0.2, 4.0, 6.0, 9.8]) B.box("wood", x - 0.1, FL, 0.1, x + 0.1, yW, 0.3);
  B.box("wood", 0, yW - 0.26, 0.08, w, yW, 0.32);
  B.railing(0.3, 0.2, 3.9, 0.2, FL, 0.9, "wood");
  B.railing(6.1, 0.2, 9.7, 0.2, FL, 0.9, "wood");
  B.railing(0.2, 0.35, 0.2, 2.15, FL, 0.9, "wood");
  B.railing(9.8, 0.35, 9.8, 2.15, FL, 0.9, "wood");
  B.steps(4.1, 5.9, -0.9, FL);
  // porch planters either side of the steps
  for (const x of [3.3, 6.1]) B.box("teal", x, 0, -0.75, x + 0.6, 0.5, -0.15);
  // gable roof facing the street
  const pitch = (24 * Math.PI) / 180, tp = Math.tan(pitch);
  const ov = 0.6, yEdge = yW + 0.15 - ov * tp;
  const yR = B.gableRoof(-ov, w + ov, -0.55, d + 0.6, yEdge, pitch);
  B.gable("wood", 0, w, yW, yR - 0.17, 0.2, 0.18);
  B.gable("plasterWarm", 0, w, yW, yR - 0.17, d - 0.1, 0.2);
  B.box("ceiling", 0, yW - 0.03, -0.55, w, yW, 2.2, "roof");
  // gable vent: louvred square in the front gable
  B.box("trim", 4.45, yW + 0.85, 0.05, 5.55, yW + 1.55, 0.12, "roof");
  for (let y = yW + 0.92; y < yW + 1.5; y += 0.1) B.box("teal", 4.52, y, 0.02, 5.48, y + 0.05, 0.08, "roof");
  return {
    rooms: [
      { name_key: "room_livingDining", at: [2.7, 3.6] },
      { name_key: "room_kitchen", at: [7.9, 3.9] },
      { name_key: "room_bed", at: [2.1, 6.9] },
      { name_key: "room_bath", at: [5.1, 6.9] },
      { name_key: "room_bed", at: [7.9, 6.9] },
      { name_key: "room_porch", at: [5.0, 1.1] },
    ],
    door: [5.0, -0.9],
    // one parking pad beside the house; the scene tries the left side, then the right
    pads: [{ x0: -3.0, x1: -0.4, z1: 4.6, car: true }, { x0: w + 0.4, x1: w + 3.0, z1: 4.6, car: true }],
    drive: null,
  };
}

function ceiba(B) {
  const FL = FL_LOW, H = 2.8, yW = FL + H, w = 15, d = 12;
  // platform + carport slab
  B.box("base", 5, 0, 0, w, FL - 0.02, d);
  B.box("base", 0, 0, 8, 5, FL - 0.02, d);
  B.box("concrete", 0, 0, 0, 5, 0.1, 8);
  B.box("floor", 5.1, FL - 0.02, 2.4, 12.8, FL, 7.0);
  B.box("floor", 5.1, FL - 0.02, 7.0, w - 0.1, FL, d - 0.1);
  B.box("floor", 0.1, FL - 0.02, 8.0, 5.1, FL, d - 0.1);
  B.box("porch", 5, FL - 0.02, 0, w, FL, 2.4);
  B.box("porch", 12.8, FL - 0.02, 2.4, w, FL, 7.0);
  B.outline([[5, 2.4], [12.8, 2.4], [12.8, 7], [15, 7], [15, 12], [0, 12], [0, 8], [5, 8]], [
    { open: [{ s: 0.6, w: 1.8, kind: "window" }, { s: 2.6, w: 1.3, kind: "door" }, { s: 5.2, w: 1.8, kind: "window" }] },
    { open: [{ s: 1.4, w: 1.4, kind: "window" }] },
    { open: [{ s: 0.5, w: 1.2, kind: "window" }] },
    { open: [{ s: 2.0, w: 1.6, kind: "window" }] },
    { open: [{ s: 1.2, w: 1.6, kind: "window" }, { s: 5.0, w: 0.7, kind: "high" }, { s: 7.4, w: 1.6, kind: "window" }, { s: 10.6, w: 0.6, kind: "high" }, { s: 12.4, w: 1.6, kind: "window" }] },
    { open: [{ s: 0.8, w: 1.4, kind: "window" }, { s: 2.9, w: 0.6, kind: "high" }] },
    { open: [{ s: 1.0, w: 0.9, kind: "door" }] },
    { open: [{ s: 1.6, w: 1.6, kind: "window" }] },
  ], { y0: FL, h: H, mat: "plasterSand" });
  const iw = (a, b, open = []) => B.wall({ a, b, y0: FL, h: H, t: 0.12, mat: "interior", openings: open });
  iw([9.4, 2.5], [9.4, 8.0], [{ s: 0.9, w: 2.8, kind: "open" }]);
  iw([5.1, 8.0], [10.6, 8.0], [{ s: 0.9, w: 2.6, kind: "open" }]);
  iw([0.1, 9.3], [10.6, 9.3], [{ s: 1.3, w: 0.9, kind: "open" }, { s: 3.8, w: 0.7, kind: "open" }, { s: 6.3, w: 0.9, kind: "open" }]);
  iw([10.6, 7.0], [10.6, 11.9], [{ s: 1.1, w: 0.9, kind: "open" }, { s: 3.4, w: 0.7, kind: "open" }]);
  iw([10.6, 7.0], [12.8, 7.0]);
  iw([3.4, 9.3], [3.4, 11.9]);
  iw([5.2, 9.3], [5.2, 11.9]);
  iw([8.8, 9.3], [8.8, 11.9]);
  // furniture
  B.sofa(5.6, 5.4, 8.4, 6.3, FL, "z1");
  B.sofa(5.4, 3.6, 6.2, 5.2, FL, "x0");
  B.table(6.6, 4.2, 7.8, 4.9, FL, 0.42);
  B.table(10.0, 3.3, 11.6, 4.3, FL);
  B.counter(12.1, 4.6, 12.7, 7.0, FL);
  B.counter(9.5, 6.4, 12.1, 7.0, FL);
  B.bed(12.0, 9.8, 13.8, 11.9, FL, "z1");
  B.bed(6.2, 10.0, 7.8, 11.9, FL, "z1");
  B.bed(0.9, 10.0, 2.5, 11.9, FL, "z1");
  B.counter(9.0, 11.3, 10.5, 11.9, FL);
  B.counter(3.55, 11.3, 5.1, 11.9, FL);
  // corredor columns: round, white, with square base and capital
  const col = (x, z) => {
    B.box("trim", x - 0.17, FL, z - 0.17, x + 0.17, FL + 0.18, z + 0.17);
    B.cyl("trim", x, z, 0.12, FL + 0.18, yW - 0.2, 14);
    B.box("trim", x - 0.17, yW - 0.2, z - 0.17, x + 0.17, yW, z + 0.17);
  };
  for (const x of [5.25, 8.2, 11.1, 14.75]) col(x, 0.25);
  for (const z of [3.6, 6.75]) col(14.75, z);
  // carport posts (carport under the main roof)
  for (const z of [0.25, 4.0]) {
    B.box("trim", 0.08, 0, z - 0.17, 0.42, 0.18, z + 0.17);
    B.cyl("trim", 0.25, z, 0.12, 0.18, yW - 0.2, 14);
    B.box("trim", 0.08, yW - 0.2, z - 0.17, 0.42, yW, z + 0.17);
  }
  B.box("trim", 0, yW - 0.25, 0.1, w, yW, 0.4); // perimeter beam over columns
  B.box("trim", 0.1, yW - 0.25, 0.1, 0.4, yW, 8);
  B.box("trim", w - 0.4, yW - 0.25, 0.1, w - 0.1, yW, 7.0);
  B.railing(14.75, 0.45, 14.75, 3.4, FL, 0.85, "woodDark");
  B.steps(7.4, 9.0, -0.9, FL);
  B.car(2.5, 0.6);
  // hip roof over the whole 15 × 12 box, carport included
  const pitch = (21 * Math.PI) / 180, ov = 0.7;
  const yEdge = yW + 0.15 - ov * Math.tan(pitch);
  B.hipRoof(-ov, -ov, w + ov, d + ov, yEdge, pitch);
  return {
    rooms: [
      { name_key: "room_living", at: [7.2, 4.4] },
      { name_key: "room_kitchenDining", at: [11.1, 5.4] },
      { name_key: "room_master", at: [12.8, 8.6] },
      { name_key: "room_bath", at: [9.7, 10.6] },
      { name_key: "room_bed", at: [7.0, 9.8] },
      { name_key: "room_bath", at: [4.3, 10.6] },
      { name_key: "room_bed", at: [1.7, 9.8] },
      { name_key: "room_corredor", at: [10.0, 1.2] },
      { name_key: "room_carport", at: [2.5, 6.6] },
    ],
    door: [8.2, -0.9],
    pads: [],
    drive: { x0: 0.3, x1: 4.7, z1: 0 },
  };
}

function pacifico(B, rearSpace) {
  const FL = 0.35, H1 = 2.9, w = 12, d = 10, dUp = 7.5;
  const ySlab = FL + H1, yUp = ySlab + 0.3, H2 = 2.8, yTop = yUp + H2;
  B.box("base", 5.4, 0, 0, w, FL - 0.02, d);
  B.box("base", 0, 0, 6, 5.4, FL - 0.02, d);
  B.box("concrete", 0, 0, 0, 5.4, 0.1, 6);
  B.box("floor", 5.5, FL - 0.02, 1.4, w - 0.1, FL, d - 0.1);
  B.box("floor", 0.1, FL - 0.02, 6.1, 5.5, FL, d - 0.1);
  B.box("stone", 5.4, FL - 0.02, 0, w, FL, 1.4);
  B.outline([[5.4, 1.4], [12, 1.4], [12, 10], [0, 10], [0, 6], [5.4, 6]], [
    { open: [{ s: 0.7, w: 1.2, kind: "door", h: 2.6 }, { s: 2.8, w: 3.2, kind: "window", y: 0.8, h: 1.6 }] },
    { open: [{ s: 0.7, w: 1.0, kind: "window" }, { s: 4.4, w: 2.4, kind: "glass", y: 0.3, h: 2.2 }] },
    { open: [{ s: 0.6, w: 6.0, kind: "glass", h: 2.6 }, { s: 7.4, w: 2.0, kind: "window", y: 1.05, h: 1.1 }] },
    { open: [{ s: 1.2, w: 1.2, kind: "window", y: 1.05, h: 1.1 }] },
    { open: [{ s: 3.8, w: 0.9, kind: "door" }], mat: "wood" },
    { open: [{ s: 1.4, w: 2.0, kind: "high", y: 1.6, h: 0.6 }], mat: "wood" },
  ], { y0: FL, h: H1, mat: "plasterWhite" });
  const iw = (a, b, open = []) => B.wall({ a, b, y0: FL, h: H1, t: 0.12, mat: "interior", openings: open });
  iw([8.0, 1.5], [8.0, 4.6], [{ s: 1.6, w: 0.9, kind: "open" }]);
  iw([8.0, 4.6], [11.9, 4.6]);
  iw([5.4, 6.0], [5.4, 9.9], [{ s: 0.8, w: 2.4, kind: "open" }]);
  // stair in the entry hall
  for (let i = 0; i < 11; i++) {
    B.box("wood", 5.55, FL, 1.6 + i * 0.25, 6.6, FL + (i + 1) * 0.27, 1.6 + (i + 1) * 0.25);
  }
  // furniture
  B.sofa(8.3, 5.2, 11.6, 6.1, FL, "z0");
  B.sofa(11.0, 6.1, 11.9, 7.6, FL, "x1");
  B.table(9.2, 6.6, 10.4, 7.3, FL, 0.42);
  B.table(6.2, 7.6, 8.2, 8.6, FL);
  B.counter(0.1, 9.3, 5.2, 9.9, FL);
  B.counter(1.6, 7.2, 4.0, 8.0, FL);
  B.table(9.0, 2.0, 10.8, 2.8, FL);
  // carport posts (the upper floor spans the carport)
  for (const [x, z] of [[0.08, 0.08], [5.2, 0.08]]) B.box("frameDark", x, 0.1, z, x + 0.14, ySlab, z + 0.14);
  B.car(2.6, 0.9);

  // slab between floors (ground-floor ceiling) with a shading overhang at the back
  B.box("trim", -0.15, ySlab, -0.15, w + 0.15, yUp, d + 0.9, "roof");
  B.box("roofFlat", 0.1, yUp, dUp, w - 0.1, yUp + 0.02, d + 0.7, "upper");

  // upper floor
  B.box("floor", 0.1, yUp, 0.1, w - 0.1, yUp + 0.02, dUp - 0.1, "upper");
  B.outline([[0, 0], [w, 0], [w, dUp], [0, dUp]], [
    { open: [{ s: 0.8, w: 4.0, kind: "glass", y: 0.4, h: 2.0 }, { s: 6.6, w: 4.6, kind: "glass", y: 0.3, h: 2.2 }] },
    { open: [{ s: 2.0, w: 1.2, kind: "window" }] },
    { open: [{ s: 1.0, w: 4.5, kind: "glass" }, { s: 7.2, w: 1.6, kind: "window" }] },
    { open: [{ s: 2.2, w: 1.0, kind: "high", y: 1.5, h: 0.6 }] },
  ], { y0: yUp + 0.02, h: H2 - 0.02, mat: "plasterWhite", layer: "upper" });
  // wood cladding panel and vertical louvres on the street facade
  B.box("wood", 4.85, yUp, -0.06, 6.55, yTop, 0, "upper");
  B.box("wood", 0.55, yUp + 0.25, -0.42, 5.05, yUp + 0.33, -0.08, "upper");
  B.box("wood", 0.55, yTop - 0.2, -0.42, 5.05, yTop - 0.12, -0.08, "upper");
  for (let x = 0.62; x < 5.0; x += 0.19) B.box("wood", x, yUp + 0.33, -0.36, x + 0.06, yTop - 0.2, -0.22, "upper");
  // terrace glass railing on the ground-floor roof
  const ry = yUp + 0.02;
  B.box("glassRail", 0.1, ry, d + 0.72, w - 0.1, ry + 1.0, d + 0.76, "upper");
  B.box("glassRail", -0.1, ry, dUp, -0.06, ry + 1.0, d + 0.74, "upper");
  B.box("glassRail", w + 0.06, ry, dUp, w + 0.1, ry + 1.0, d + 0.74, "upper");
  B.box("metal", -0.12, ry + 1.0, d + 0.7, w + 0.12, ry + 1.05, d + 0.78, "upper");
  // roof slab with deep overhangs
  B.box("trim", -0.6, yTop, -1.0, w + 0.6, yTop + 0.28, dUp + 0.6, "roof");
  B.box("roofFlat", -0.45, yTop + 0.28, -0.85, w + 0.45, yTop + 0.3, dUp + 0.45, "roof");

  const rooms = [
    { name_key: "room_livingDining", at: [8.6, 7.6] },
    { name_key: "room_kitchen", at: [2.7, 8.4] },
    { name_key: "room_study", at: [10.0, 3.3] },
    { name_key: "room_entry", at: [7.0, 2.6] },
    { name_key: "room_carport", at: [2.7, 3.0] },
  ];
  // rear deck and pool, only where the lot leaves room behind the house
  if (rearSpace >= 3.2) {
    B.box("wood", 0, 0, d, w, FL - 0.05, d + 2.2);
    B.box("linen", 1.0, FL - 0.05, d + 0.6, 1.7, FL + 0.25, d + 2.0);
    B.box("linen", 2.1, FL - 0.05, d + 0.6, 2.8, FL + 0.25, d + 2.0);
    rooms.push({ name_key: "room_terrace", at: [7.5, d + 1.1] });
  }
  if (rearSpace >= POOL_DEPTH) {
    const px0 = 4.6, px1 = 11.6, pz0 = d + 2.2, pz1 = d + 5.8, e = 0.35;
    B.box("poolEdge", px0, 0, pz0, px1, 0.3, pz0 + e);
    B.box("poolEdge", px0, 0, pz1 - e, px1, 0.3, pz1);
    B.box("poolEdge", px0, 0, pz0 + e, px0 + e, 0.3, pz1 - e);
    B.box("poolEdge", px1 - e, 0, pz0 + e, px1, 0.3, pz1 - e);
    B.box("water", px0 + e, 0.05, pz0 + e, px1 - e, 0.22, pz1 - e);
    rooms.push({ name_key: "room_pool", at: [(px0 + px1) / 2, (pz0 + pz1) / 2] });
  }
  return { rooms, door: [6.7, 0], pads: [], drive: { x0: 0.3, x1: 5.1, z1: 0 } };
}

/** Depth behind the footprint (m) that Pacífico needs for its deck + pool. */
export const POOL_DEPTH = 6.8;

const STYLES = {
  brisa: { frame: "frameWhite", door: "teal", sill: true, shutters: true, shutterMat: "teal", mullion: true, transom: false, headTrim: true },
  ceiba: { frame: "woodDark", door: "wood", sill: true, shutters: false, mullion: true, transom: true, headTrim: true },
  pacifico: { frame: "frameDark", door: "wood", sill: false, shutters: false, mullion: false, inset: 0.05, frameDepth: 0.06 },
};

const BUILDERS = { brisa, ceiba, pacifico };

/**
 * Build a design as a THREE.Group in house-local metres (see the header).
 * opts.cutaway: start with roof and upper floor hidden. opts.kit: shared material kit
 * (otherwise one is created and owned by the group: userData.ownKit). opts.rearSpace:
 * free depth behind the footprint, for Pacífico's deck and pool (default: plenty).
 */
export function buildHouse(THREE, designId, opts = {}) {
  const build = BUILDERS[designId];
  if (!build) throw new Error(`unknown design ${designId}`);
  let kit = opts.kit;
  const ownKit = !kit;
  if (!kit) {
    if (!opts.textures) throw new Error("buildHouse needs opts.kit or opts.textures");
    kit = materialKit(THREE, opts.textures);
  }
  const B = new Builder(THREE, kit, STYLES[designId]);
  const info = build(B, opts.rearSpace ?? 20);
  const group = B.bake();
  group.name = `house-${designId}`;
  group.userData.design = designId;
  group.userData.rooms = info.rooms;
  group.userData.site = { door: info.door, pads: info.pads, drive: info.drive };
  if (ownKit) group.userData.ownKit = kit;
  if (opts.cutaway) for (const m of [...group.userData.roofParts, ...group.userData.upperParts]) m.visible = false;
  return group;
}

/** Free a house built by buildHouse: its geometries (and its kit, if it owns one). */
export function disposeHouse(group) {
  group.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
  if (group.userData.ownKit) group.userData.ownKit.dispose();
  if (group.parent) group.parent.remove(group);
}
