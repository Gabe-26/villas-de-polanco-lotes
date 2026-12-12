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

import { furniture, FURNITURE_MATS } from "./furniture.js";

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
  // clear glass: see the garden from inside and the furnished rooms from outside
  glass: { color: 0x9db7bf, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.2, depthWrite: false, envMapIntensity: 1.6 },
  glassRail: { color: 0xa9cad1, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.28, depthWrite: false, envMapIntensity: 1.5 },
  porch: { color: 0xd99673, map: "paving", roughness: 0.85 },
  floor: { color: 0xffffff, map: "floor", roughness: 0.6 },
  concrete: { color: 0xdcd6cb, map: "concrete", roughness: 0.9 },
  roofFlat: { color: 0xcfc9bc, map: "plaster", roughness: 0.95 },
  water: { color: 0xffffff, map: "water", roughness: 0.03, metalness: 0.05, envMapIntensity: 1.5 },
  poolEdge: { color: 0xf1ebdf, map: "concrete", roughness: 0.85 },
  metal: { color: 0x2a3135, roughness: 0.4, metalness: 0.6 },
  doorInner: { color: 0xf3efe7, roughness: 0.55 },
  fabric: { color: 0xbfb19b, map: "upholstery", roughness: 1 },
  linen: { color: 0xf4f0e8, map: "linenTex", roughness: 1 },
  cabinet: { color: 0xe9e2d5, roughness: 0.7 },
  counter: { color: 0x4b4741, roughness: 0.4 },
  carBody: { color: 0x3d6f80, roughness: 0.28, metalness: 0.5 },
  carGlass: { color: 0x1f2a30, roughness: 0.1, metalness: 0.3 },
  tyre: { color: 0x1c1e1f, roughness: 0.9 },
};

/**
 * Materials shared by every house (and the scene's environment, via extraDefs).
 * get(key, layer) returns a cached material; a layer other than "main" ("roof", "upper")
 * gets its own clone so each layer can fade on its own. dispose() frees materials only:
 * textures belong to the caller.
 */
export function materialKit(THREE, tex, extraDefs = {}) {
  const defs = { ...MAT_DEFS, ...FURNITURE_MATS, ...extraDefs };
  const cache = new Map();
  function make(key) {
    const d = defs[key];
    if (!d) throw new Error(`unknown material ${key}`);
    const { map, color, basic, ...rest } = d;
    const opts = { color: new THREE.Color(color), ...rest };
    if (map) {
      // photographic PBR set (hq tier) when there is one for this texture, else the procedural map
      const pbr = tex.pbr && tex.pbr[map];
      if (pbr) {
        // painted surfaces (plain: true) keep only the relief of the photo, not its stains
        Object.assign(opts, { normalMap: pbr.normal, roughnessMap: pbr.arm, aoMap: pbr.arm, aoMapIntensity: 0.7 });
        if (pbr.plain) opts.normalScale = new THREE.Vector2(pbr.nScale || 0.45, pbr.nScale || 0.45);
        else opts.map = pbr.map;
        if (pbr.gain) opts.color.multiply(new THREE.Color(...pbr.gain));
      }
      else opts.map = tex[map];
    }
    const ctor = basic ? THREE.MeshBasicMaterial : THREE.MeshStandardMaterial;
    if (basic) { delete opts.roughness; delete opts.metalness; delete opts.envMapIntensity; }
    const m = new ctor(opts);
    m.name = key;
    return m;
  }
  return {
    tex,
    get(key, layer = "main") {
      const fade = layer && layer !== "main";
      const k = fade ? `${key}@${layer}` : key;
      if (!cache.has(k)) {
        const m = make(key);
        if (fade) m.userData.fade = layer;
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

/**
 * Box with rounded edges (radius r, `seg` steps per rounded edge), centred on the origin.
 * Vertices are packed toward the edges, then pushed onto the rounding; normals follow the
 * curve, so soft furnishings catch light like the real thing. UVs are in metres.
 */
export function roundedBoxGeo(THREE, w, h, d, r, seg = 3) {
  const N = 2 * seg + 1;
  const g = new THREE.BoxGeometry(w, h, d, N, N, N);
  const half = [w / 2, h / 2, d / 2], inner = half.map((x) => Math.max(1e-5, x - r));
  const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
  // grid index 0…N → coordinate: `seg` steps across each rim, one step across the flat middle
  const remap = (x, hx, ix) => {
    const i = Math.round(((x + hx) / (2 * hx)) * N);
    return i <= seg ? -hx + (i / seg) * (hx - ix) : ix + ((i - (N - seg)) / seg) * (hx - ix);
  };
  const v = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let k = 0; k < pos.count; k++) {
    v.set(remap(pos.getX(k), half[0], inner[0]), remap(pos.getY(k), half[1], inner[1]), remap(pos.getZ(k), half[2], inner[2]));
    c.set(Math.max(-inner[0], Math.min(inner[0], v.x)), Math.max(-inner[1], Math.min(inner[1], v.y)), Math.max(-inner[2], Math.min(inner[2], v.z)));
    n.subVectors(v, c);
    if (n.lengthSq() > 1e-12) {
      n.normalize();
      v.copy(c).addScaledVector(n, r);
      nor.setXYZ(k, n.x, n.y, n.z);
    }
    pos.setXYZ(k, v.x, v.y, v.z);
  }
  // metre UVs per face (BoxGeometry order: ±x, ±y, ±z; (N+1)² vertices each)
  const S = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]], per = (N + 1) * (N + 1);
  for (let k = 0; k < uv.count; k++) { const s = S[Math.floor(k / per)]; uv.setXY(k, uv.getX(k) * s[0], uv.getY(k) * s[1]); }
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
  slider: { y: 0.02, h: 2.3 },
};

export class Builder {
  constructor(THREE, kit, style) {
    this.T = THREE;
    this.kit = kit;
    this.style = style;
    this.parts = new Map();
    this.m = new THREE.Matrix4();
    this.layer = "main"; // default layer for parts added without one
    this.doors = []; // door leaves: built as hinged objects in bake()
    this._oid = 0; // opening id (twin leaves share one)
    // what was built where, for door swings and the furniture audit (house-local AABBs)
    this.solids = { walls: [], windows: [], doorways: [], pieces: [] };
    this._piece = null; // furniture piece being built
    this._wall = 0; // > 0 while building walls
    this.bevel = 0.008; // small rounding on furniture edges (catches light)
  }

  add(geo, mat, layer = this.layer) {
    const key = `${layer}|${mat}`;
    if (!this.parts.has(key)) this.parts.set(key, []);
    this.parts.get(key).push(geo);
    return geo;
  }

  /** Axis-aligned box from two corners. */
  box(mat, x0, y0, z0, x1, y1, z1, layer) {
    const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0), d = Math.abs(z1 - z0);
    if (w < 1e-4 || h < 1e-4 || d < 1e-4) return null;
    // furniture: soft rounding (this.round) or a small bevel on anything big enough to show it
    const r = this.round || (this._piece && this.bevel ? this.bevel : 0);
    const minDim = Math.min(w, h, d);
    const g = r && minDim > 0.02 && (this.round || minDim > 0.035)
      ? roundedBoxGeo(this.T, w, h, d, Math.min(r, minDim / 2 - 1e-4), this.round ? this.roundSeg || 3 : 1)
      : boxGeo(this.T, w, h, d);
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    if (this._piece) this._piece.boxes.push({ mat, min: [Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)], max: [Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)] });
    return this.add(g, mat, layer);
  }

  /** Box given in a local frame, then transformed by matrix m. */
  boxM(mat, m, x0, y0, z0, x1, y1, z1, layer) {
    const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0), d = Math.abs(z1 - z0);
    if (w < 1e-4 || h < 1e-4 || d < 1e-4) return null;
    const g = boxGeo(this.T, w, h, d);
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    g.applyMatrix4(m);
    if (this._wall) {
      g.computeBoundingBox();
      const bb = g.boundingBox;
      this.solids.walls.push({ mat, layer: layer || this.layer, min: bb.min.toArray(), max: bb.max.toArray() });
    }
    return this.add(g, mat, layer);
  }

  cyl(mat, x, z, r, y0, y1, seg = 12, layer) {
    if (this._piece) this._piece.boxes.push({ mat, min: [x - r, y0, z - r], max: [x + r, y1, z + r] });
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
  wall({ a, b, y0, h, t = 0.2, mat, openings = [], outward = null, layer = this.layer, style = this.style }) {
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
    this._wall++;
    for (const o of ops) {
      const c = [[o.s, o.y, -ht], [o.s + o.w, o.y + o.h, ht]].map(([px, py, pz]) => new THREE.Vector3(px, py, pz).applyMatrix4(m));
      const box = { kind: o.kind, layer, min: [0, 1, 2].map((k) => Math.min(c[0].getComponent(k), c[1].getComponent(k))), max: [0, 1, 2].map((k) => Math.max(c[0].getComponent(k), c[1].getComponent(k))) };
      (o.kind === "door" || o.kind === "open" || o.kind === "slider" ? this.solids.doorways : this.solids.windows).push(box);
    }
    for (const o of ops) {
      const s0 = Math.max(cur, o.s), s1 = Math.min(L, o.s + o.w);
      if (s0 > cur) this.boxM(mat, m, cur, 0, -ht, s0, h, ht, layer);
      if (o.y > 0) this.boxM(mat, m, s0, 0, -ht, s1, o.y, ht, layer);
      if (o.y + o.h < h) this.boxM(mat, m, s0, o.y + o.h, -ht, s1, h, ht, layer);
      cur = Math.max(cur, s1);
      if (o.kind !== "open") this.fill(m, { ...o, s: s0, w: s1 - s0 }, t, out, layer, style);
    }
    if (cur < L) this.boxM(mat, m, cur, 0, -ht, L, h, ht, layer);
    this._wall--;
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
    if (o.kind === "slider") {
      // sliding glass door: a fixed glass half (inner track, part of the wall) and a moving
      // half (outer track) that slides over it, built in bake()
      b(F, x0 + ft, y0, fz0, x1 - ft, y0 + ft, fz1); // sill track
      const pw = (o.w - 2 * ft) / 2, zIn = wc - out * 0.035, zOut = wc + out * 0.035;
      const a = x0 + ft, FR = 0.05;
      b(F, a, y0 + ft, zIn - 0.025, a + pw, y0 + ft + FR, zIn + 0.025);
      b(F, a, y1 - ft - FR, zIn - 0.025, a + pw, y1 - ft, zIn + 0.025);
      b(F, a, y0 + ft, zIn - 0.025, a + FR, y1 - ft, zIn + 0.025);
      b(F, a + pw - FR, y0 + ft, zIn - 0.025, a + pw, y1 - ft, zIn + 0.025);
      b("glass", a + FR, y0 + ft + FR, zIn - 0.006, a + pw - FR, y1 - ft - FR, zIn + 0.006);
      this.doors.push({ m: m.clone(), hx: a + pw, lw: pw, y0: y0 + ft, y1: y1 - ft, wc: zOut, out, dir: 1, mat: F, layer, slide: true, oid: ++this._oid });
      return;
    }
    if (o.kind === "door") {
      // leaves are hinged objects (they open in the walk-through): recorded here, built in bake()
      const leaves = o.w >= 1.15 ? 2 : 1;
      const lw = (o.w - 2 * ft) / leaves;
      const oid = ++this._oid;
      for (let i = 0; i < leaves; i++) {
        const a = x0 + ft + i * lw;
        const dir = leaves === 1 || i === 0 ? 1 : -1; // hinge on the leaf's outer jamb
        this.doors.push({ m: m.clone(), hx: dir > 0 ? a : a + lw, lw, y0, y1: y1 - ft, wc, out, dir, mat: style.door, layer, interior: !!o.interior, oid });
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
  outline(poly, edges, { y0, h, t = 0.2, mat, layer = this.layer }) {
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
      // leaf cards (indoor plants) use the scene's foliage material when there is one
      const material = mat === "leafCard" ? this.kit.foliage.mats.leaves2 : this.kit.get(mat, layer);
      const mesh = new THREE.Mesh(g, material);
      mesh.name = key;
      // glass lets the sun in: patches of sunlight on the floors inside
      mesh.castShadow = !["water", "glassRail", "glass", "lampGlow"].includes(mat);
      mesh.receiveShadow = true;
      group.add(mesh);
      if (layer === "roof") roofParts.push(mesh);
      if (layer === "upper") upperParts.push(mesh);
    }
    this.parts.clear();
    // door leaves: one pivot per leaf at its hinge; angle 0 = closed, `open` = swung inward
    const doors = [];
    // Which way an interior door swings: the side where its sweep hits the least
    // furniture and wall. Exterior doors always swing inward.
    const solidBoxes = this.solids.pieces.flatMap((p) => p.boxes).filter((b) => !/^art|lampGlow|mirror|rug|bathTile/.test(b.mat));
    const inBox = (p, b, e) => p.x > b.min[0] - e && p.x < b.max[0] + e && p.y > b.min[1] - e && p.y < b.max[1] + e && p.z > b.min[2] - e && p.z < b.max[2] + e;
    const sweepHits = (d, o) => {
      const base = d.m.clone().multiply(new THREE.Matrix4().makeTranslation(d.hx, d.y0, d.wc));
      const open = d.dir * o * (Math.PI / 2), R = new THREE.Matrix4(), p = new THREE.Vector3();
      let n = 0;
      for (let k = 1; k <= 9; k++) {
        R.copy(base).multiply(new THREE.Matrix4().makeRotationY((open * k) / 9));
        for (let r = 0.12; r <= d.lw + 1e-6; r += 0.12) {
          for (const yy of [0.25, 1.0, 1.8]) {
            p.set(d.dir * r, yy, 0).applyMatrix4(R);
            for (const b of solidBoxes) if (inBox(p, b, 0.02)) n++;
            if (k >= 3) for (const b of this.solids.walls) if (inBox(p, b, -0.01)) n++;
          }
        }
      }
      return n;
    };
    const swings = [];
    const box6 = ([a0, b0, c0, a1, b1, c1]) => {
      const g = boxGeo(THREE, Math.abs(a1 - a0), Math.abs(b1 - b0), Math.abs(c1 - c0));
      g.translate((a0 + a1) / 2, (b0 + b1) / 2, (c0 + c1) / 2);
      return g;
    };
    for (const d of this.doors) {
      const s = d.dir, lw = d.lw, h = d.y1 - d.y0;
      if (d.slide) {
        // moving glass panel: frame + glass, slides along the wall (−x) over the fixed half
        const FR = 0.05;
        const frame = new THREE.Mesh(mergeGeometries(THREE, [
          [0, 0, -0.025, lw, FR, 0.025], [0, h - FR, -0.025, lw, h, 0.025],
          [0, 0, -0.025, FR, h, 0.025], [lw - FR, 0, -0.025, lw, h, 0.025],
          [lw - 0.11, 0.9, -0.06, lw - 0.08, 1.3, 0.06], // pull handle
        ].map(box6)), this.kit.get(d.mat, d.layer));
        const glass = new THREE.Mesh(box6([FR, FR, -0.006, lw - FR, h - FR, 0.006]), this.kit.get("glass", d.layer));
        frame.castShadow = true; frame.receiveShadow = true;
        frame.userData.door = glass.userData.door = true;
        const base = d.m.clone().multiply(new THREE.Matrix4().makeTranslation(d.hx, d.y0, d.wc));
        const pivot = new THREE.Group();
        pivot.matrixAutoUpdate = false;
        pivot.matrix.copy(base);
        pivot.add(frame, glass);
        group.add(pivot);
        if (d.layer === "upper") upperParts.push(frame, glass);
        if (d.layer === "roof") roofParts.push(frame, glass);
        const centre = new THREE.Vector3(lw / 2, h / 2, 0).applyMatrix4(base);
        doors.push({ pivot, mesh: frame, base, open: -lw * 0.92, angle: 0, initial: 0, width: lw, centre, oid: d.oid, interior: false, slide: true });
        swings.push({ oid: d.oid, interior: false, hits: 0 });
        continue;
      }
      let o = d.out, hit = 0;
      if (d.interior) {
        const a = sweepHits(d, d.out), b = sweepHits(d, -d.out);
        if (b < a) o = -d.out;
        hit = Math.min(a, b);
      }
      swings.push({ oid: d.oid, interior: d.interior, hits: hit });
      const leaf = [
        [s > 0 ? 0.005 : -lw + 0.005, 0, -0.025, s > 0 ? lw - 0.005 : -0.005, h, 0.025],
        // raised panels on the outside face
        [s > 0 ? 0.12 : -lw + 0.12, 0.2, o * 0.025, s > 0 ? lw - 0.12 : -0.12, 0.95, o * 0.04],
        [s > 0 ? 0.12 : -lw + 0.12, 1.15, o * 0.025, s > 0 ? lw - 0.12 : -0.12, h - 0.2, o * 0.04],
        // handle
        [s > 0 ? lw - 0.16 : -lw + 0.1, 0.98, -0.07, s > 0 ? lw - 0.1 : -lw + 0.16, 1.04, 0.07],
      ].map(([a0, b0, c0, a1, b1, c1]) => {
        const g = boxGeo(THREE, Math.abs(a1 - a0), Math.abs(b1 - b0), Math.abs(c1 - c0));
        g.translate((a0 + a1) / 2, (b0 + b1) / 2, (c0 + c1) / 2);
        return g;
      });
      const mesh = new THREE.Mesh(mergeGeometries(THREE, leaf), this.kit.get(d.mat, d.layer));
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.userData.door = true;
      const base = d.m.clone().multiply(new THREE.Matrix4().makeTranslation(d.hx, d.y0, d.wc));
      const pivot = new THREE.Group();
      pivot.matrixAutoUpdate = false;
      const openAngle = s * o * (Math.PI / 2) * 0.95;
      const initial = d.interior ? openAngle : 0; // staged like a show home: inside doors open
      pivot.matrix.copy(base).multiply(new THREE.Matrix4().makeRotationY(initial));
      pivot.add(mesh);
      group.add(pivot);
      if (d.layer === "upper") upperParts.push(mesh);
      if (d.layer === "roof") roofParts.push(mesh);
      // centre of the closed leaf (house-local), for "is a door in front of me?"
      const centre = new THREE.Vector3(s * lw / 2, h / 2, 0).applyMatrix4(base);
      doors.push({ pivot, mesh, base, open: openAngle, angle: initial, initial, width: lw, centre, oid: d.oid, interior: d.interior });
    }
    this.doors = [];
    group.userData.solids = this.solids;
    group.userData.doorSwings = swings;
    this.solids = { walls: [], windows: [], doorways: [], pieces: [] };
    group.userData.lights = this.lights || [];
    this.lights = [];
    group.userData.roofParts = roofParts;
    group.userData.upperParts = upperParts;
    group.userData.doors = doors;
    group.userData.tris = tris;
    return group;
  }
}

// --- designs ------------------------------------------------------------------------

const FL_LOW = 0.45;

// Plans. Enclosed areas match each card; porches, the corredor, carports and terraces are
// covered or open structures outside the enclosed area (see DESIGNS in houses.js).
// Rooms carry `floor` (0 ground, 1 upper) for the "Ver distribución" labels.

const opening = (s, w = 0.85) => ({ s, w, kind: "open" });

/**
 * 12 cm partitions: [[a, b, openings?], ...] on one floor. Openings up to 1 m wide get a
 * hinged interior door; wider ones stay open (open-plan living).
 */
function partitions(B, y0, h, list) {
  const style = { ...B.style, door: "doorInner" };
  for (const [a, b, open = []] of list) {
    const openings = open.map((o) => (o.kind === "open" && o.w <= 1.0 ? { ...o, kind: "door", h: 2.1, interior: true } : o));
    B.wall({ a, b, y0, h, t: 0.12, mat: "interior", openings, style });
  }
}

/** Brisa: 10 × 8.5 = 85 m² enclosed, plus a 10 × 2 front porch under the same gable. */
function brisa(B) {
  const FL = FL_LOW, H = 2.7, yW = FL + H, w = 10, d = 10.5, z0 = 2.0;
  B.box("base", 0, 0, 0, w, FL - 0.02, d);
  B.box("floor", 0.1, FL - 0.02, z0, w - 0.1, FL, d - 0.1);
  B.box("porch", 0, FL - 0.02, 0, w, FL, z0);
  B.outline([[0, z0], [w, z0], [w, d], [0, d]], [
    { open: [{ s: 0.8, w: 2.0, kind: "slider" }, { s: 4.5, w: 1.0, kind: "door" }, { s: 7.4, w: 1.5, kind: "window", y: 1.05, h: 1.2 }] },
    { open: [{ s: 0.9, w: 1.0, kind: "window", y: 1.05, h: 1.2 }, { s: 5.0, w: 1.4, kind: "window" }] },
    { open: [{ s: 1.3, w: 1.4, kind: "window" }, { s: 4.1, w: 0.7, kind: "high" }, { s: 7.3, w: 1.4, kind: "window" }] },
    { open: [{ s: 1.0, w: 1.4, kind: "window" }, { s: 4.9, w: 1.4, kind: "window" }] },
  ], { y0: FL, h: H, mat: "plasterWarm" });
  // living/kitchen at the front; bedroom, bath, bedroom at the back
  partitions(B, FL, H, [
    [[0.1, 6.4], [9.9, 6.4], [opening(2.6), opening(4.5, 0.7), opening(6.8)]],
    [[4.2, 6.46], [4.2, 10.4]],
    [[6.0, 6.46], [6.0, 10.4]],
  ]);
  const yC = yW - 0.04; // ceiling underside
  // living: sofa against the partition, rug, coffee table, art; dining under a pendant
  B.rug(0.35, 3.6, 2.5, 5.3, FL);
  B.sofa(0.3, 5.45, 2.4, 6.34, FL, "z1"); // clear of the bedroom door at x 2.6
  B.table(0.85, 4.25, 1.95, 4.85, FL, 0.42);
  B.art(1.35, 6.34, FL + 1.65, "-z", 1.0, 0.7, "art1");
  B.plant(0.45, 2.45, FL, 1.1);
  B.dining(6.3, 3.35, 7.9, 4.3, FL, yC);
  // kitchen along the right wall: sink under the window, fridge at the back
  B.kitchen(9.3, 2.1, 9.9, 5.6, FL, "x1", { fridge: true, uppers: false, sink: 0.68, stove: 0.92 });
  // bedrooms: headboards against the solid bathroom partitions (windows stay clear)
  B.rug(1.5, 7.3, 3.7, 9.5, FL, "rugBlue");
  B.bed(2.1, 7.6, 4.14, 9.2, FL, "x1");
  B.nightstand(3.9, 7.28, FL);
  B.nightstand(3.9, 9.52, FL);
  B.wardrobe(2.85, 9.75, 4.1, 10.3, FL, "z1");
  B.rug(6.5, 7.3, 8.7, 9.8, FL, "rugBlue");
  B.bed(6.06, 7.9, 8.1, 9.5, FL, "x0");
  B.nightstand(6.3, 7.58, FL);
  B.nightstand(6.3, 9.82, FL);
  B.wardrobe(9.2, 8.55, 9.8, 10.25, FL, "x1");
  // bathroom: tiles, vanity, toilet, walk-in shower
  B.bathFloor(4.27, 6.5, 5.93, 10.3, FL);
  B.vanity(4.35, 9.8, 5.85, 10.3, FL, "z1");
  B.toilet(4.55, 7.65, FL, "x0");
  B.shower(4.95, 8.0, 5.93, 9.55, FL, "x0");
  // ceiling lights
  for (const [x, z] of [[1.8, 4.3], [8.9, 3.6], [2.2, 8.2], [5.1, 8.0], [8.0, 8.2], [5.0, 3.0]]) B.ceilingLight(x, z, yC);
  // porch: timber posts, beam, railings, steps, planters
  for (const x of [0.2, 4.0, 6.0, 9.8]) B.box("wood", x - 0.1, FL, 0.1, x + 0.1, yW, 0.3);
  B.box("wood", 0, yW - 0.26, 0.08, w, yW, 0.32);
  B.railing(0.3, 0.2, 3.9, 0.2, FL, 0.9, "wood");
  B.railing(6.1, 0.2, 9.7, 0.2, FL, 0.9, "wood");
  B.railing(0.2, 0.35, 0.2, 1.95, FL, 0.9, "wood");
  B.railing(9.8, 0.35, 9.8, 1.95, FL, 0.9, "wood");
  B.steps(4.1, 5.9, -0.9, FL);
  for (const x of [3.3, 6.1]) B.box("teal", x, 0, -0.75, x + 0.6, 0.5, -0.15);
  // gable roof facing the street
  const pitch = (24 * Math.PI) / 180, tp = Math.tan(pitch);
  const ov = 0.6, yEdge = yW + 0.15 - ov * tp;
  const yR = B.gableRoof(-ov, w + ov, -0.55, d + 0.6, yEdge, pitch);
  B.gable("wood", 0, w, yW, yR - 0.17, 0.2, 0.18);
  B.gable("plasterWarm", 0, w, yW, yR - 0.17, d - 0.1, 0.2);
  B.box("ceiling", 0, yW - 0.03, -0.55, w, yW, z0, "roof");
  B.box("interior", 0.1, yW - 0.04, z0 + 0.1, w - 0.1, yW, d - 0.1, "roof"); // ceiling inside
  B.box("trim", 4.45, yW + 0.85, 0.05, 5.55, yW + 1.55, 0.12, "roof");
  for (let y = yW + 0.92; y < yW + 1.5; y += 0.1) B.box("teal", 4.52, y, 0.02, 5.48, y + 0.05, 0.08, "roof");
  return {
    rooms: [
      { name_key: "room_livingDining", at: [2.9, 4.0] },
      { name_key: "room_kitchen", at: [8.0, 4.3] },
      { name_key: "room_bed", at: [2.1, 7.4] },
      { name_key: "room_bath", at: [5.1, 7.8] },
      { name_key: "room_bed", at: [8.0, 7.4] },
      { name_key: "room_porch", at: [5.0, 1.0] },
    ],
    floorY: [FL + 0.15],
    door: [5.0, -0.9],
    // one open parking pad beside the house; the scene tries the left side, then the right
    pads: [{ x0: -3.0, x1: -0.4, z1: 5.6, car: true }, { x0: w + 0.4, x1: w + 3.0, z1: 5.6, car: true }],
    drive: null,
  };
}

/**
 * Ceiba: L of 10 × 11 + 5 × 6 = 140 m² enclosed; a 10 × 2.4 corredor in front and a
 * 5 × 7.4 carport in the notch, both under the one hip roof.
 */
function ceiba(B) {
  const FL = FL_LOW, H = 2.8, yW = FL + H, w = 15, d = 13.4;
  B.box("base", 5, 0, 0, w, FL - 0.02, d);
  B.box("base", 0, 0, 7.4, 5, FL - 0.02, d);
  B.box("concrete", 0, 0, 0, 5, 0.1, 7.4);
  B.box("floor", 5.1, FL - 0.02, 2.4, w - 0.1, FL, d - 0.1);
  B.box("floor", 0.1, FL - 0.02, 7.4, 5.1, FL, d - 0.1);
  B.box("porch", 5, FL - 0.02, 0, w, FL, 2.4);
  B.outline([[5, 2.4], [15, 2.4], [15, 13.4], [0, 13.4], [0, 7.4], [5, 7.4]], [
    { open: [{ s: 0.9, w: 2.2, kind: "slider" }, { s: 3.6, w: 1.3, kind: "door" }, { s: 6.6, w: 1.8, kind: "window" }] },
    { open: [{ s: 1.6, w: 1.4, kind: "window" }, { s: 5.9, w: 1.9, kind: "slider" }, { s: 9.4, w: 0.7, kind: "high" }] },
    { open: [{ s: 1.6, w: 0.7, kind: "high" }, { s: 5.6, w: 0.6, kind: "high" }, { s: 7.6, w: 1.6, kind: "window" }, { s: 11.4, w: 1.6, kind: "window" }] },
    { open: [{ s: 1.2, w: 1.4, kind: "window" }, { s: 4.6, w: 0.6, kind: "high" }] },
    { open: [{ s: 1.0, w: 0.9, kind: "door" }] },
    { open: [{ s: 1.6, w: 1.6, kind: "window" }] },
  ], { y0: FL, h: H, mat: "plasterSand" });
  partitions(B, FL, H, [
    [[10, 2.5], [10, 7.4], [opening(0.9, 2.8)]], // sala | cocina-comedor, open plan
    [[5.1, 7.4], [10.4, 7.4], [opening(1.0, 2.6)]], // living | hall
    [[10.4, 7.4], [14.9, 7.4]], // kitchen | main bedroom
    [[0.1, 8.8], [10.4, 8.8], [opening(1.6), opening(6.0), opening(8.7, 0.7)]],
    [[5.0, 8.8], [5.0, 13.3]],
    [[8.4, 8.8], [8.4, 13.3]],
    [[10.4, 7.4], [10.4, 13.3], [opening(0.2, 0.9)]],
    [[10.4, 11.2], [14.9, 11.2], [opening(0.4, 0.7)]],
  ]);
  const yC = yW - 0.04; // ceiling underside
  // sala: L of sofas, rug, coffee table, art; kitchen L and dining in the open plan
  // sofas along the left wall and under the front window: the walk from the front door to
  // the hall and kitchen stays clear
  B.rug(5.9, 3.7, 8.3, 5.7, FL);
  B.sofa(5.22, 3.65, 6.12, 5.95, FL, "x0");
  B.sofa(8.3, 4.15, 9.25, 5.15, FL, "x1"); // armchair facing the sofa
  B.table(6.55, 4.2, 7.75, 4.9, FL, 0.42);
  B.art(9.94, 3.0, FL + 1.6, "-x", 0.6, 0.5, "art2");
  B.plant(5.5, 2.95, FL, 1.1);
  B.plant(9.6, 7.0, FL, 0.9);
  B.kitchen(12.4, 2.6, 14.8, 3.2, FL, "z0", { uppers: false, sink: 0.42, stove: 0 });
  B.kitchen(14.2, 3.26, 14.8, 5.6, FL, "x1", { uppers: false, sink: 0, stove: 0.45 });
  B.dining(10.8, 5.4, 12.4, 6.4, FL, yC);
  // main bedroom and its bathroom
  B.rug(12.0, 8.4, 14.6, 10.4, FL, "rugBlue");
  B.bed(12.4, 9.0, 14.2, 11.14, FL, "z1"); // clear of the bathroom door at x 10.8–11.5
  B.nightstand(12.08, 10.9, FL);
  B.nightstand(14.52, 10.9, FL);
  B.wardrobe(11.5, 7.46, 13.9, 8.06, FL, "z0");
  B.bathFloor(10.47, 11.27, 14.8, 13.2, FL);
  B.vanity(13.0, 12.68, 14.8, 13.2, FL, "z1");
  B.toilet(14.45, 11.95, FL, "x1");
  B.shower(10.47, 12.05, 11.9, 13.2, FL, "x1");
  // second and third bedrooms: headboards on solid partitions, windows clear
  B.rug(5.9, 9.9, 8.0, 12.1, FL, "rugBlue");
  B.bed(6.3, 10.2, 8.34, 11.8, FL, "x1");
  B.nightstand(8.1, 9.88, FL);
  B.nightstand(8.1, 12.12, FL);
  B.wardrobe(5.06, 9.6, 5.66, 11.8, FL, "x0");
  B.rug(2.5, 10.0, 4.6, 12.2, FL, "rugBlue");
  B.bed(2.9, 10.3, 4.94, 11.9, FL, "x1");
  B.nightstand(4.7, 9.98, FL);
  B.nightstand(4.7, 12.22, FL);
  B.wardrobe(2.75, 8.86, 4.75, 9.46, FL, "z0");
  // shared bathroom
  B.bathFloor(8.47, 8.87, 10.33, 13.2, FL);
  B.vanity(8.55, 12.68, 10.3, 13.2, FL, "z1");
  B.toilet(9.98, 9.6, FL, "x1");
  B.shower(8.47, 11.0, 9.6, 12.55, FL, "x1");
  // hall art and a plant by the side door
  B.art(4.0, 8.74, FL + 1.6, "-z", 0.8, 0.6, "art3");
  B.plant(0.5, 8.2, FL, 0.9);
  for (const [x, z] of [[7.5, 4.9], [13.4, 4.0], [5.0, 8.1], [13.3, 9.6], [12.6, 12.3], [6.9, 11.0], [9.4, 10.4], [3.0, 11.1]]) B.ceilingLight(x, z, yC);
  // corredor columns: round, white, square base and capital
  const col = (x, z, y0 = FL) => {
    B.box("trim", x - 0.17, y0, z - 0.17, x + 0.17, y0 + 0.18, z + 0.17);
    B.cyl("trim", x, z, 0.12, y0 + 0.18, yW - 0.2, 14);
    B.box("trim", x - 0.17, yW - 0.2, z - 0.17, x + 0.17, yW, z + 0.17);
  };
  for (const x of [5.25, 7.9, 10.6, 12.7, 14.75]) col(x, 0.25);
  for (const z of [0.25, 3.7]) col(0.25, z, 0);
  B.box("trim", 0, yW - 0.25, 0.1, w, yW, 0.4);
  B.box("trim", 0.1, yW - 0.25, 0.1, 0.4, yW, 7.4);
  B.railing(14.75, 0.45, 14.75, 2.25, FL, 0.85, "woodDark");
  B.steps(8.45, 10.05, -0.9, FL);
  B.car(2.5, 0.8);
  const pitch = (21 * Math.PI) / 180, ov = 0.7;
  const yEdge = yW + 0.15 - ov * Math.tan(pitch);
  B.hipRoof(-ov, -ov, w + ov, d + ov, yEdge, pitch);
  // ceilings inside (roof layer: hidden in plan view)
  B.box("interior", 5.1, yW - 0.04, 2.5, w - 0.1, yW, d - 0.1, "roof");
  B.box("interior", 0.1, yW - 0.04, 7.5, 5.1, yW, d - 0.1, "roof");
  return {
    rooms: [
      { name_key: "room_living", at: [7.4, 4.3] },
      { name_key: "room_kitchenDining", at: [12.4, 4.4] },
      { name_key: "room_master", at: [12.9, 8.9] },
      { name_key: "room_masterBath", at: [12.6, 12.2] },
      { name_key: "room_bed", at: [6.7, 10.2] },
      { name_key: "room_bath", at: [9.4, 10.9] },
      { name_key: "room_bed", at: [2.5, 10.2] },
      { name_key: "room_corredor", at: [11.5, 1.2] },
      { name_key: "room_carport", at: [2.5, 5.6] },
    ],
    floorY: [FL + 0.15],
    door: [9.25, -0.9],
    pads: [],
    drive: { x0: 0.3, x1: 4.7, z1: 0 },
  };
}

/**
 * Pacífico: ground floor 10 × 12 = 120 m² + upper floor 10 × 9 = 90 m² = 210 m² enclosed.
 * A 5 × 6 flat-roofed carport stands beside it; the upper floor has a terrace on the
 * ground floor's roof; deck and pool behind when the lot has room.
 */
function pacifico(B, rearSpace) {
  const FL = 0.35, H1 = 2.9, x0 = 5, w = 15, d = 12, dUp = 9;
  const ySlab = FL + H1, yUp = ySlab + 0.3, H2 = 2.8, yTop = yUp + H2;
  // --- ground floor
  B.box("base", x0, 0, 0, w, FL - 0.02, d);
  B.box("floor", x0 + 0.1, FL - 0.02, 0.1, w - 0.1, FL, d - 0.1);
  B.outline([[x0, 0], [w, 0], [w, d], [x0, d]], [
    { open: [{ s: 2.4, w: 1.2, kind: "door", h: 2.6 }, { s: 4.4, w: 0.7, kind: "high" }, { s: 6.6, w: 2.8, kind: "window", y: 0.8, h: 1.6 }] },
    { open: [{ s: 1.6, w: 1.2, kind: "window" }, { s: 6.0, w: 3.0, kind: "glass", y: 0.3, h: 2.2 }] },
    { open: [{ s: 0.8, w: 5.6, kind: "slider", h: 2.6 }, { s: 6.8, w: 2.2, kind: "window", y: 1.05, h: 1.1 }] },
    { open: [{ s: 1.6, w: 1.6, kind: "window", y: 1.05, h: 1.1 }, { s: 6.5, w: 0.9, kind: "door" }] },
  ], { y0: FL, h: H1, mat: "plasterWhite" });
  partitions(B, FL, H1, [
    [[8.8, 0.1], [8.8, 4.0], [opening(0.9, 0.7), opening(2.6, 0.7)]], // hall | baths
    [[8.8, 2.4], [11.0, 2.4]], // full bath | half bath
    [[11.0, 0.1], [11.0, 4.0]], // baths | bedroom 4
    [[8.8, 4.0], [14.9, 4.0], [opening(2.6, 0.9)]], // front rooms | living
  ]);
  // U-shaped stair in the entry hall: 18 risers of ~18 cm, 26 cm treads. Flight 1 climbs
  // toward the street (x 6.1–7.0), a landing runs along the front wall, flight 2 climbs
  // back (x 5.2–6.1) and arrives at the upper corridor. A white spine wall between the
  // flights; glass on the open side.
  const rise = (ySlab + 0.3 - FL) / 18, run = 0.26, zTop = 3.65, zLand = zTop - 8 * run;
  for (let i = 1; i <= 8; i++) { // flight 1: going −z
    const z1 = zTop - (i - 1) * run, z0 = z1 - run, yT = FL + i * rise;
    B.box("interior", 6.1, FL, z0, 7.0, yT - 0.04, z1);
    B.box("furnOak", 6.1, yT - 0.04, z0 - 0.02, 7.0, yT, z1);
    B.box("glassRail", 6.99, yT, z0, 7.01, yT + 0.9, z1);
  }
  { // handrail following the pitch of flight 1
    const T = B.T, y0 = FL + rise + 0.92, y1 = FL + 8 * rise + 0.92, dz = zTop - zLand, dy = y1 - y0, L = Math.hypot(dz, dy);
    const m = new T.Matrix4().makeTranslation(7.0, (y0 + y1) / 2, (zTop + zLand) / 2).multiply(new T.Matrix4().makeRotationX(Math.atan2(dy, dz)));
    B.boxM("metal", m, -0.03, -0.025, -L / 2 - 0.15, 0.03, 0.025, L / 2 + 0.15);
  }
  const yL = FL + 9 * rise; // landing
  B.box("interior", 5.2, FL, 0.25, 7.0, yL - 0.04, zLand);
  B.box("furnOak", 5.2, yL - 0.04, 0.25, 7.0, yL, zLand);
  B.box("glassRail", 6.99, yL, 0.25, 7.01, yL + 0.9, zLand);
  for (let j = 10; j <= 17; j++) { // flight 2: going +z
    const z0 = zLand + (j - 10) * run, z1 = z0 + run, yT = FL + j * rise;
    B.box("interior", 5.2, FL, z0, 6.07, yT - 0.04, z1);
    B.box("furnOak", 5.2, yT - 0.04, z0, 6.07, yT, z1 + 0.02);
  }
  B.box("interior", 6.07, FL, zLand, 6.13, ySlab + 0.3 + 1.0, zTop); // spine wall, also the upstairs guard
  B.art(8.74, 2.2, FL + 1.55, "-x", 0.7, 0.55, "art1"); // on the bathroom wall facing the stair
  // living: TV wall, sofas facing it, rug; dining toward the garden glass; kitchen + island
  B.rug(8.6, 4.7, 12.9, 7.4, FL);
  B.tvWall(8.9, 4.06, 11.2, 4.5, FL, "z0"); // clear of the study door at x 11.4
  B.sofa(8.75, 6.75, 11.55, 7.65, FL, "z1");
  B.sofa(11.9, 4.9, 12.8, 6.9, FL, "x1");
  B.table(9.45, 5.45, 10.65, 6.05, FL, 0.42);
  B.dining(9.2, 9.4, 11.2, 10.4, FL, ySlab); // chairs clear of the garden slider
  B.plant(14.5, 11.5, FL, 1.2);
  B.kitchen(5.2, 5.7, 5.85, 11.9, FL, "x0", { fridge: true, uppers: false, sink: 0.7, stove: 0.3 });
  B.counter(6.7, 7.0, 7.3, 10.0, FL); // slim island: 85 cm to the run, 64 cm to the opening
  // study / bedroom 4: headboard on the bathroom partition, under no window
  B.bed(11.06, 0.9, 13.1, 2.5, FL, "x0");
  B.nightstand(11.3, 0.58, FL);
  B.nightstand(11.3, 2.82, FL);
  B.wardrobe(14.2, 2.9, 14.8, 3.88, FL, "x1");
  B.tvMount(14.8, 0.85, FL, "-x", 1.0); // facing the bed, between the front corner and the window
  // full bath and half bath
  B.bathFloor(8.87, 0.15, 10.93, 2.35, FL);
  B.vanity(9.0, 0.15, 10.8, 0.7, FL, "z0");
  B.toilet(10.55, 1.9, FL, "x1");
  B.shower(9.45, 1.55, 10.2, 2.35, FL, "z0");
  B.bathFloor(8.87, 2.46, 10.93, 3.95, FL);
  B.vanity(9.0, 3.4, 10.0, 3.95, FL, "z1");
  B.toilet(10.6, 3.0, FL, "x1");
  for (const [x, z] of [[7.4, 2.0], [9.9, 1.2], [9.9, 3.2], [13.0, 2.0], [11.2, 6.0], [6.6, 8.6], [12.6, 10.2]]) B.ceilingLight(x, z, ySlab);
  B.box("trim", 6.6, 2.7, -1.2, 9.2, 2.85, 0); // entry canopy
  // carport: separate flat-roofed structure on slim posts
  B.box("concrete", 0, 0, 0, x0, 0.1, 6);
  for (const z of [0.1, 5.75]) B.box("frameDark", 0.1, 0.1, z, 0.25, 2.75, z + 0.15);
  B.box("trim", 0, 2.75, -0.3, x0, 2.97, 6.0);
  B.box("roofFlat", 0.1, 2.97, -0.2, x0 - 0.05, 2.99, 5.9);
  B.car(2.6, 0.8);

  // --- upper floor (layer "upper": hidden for the ground-floor plan)
  B.layer = "upper";
  // ground-floor ceiling slab, with the stairwell left open over both flights
  const sx0 = 5.2, sx1 = 7.0, sz0 = 0.25, sz1 = 3.65;
  B.box("trim", x0 - 0.15, ySlab, -0.15, sx0, yUp, d + 0.6);
  B.box("trim", sx1, ySlab, -0.15, w + 0.15, yUp, d + 0.6);
  B.box("trim", sx0, ySlab, -0.15, sx1, yUp, sz0);
  B.box("trim", sx0, ySlab, sz1, sx1, yUp, d + 0.6);
  B.box("roofFlat", x0 + 0.1, yUp, dUp, w - 0.1, yUp + 0.02, d + 0.5); // roof terrace
  B.box("floor", sx1, yUp, 0.1, w - 0.1, yUp + 0.02, dUp - 0.1);
  B.box("floor", x0 + 0.1, yUp, sz1, sx1, yUp + 0.02, dUp - 0.1);
  // glass balustrade round the stairwell: along the gallery (x 7.0) and over flight 1's top
  B.box("glassRail", sx1 - 0.01, yUp + 0.02, sz0, sx1 + 0.01, yUp + 0.95, sz1);
  B.box("metal", sx1 - 0.03, yUp + 0.95, sz0, sx1 + 0.03, yUp + 1.0, sz1);
  B.box("glassRail", 6.13, yUp + 0.02, sz1 - 0.01, sx1, yUp + 0.95, sz1 + 0.01);
  B.box("metal", 6.13, yUp + 0.95, sz1 - 0.03, sx1, yUp + 1.0, sz1 + 0.03);
  B.outline([[x0, 0], [w, 0], [w, dUp], [x0, dUp]], [
    { open: [{ s: 3.0, w: 3.0, kind: "glass", y: 0.4, h: 2.0 }, { s: 6.7, w: 2.8, kind: "glass", y: 0.4, h: 2.0 }] },
    { open: [{ s: 1.4, w: 1.2, kind: "window" }, { s: 6.4, w: 0.8, kind: "high", y: 1.5, h: 0.6 }] },
    { open: [{ s: 2.8, w: 4.0, kind: "slider" }, { s: 8.0, w: 0.7, kind: "high" }] },
    { open: [{ s: 1.4, w: 0.8, kind: "high", y: 1.5, h: 0.6 }, { s: 6.0, w: 1.2, kind: "window" }] },
  ], { y0: yUp + 0.02, h: H2 - 0.02, mat: "plasterWhite" });
  partitions(B, yUp + 0.02, H2 - 0.02, [
    [[7.6, 0.1], [7.6, 4.0]], // hall | bedroom 2
    [[11.3, 0.1], [11.3, 4.0]], // bedroom 2 | bedroom 3
    [[7.6, 4.0], [14.9, 4.0], [opening(1.0), opening(4.6)]],
    [[5.1, 5.2], [14.9, 5.2], [opening(0.9, 0.7), opening(3.4)]],
    [[7.6, 5.2], [7.6, 8.9]], // shared bath | main bedroom
    [[12.6, 5.2], [12.6, 8.9], [opening(0.6, 0.7)]], // main bedroom | its bath
  ]);
  const yF = yUp + 0.02; // upper floor surface
  // bedrooms 2 and 3 back to back on their shared partition (x 11.3), facing the glass
  B.rug(8.8, 0.9, 10.9, 3.1, yF, "rugBlue");
  B.bed(9.2, 1.2, 11.24, 2.8, yF, "x1");
  B.nightstand(11.0, 0.88, yF);
  B.nightstand(11.0, 3.12, yF);
  B.wardrobe(7.66, 3.34, 8.48, 3.94, yF, "z1"); // on the corridor wall left of the door, clear of the way in and the door leaf
  B.tvMount(7.66, 1.95, yF, "+x", 1.1); // facing the bed
  B.rug(11.7, 0.9, 13.8, 3.1, yF, "rugBlue");
  B.bed(11.36, 1.2, 13.4, 2.8, yF, "x0");
  B.nightstand(11.6, 0.88, yF);
  B.nightstand(11.6, 3.12, yF);
  B.wardrobe(14.2, 2.72, 14.8, 3.88, yF, "x1");
  B.tvMount(14.8, 0.75, yF, "-x", 1.0); // facing the bed, between the front corner and the window
  // main bedroom: headboard on the bathroom partition, facing the terrace glass
  B.rug(8.3, 6.1, 10.5, 8.5, yF);
  B.bed(7.66, 6.5, 9.7, 8.1, yF, "x0");
  B.nightstand(7.9, 6.18, yF);
  B.nightstand(7.9, 8.42, yF);
  B.wardrobe(10.25, 5.26, 11.9, 5.86, yF, "z0"); // past the foot of the bed, leaving the way in open
  B.tvMount(12.54, 7.3, yF, "-x", 1.2); // facing the bed, below the bathroom door
  B.art(7.66, 7.3, yF + 1.55, "+x", 1.1, 0.75, "art2"); // above the bed
  B.bathFloor(5.25, 5.27, 7.53, 8.85, yF);
  B.vanity(5.2, 8.35, 7.4, 8.85, yF, "z1");
  B.toilet(5.55, 6.3, yF, "x0");
  B.shower(6.8, 5.3, 7.53, 6.6, yF, "x0");
  B.bathFloor(12.67, 5.27, 14.85, 8.85, yF);
  B.vanity(13.0, 8.35, 14.85, 8.85, yF, "z1");
  B.toilet(14.5, 6.0, yF, "x1");
  B.shower(12.68, 7.0, 13.9, 8.2, yF, "z0");
  B.plant(5.55, 4.65, yF, 0.9);
  for (const [x, z] of [[7.3, 2.0], [9.6, 2.0], [13.3, 2.0], [10.0, 4.6], [6.3, 7.2], [10.1, 7.0], [13.7, 6.6]]) B.ceilingLight(x, z, yTop);
  // street facade: timber louvres before bedroom 2, cladding over the stair hall
  B.box("wood", x0, yUp, -0.06, 7.6, yTop, 0);
  B.box("wood", 7.8, yUp + 0.25, -0.42, 11.2, yUp + 0.33, -0.08);
  B.box("wood", 7.8, yTop - 0.2, -0.42, 11.2, yTop - 0.12, -0.08);
  for (let x = 7.87; x < 11.15; x += 0.19) B.box("wood", x, yUp + 0.33, -0.36, x + 0.06, yTop - 0.2, -0.22);
  // terrace glass railing
  const ry = yUp + 0.02;
  B.box("glassRail", x0 + 0.1, ry, d + 0.42, w - 0.1, ry + 1.0, d + 0.46);
  B.box("glassRail", x0 - 0.1, ry, dUp, x0 - 0.06, ry + 1.0, d + 0.44);
  B.box("glassRail", w + 0.06, ry, dUp, w + 0.1, ry + 1.0, d + 0.44);
  B.box("metal", x0 - 0.12, ry + 1.0, d + 0.4, w + 0.12, ry + 1.05, d + 0.48);
  B.layer = "main";
  // roof slab with deep overhangs
  B.box("trim", x0 - 0.6, yTop, -1.0, w + 0.6, yTop + 0.28, dUp + 0.6, "roof");
  B.box("roofFlat", x0 - 0.45, yTop + 0.28, -0.85, w + 0.45, yTop + 0.3, dUp + 0.45, "roof");

  const rooms = [
    { name_key: "room_entry", at: [7.2, 2.0] },
    { name_key: "room_bath", at: [9.9, 1.3] },
    { name_key: "room_halfBath", at: [9.9, 3.2] },
    { name_key: "room_bedStudy", at: [13.0, 3.1] },
    { name_key: "room_livingDining", at: [11.0, 9.0] },
    { name_key: "room_kitchen", at: [6.6, 8.4] },
    { name_key: "room_carport", at: [2.5, 3.4] },
    { name_key: "room_bed", at: [9.4, 3.0], floor: 1 },
    { name_key: "room_bed", at: [13.2, 3.0], floor: 1 },
    { name_key: "room_bath", at: [6.3, 7.0], floor: 1 },
    { name_key: "room_master", at: [10.1, 6.0], floor: 1 },
    { name_key: "room_masterBath", at: [13.8, 7.0], floor: 1 },
    { name_key: "room_roofTerrace", at: [10.0, 10.7], floor: 1 },
  ];
  if (rearSpace >= 3.2) {
    B.box("wood", 0, 0, d, w, FL - 0.05, d + 2.2);
    B.box("linen", 1.0, FL - 0.05, d + 0.6, 1.7, FL + 0.25, d + 2.0);
    B.box("linen", 2.1, FL - 0.05, d + 0.6, 2.8, FL + 0.25, d + 2.0);
    rooms.push({ name_key: "room_terrace", at: [4.0, d + 1.1] });
  }
  if (rearSpace >= POOL_DEPTH) {
    const px0 = 7.6, px1 = 14.6, pz0 = d + 2.2, pz1 = d + 5.8, e = 0.35;
    B.box("poolEdge", px0, 0, pz0, px1, 0.3, pz0 + e);
    B.box("poolEdge", px0, 0, pz1 - e, px1, 0.3, pz1);
    B.box("poolEdge", px0, 0, pz0 + e, px0 + e, 0.3, pz1 - e);
    B.box("poolEdge", px1 - e, 0, pz0 + e, px1, 0.3, pz1 - e);
    B.box("water", px0 + e, 0.05, pz0 + e, px1 - e, 0.22, pz1 - e);
    rooms.push({ name_key: "room_pool", at: [(px0 + px1) / 2, (pz0 + pz1) / 2] });
  }
  return { rooms, floorY: [FL + 0.15, yUp + 0.17], door: [8.0, 0], pads: [], drive: { x0: 0.3, x1: 4.7, z1: 0 } };
}

/** Depth behind the footprint (m) that Pacífico needs for its deck + pool. */
export const POOL_DEPTH = 6.8;

const STYLES = {
  brisa: { frame: "frameWhite", door: "teal", sill: true, shutters: true, shutterMat: "teal", mullion: true, transom: false, headTrim: true },
  ceiba: { frame: "woodDark", door: "wood", sill: true, shutters: false, mullion: true, transom: true, headTrim: true },
  pacifico: { frame: "frameDark", door: "wood", sill: false, shutters: false, mullion: false, inset: 0.05, frameDepth: 0.06 },
};

const BUILDERS = { brisa, ceiba, pacifico };
// Furniture pieces record their boxes (Builder.solids.pieces) for door swings and the audit.
for (const [name, fn] of Object.entries({ ...furniture, counter: Builder.prototype.counter })) {
  Builder.prototype[name] = name === "fbox" || name === "light" ? fn : function piece(...args) {
    if (this._piece) return fn.apply(this, args); // part of a bigger piece
    this._piece = { name, boxes: [], layer: this.layer };
    try { return fn.apply(this, args); } finally { this.solids.pieces.push(this._piece); this._piece = null; }
  };
}

/**
 * Build a design as a THREE.Group in house-local metres (see the header).
 * opts.cutaway: start in plan view (roof hidden; upper floor hidden unless opts.floor = 1). opts.kit: shared material kit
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
  group.userData.rooms = info.rooms.map((r) => ({ floor: 0, ...r }));
  group.userData.floorY = info.floorY; // label height (house-local y) per floor
  group.userData.floors = info.floorY.length;
  group.userData.site = { door: info.door, pads: info.pads, drive: info.drive };
  if (ownKit) group.userData.ownKit = kit;
  if (opts.cutaway) {
    // plan view: roof hidden; the upper floor stays only when showing the upper plan
    for (const m of group.userData.roofParts) m.visible = false;
    if (!opts.floor) for (const m of group.userData.upperParts) m.visible = false;
  }
  return group;
}

/**
 * Run a design's builder without baking: the Builder holds its raw parts (B.take) and
 * door openings (B.doors). Used for the neighbourhood's empty shells (town.js); kit is
 * only needed for indoor plants, so a bare one is enough.
 */
export function buildBuilderParts(THREE, designId, opts = {}) {
  const build = BUILDERS[designId];
  if (!build) throw new Error(`unknown design ${designId}`);
  const B = new Builder(THREE, opts.kit || { foliage: null }, STYLES[designId]);
  B.info = build(B, opts.rearSpace ?? 0);
  return B;
}

/** Free a house built by buildHouse: its geometries (and its kit, if it owns one). */
export function disposeHouse(group) {
  group.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
  if (group.userData.ownKit) group.userData.ownKit.dispose();
  if (group.parent) group.parent.remove(group);
}
