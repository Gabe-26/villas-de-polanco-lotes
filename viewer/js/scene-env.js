// Surroundings of the chosen lot: ground, sky, hills, lots, streets, neighbours,
// vegetation, and the garden of the chosen lot. Site metres (E, N) map to three.js as
// x = E, z = −N, y = up (see scene.js).
import { pointInPolygon, distToPolygon, distToSegment, toLocal, toWorld, frontageFrame, centroid } from "./geo.js";
import { fitDesign } from "./houses.js";
import { Builder, polyGeo, mergeGeometries } from "./houses-build.js";
import { palmParts, treeParts, shrubParts } from "./foliage.js";

export const ENV_MATS = {
  field: { color: 0xf2f0e2, map: "field", roughness: 1 },
  lawn: { color: 0xffffff, map: "lawn", roughness: 0.95 },
  lawnLot: { color: 0xeef2dc, map: "lawn", roughness: 1 },
  park: { color: 0xcfdcae, map: "lawn", roughness: 1 },
  wild: { color: 0x9fa673, map: "field", roughness: 1 },
  hedge: { color: 0x86ad62, map: "lawn", roughness: 1 },
  asphalt: { color: 0xffffff, map: "asphalt", roughness: 0.92 },
  sidewalk: { color: 0xffffff, map: "sidewalk", roughness: 0.9 },
  kerb: { color: 0xf0ece4, map: "concrete", roughness: 0.85 },
  lotLine: { color: 0xf6f1e6, roughness: 0.9 },
  creek: { color: 0x4c8f9c, roughness: 0.15, metalness: 0.1, envMapIntensity: 1.2 },
  massWall: { color: 0xf3f0ea, map: "plaster", roughness: 0.95 },
  massRoof: { color: 0xe2dccf, roughness: 0.95 },
  foliage: { color: 0xffffff, roughness: 0.85, vertexColors: true, side: 2 },
  hills: { color: 0xffffff, roughness: 1, vertexColors: true, side: 2 },
  sky: { color: 0xffffff, vertexColors: true, basic: true, side: 1, fog: false, depthWrite: false },
};

// --- small utilities ---------------------------------------------------------------

/** Deterministic hash → [0, 1). */
export function hash01(str, k = 0) {
  let h = 2166136261 ^ k;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/** Site (E, N) + height → three.js [x, y, z]. */
const W = (p, y) => [p[0], y, -p[1]];

/**
 * Matrix taking frame-local (x along the street, y up, z into the lot) to three.js world,
 * with the frame-local origin shifted by (ox, oz). Mirrored (det < 0): see houses-build.js.
 */
export function frameMatrix(THREE, frame, ox = 0, oz = 0, y = 0) {
  const o = toWorld(frame, [ox, oz]);
  const [ax, ay] = frame.along, [ix, iy] = frame.inward;
  return new THREE.Matrix4().set(
    ax, 0, ix, o[0],
    0, 1, 0, y,
    -ay, 0, -iy, -o[1],
    0, 0, 0, 1,
  );
}

function shapeGeo(THREE, poly, y, depth, holes = []) {
  const shape = new THREE.Shape(poly.map((p) => new THREE.Vector2(p[0], p[1])));
  for (const h of holes) shape.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p[0], p[1]))));
  const g = depth > 0
    ? new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false })
    : new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2); // (E, N, d) → (E, d, −N)
  g.translate(0, y, 0);
  return g;
}

function meshFrom(THREE, kit, geoms, mat, { cast = false, receive = true } = {}) {
  if (!geoms.length) return null;
  const g = mergeGeometries(THREE, geoms);
  const m = new THREE.Mesh(g, kit.get(mat));
  m.castShadow = cast; m.receiveShadow = receive;
  m.name = mat;
  return m;
}

function bboxDist(p, poly) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of poly) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const dx = Math.max(x0 - p[0], 0, p[0] - x1), dy = Math.max(y0 - p[1], 0, p[1] - y1);
  return Math.hypot(dx, dy);
}

/** Is the frame-local rectangle inside the polygon (sampled every ~0.5 m on its edges)? */
export function rectInside(local, x0, y0, x1, y1) {
  const pts = [];
  const nx = Math.max(1, Math.ceil((x1 - x0) / 0.5)), ny = Math.max(1, Math.ceil((y1 - y0) / 0.5));
  for (let i = 0; i <= nx; i++) { const x = x0 + ((x1 - x0) * i) / nx; pts.push([x, y0], [x, y1]); }
  for (let j = 0; j <= ny; j++) { const y = y0 + ((y1 - y0) * j) / ny; pts.push([x0, y], [x1, y]); }
  pts.push([(x0 + x1) / 2, (y0 + y1) / 2]);
  return pts.every((p) => pointInPolygon(p, local));
}

// --- vegetation & furniture geometry (vertex coloured, instanced) -----------------------

function colorize(THREE, g, fn) {
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i += 3) {
    fn(c, i, pos.getY(i));
    c.convertSRGBToLinear(); // callbacks speak sRGB; vertex colours are linear
    for (let k = 0; k < 3; k++) { col[(i + k) * 3] = c.r; col[(i + k) * 3 + 1] = c.g; col[(i + k) * 3 + 2] = c.b; }
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return g;
}

function blob(THREE, r, detail, seed, sx = 1, sy = 1, sz = 1) {
  let g = new THREE.IcosahedronGeometry(r, detail);
  g = g.index ? g.toNonIndexed() : g;
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = 1 + (hash01(`${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`, seed) - 0.5) * 0.35;
    pos.setXYZ(i, x * k * sx, y * k * sy, z * k * sz);
  }
  g.deleteAttribute("uv");
  g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  g.computeVertexNormals();
  return g;
}

function treeGeo(THREE, bloom = false) {
  const trunk = new THREE.CylinderGeometry(0.11, 0.2, 2.6, 6, 1).toNonIndexed();
  trunk.translate(0, 1.3, 0);
  colorize(THREE, trunk, (c) => c.setRGB(0.36, 0.27, 0.19));
  const parts = [trunk];
  const blobs = [[0, 3.4, 0, 1.75, 1], [1.0, 3.0, 0.5, 1.2, 2], [-0.8, 3.7, -0.5, 1.25, 3], [0.2, 4.2, 0.6, 1.0, 4]];
  for (const [x, y, z, r, s] of blobs) {
    const b = blob(THREE, r, 1, s, 1, 0.78, 1);
    b.translate(x, y, z);
    colorize(THREE, b, (c, i, yy) => {
      const v = hash01(`t${i}`, s);
      if (bloom) c.setRGB(0.86 + v * 0.08, 0.55 + v * 0.12 + (yy - 3) * 0.03, 0.7 + v * 0.08);
      else c.setRGB(0.3 + v * 0.08, 0.44 + v * 0.1 + (yy - 3) * 0.03, 0.2 + v * 0.05);
    });
    parts.push(b);
  }
  return mergeGeometries(THREE, parts);
}

function palmGeo(THREE) {
  const H = 7.2;
  const trunk = new THREE.CylinderGeometry(0.13, 0.19, H, 7, 8).toNonIndexed();
  trunk.translate(0, H / 2, 0);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i++) { const y = pos.getY(i); pos.setX(i, pos.getX(i) + 0.028 * y * y); }
  trunk.computeVertexNormals();
  colorize(THREE, trunk, (c, i, y) => { const ring = Math.floor(y * 3) % 2; c.setRGB(0.45 + ring * 0.06, 0.38 + ring * 0.05, 0.29); });
  const top = [0.028 * H * H, H, 0];
  const parts = [trunk];
  const n = 11;
  for (let f = 0; f < n; f++) {
    const a = (f / n) * Math.PI * 2 + hash01("p", f) * 0.4;
    const dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;
    const len = 3.0 + hash01("l", f) * 0.8, lift = 0.6 + hash01("u", f) * 0.6;
    const seg = 6, pts = [];
    for (let s = 0; s <= seg; s++) {
      const t = s / seg;
      const w = 0.5 * Math.sin(Math.PI * Math.min(1, t * 1.15));
      const cx = top[0] + dx * len * t, cy = top[1] + lift * t - 2.3 * t * t, cz = top[2] + dz * len * t;
      pts.push([[cx - px * w, cy - 0.18 * w, cz - pz * w], [cx, cy, cz], [cx + px * w, cy - 0.18 * w, cz + pz * w]]);
    }
    const tris = [];
    for (let s = 0; s < seg; s++) {
      const [l0, m0, r0] = pts[s], [l1, m1, r1] = pts[s + 1];
      tris.push(l0, m0, l1, m0, m1, l1, m0, r0, m1, r0, r1, m1);
    }
    const arr = new Float32Array(tris.length * 3);
    tris.forEach((p, i) => arr.set(p, i * 3));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(tris.length * 2), 2));
    g.computeVertexNormals();
    colorize(THREE, g, (c, i) => { const v = hash01(`f${i}`, f); c.setRGB(0.24 + v * 0.1, 0.45 + v * 0.12, 0.18); });
    parts.push(g);
  }
  const nuts = blob(THREE, 0.32, 0, 9);
  nuts.translate(top[0], H - 0.35, 0);
  colorize(THREE, nuts, (c) => c.setRGB(0.42, 0.4, 0.18));
  parts.push(nuts);
  return mergeGeometries(THREE, parts);
}

function shrubGeo(THREE) {
  const a = blob(THREE, 0.6, 1, 21, 1, 0.75, 1);
  a.translate(0, 0.42, 0);
  colorize(THREE, a, (c, i) => { const v = hash01(`s${i}`, 3); c.setRGB(0.25 + v * 0.1, 0.43 + v * 0.12, 0.2); });
  return a;
}

function lampGeo(THREE) {
  const pole = new THREE.CylinderGeometry(0.05, 0.08, 6.2, 6).toNonIndexed();
  pole.translate(0, 3.1, 0);
  const arm = new THREE.BoxGeometry(0.08, 0.08, 1.5).toNonIndexed();
  arm.translate(0, 6.15, 0.7);
  const head = new THREE.BoxGeometry(0.3, 0.12, 0.6).toNonIndexed();
  head.translate(0, 6.08, 1.4);
  for (const g of [pole, arm]) colorize(THREE, g, (c) => c.setRGB(0.42, 0.44, 0.45));
  colorize(THREE, head, (c) => c.setRGB(0.85, 0.84, 0.8));
  return mergeGeometries(THREE, [pole, arm, head]);
}

function instanced(THREE, geo, mat, items, { cast = true } = {}) {
  if (!items.length) { geo.dispose(); return null; }
  const im = new THREE.InstancedMesh(geo, mat, items.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
  items.forEach((it, i) => {
    q.setFromAxisAngle(up, it.ry || 0);
    s.set(it.s, it.sy || it.s, it.s);
    p.set(it.x, it.y || 0, it.z);
    m.compose(p, q, s);
    im.setMatrixAt(i, m);
    c.setRGB(...(it.c || [1, 1, 1]));
    im.setColorAt(i, c);
  });
  im.castShadow = cast;
  im.receiveShadow = true;
  im.computeBoundingSphere();
  return im;
}

/**
 * Instanced plants of one kind ("tree", "bloom", "palm", "shrub"). With kit.foliage (hq
 * tier) they are leaf-card plants with painted leaves and bark; otherwise the simple
 * vertex-coloured shapes.
 */
function plants(THREE, kit, kind, items) {
  const F = kit.foliage;
  if (!F) {
    const geo = kind === "palm" ? palmGeo(THREE) : kind === "shrub" ? shrubGeo(THREE) : treeGeo(THREE, kind === "bloom");
    return [instanced(THREE, geo, kit.get("foliage"), items)].filter(Boolean);
  }
  if (!items.length) return [];
  const M = F.mats, out = [];
  if (kind === "palm") {
    const p = palmParts(THREE);
    out.push(instanced(THREE, p.trunk, M.palmBark, items), instanced(THREE, p.crown, M.frond, items),
      instanced(THREE, mergeGeometries(THREE, p.nuts), M.nuts, items, { cast: false }));
  } else if (kind === "shrub") {
    out.push(instanced(THREE, shrubParts(THREE).crown, M.leaves2, items));
  } else {
    const t = treeParts(THREE, kind === "bloom" ? 5 : 1);
    out.push(instanced(THREE, t.trunk, M.bark, items), instanced(THREE, t.crown, kind === "bloom" ? M.bloom : M.leaves, items));
  }
  return out.filter(Boolean);
}

// --- sky ------------------------------------------------------------------------------

/** Sky colours for a sun elevation (degrees). */
export function skyPalette(THREE, el) {
  const k = Math.max(0, Math.min(1, (el - 2) / 45));
  const mix = (a, b) => new THREE.Color(a).lerp(new THREE.Color(b), k);
  return {
    horizon: mix(0xf2d3a8, 0xe9e6da),
    zenith: mix(0x5f8cc4, 0x3f7fc6),
    glow: mix(0xffbf7f, 0xfff0d2),
    sun: mix(0xffa860, 0xffecd2),
    sunI: 2.7 + 1.3 * k,
    hemiSky: mix(0xd9c6ae, 0xcfdfea),
    hemiGround: new THREE.Color(0xb39a6e),
  };
}

export function makeSky(THREE, kit) {
  const g = new THREE.SphereGeometry(1500, 40, 20);
  g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3));
  const mesh = new THREE.Mesh(g, kit.get("sky"));
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  mesh.name = "sky";
  return mesh;
}

/** Paint the sky dome's vertex colours for sun direction `dir` (unit, three.js axes). */
export function paintSky(sky, pal, dir) {
  const pos = sky.geometry.attributes.position, col = sky.geometry.attributes.color;
  const c = sky.userData.tmp || (sky.userData.tmp = pal.horizon.clone());
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) / 1500, y = pos.getY(i) / 1500, z = pos.getZ(i) / 1500;
    const h = Math.max(0, y);
    c.copy(pal.horizon).lerp(pal.zenith, Math.min(1, Math.pow(h, 0.4) * 1.15));
    const d = Math.max(0, x * dir.x + y * dir.y + z * dir.z);
    c.lerp(pal.glow, Math.pow(d, 12) * 0.85 + Math.pow(d, 3) * 0.12 * (1 - h));
    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
}

// --- environment ------------------------------------------------------------------------

/**
 * Static surroundings for `lot`. Returns {group, centre (site), streetWidth, dispose()}.
 */
export function buildEnvironment(THREE, kit, site, lot) {
  const group = new THREE.Group();
  group.name = "environment";
  const C = centroid(lot.polygon);
  const R = 170; // detail radius (m); beyond it fog and the plain ground take over
  const near = (poly, r = R) => bboxDist(C, poly) < r;

  // ground
  const ground = new THREE.CircleGeometry(950, 48);
  ground.rotateX(-Math.PI / 2);
  ground.translate(C[0], 0, -C[1]);
  const gu = ground.attributes.uv, gp = ground.attributes.position;
  for (let i = 0; i < gu.count; i++) gu.setXY(i, gp.getX(i), -gp.getZ(i));
  const gm = new THREE.Mesh(ground, kit.get("field"));
  gm.receiveShadow = false; gm.name = "ground"; // lots, streets and gardens take the shadows
  group.add(gm);

  // distant low hills (fade into the fog)
  group.add(hills(THREE, kit, C));

  // green areas, social, protection zones, creeks, highway
  const flats = { park: [], wild: [], creek: [], asphalt: [] };
  for (const g of site.green) if (near(g.polygon, R + 80)) flats.park.push(shapeGeo(THREE, g.polygon, 0.03, 0));
  for (const s of site.social || []) if (near(s.polygon, R + 80)) flats.park.push(shapeGeo(THREE, s.polygon, 0.03, 0));
  for (const z of site.zones) if (near(z.polygon, R + 80)) flats.wild.push(shapeGeo(THREE, z.polygon, 0.02, 0));
  for (const c of site.creeks) {
    for (let i = 0; i + 1 < c.length; i++) {
      const a = c[i], b = c[i + 1];
      if (distToSegment(C, a, b) > R + 60) continue;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / L * 1.4, ny = (b[0] - a[0]) / L * 1.4;
      flats.creek.push(polyGeo(THREE, [W([a[0] + nx, a[1] + ny], 0.05), W([b[0] + nx, b[1] + ny], 0.05), W([b[0] - nx, b[1] - ny], 0.05), W([a[0] - nx, a[1] - ny], 0.05)], [0, 1, 0], (p) => [p[0], p[2]]));
    }
  }
  if (site.highway && near(site.highway.polygon, R + 120)) flats.asphalt.push(shapeGeo(THREE, site.highway.polygon, 0.025, 0));
  for (const [mat, geoms] of Object.entries(flats)) { const m = meshFrom(THREE, kit, geoms, mat); if (m) group.add(m); }

  // lots: slabs + outlines
  const lotGeoms = [], lineGeoms = [];
  for (const l of site.lots) {
    if (l.id === lot.id || !near(l.polygon)) continue;
    lotGeoms.push(shapeGeo(THREE, l.polygon, 0, 0.12));
    outline(THREE, l.polygon, 0.125, lineGeoms);
  }
  const lotMesh = meshFrom(THREE, kit, lotGeoms, "lawnLot");
  if (lotMesh) group.add(lotMesh);
  const lineMesh = meshFrom(THREE, kit, lineGeoms, "lotLine");
  if (lineMesh) group.add(lineMesh);
  const mine = new THREE.Mesh(shapeGeo(THREE, lot.polygon, 0, 0.15), kit.get("lawn"));
  mine.receiveShadow = true; mine.name = "lot";
  group.add(mine);
  const kerb = [];
  outline(THREE, lot.polygon, 0.156, kerb, 0.22);
  const kerbMesh = meshFrom(THREE, kit, kerb, "kerb");
  if (kerbMesh) group.add(kerbMesh);

  // streets
  const st = streets(THREE, kit, site, C, R + 60);
  group.add(st.group);

  // neighbours: white massing houses + a tree in most back gardens
  const trees = [], palms = [], shrubs = [];
  const nb = neighbours(THREE, kit, site, lot, C, trees);
  if (nb) group.add(nb);

  // vegetation in protection zones and parks
  const r = rng(Math.floor(hash01(lot.id) * 1e9));
  const scatter = (poly, spacing, into, scale) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of poly) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    x0 = Math.max(x0, C[0] - R); x1 = Math.min(x1, C[0] + R); y0 = Math.max(y0, C[1] - R); y1 = Math.min(y1, C[1] + R);
    for (let x = x0; x < x1; x += spacing) {
      for (let y = y0; y < y1; y += spacing) {
        const p = [x + (r() - 0.5) * spacing * 0.9, y + (r() - 0.5) * spacing * 0.9];
        if (Math.hypot(p[0] - C[0], p[1] - C[1]) > R || !pointInPolygon(p, poly)) continue;
        if (into.length > 700) return;
        into.push(tree(p, scale * (0.75 + r() * 0.6), r));
      }
    }
  };
  for (const z of site.zones) if (near(z.polygon)) scatter(z.polygon, 6.5, trees, 1.15);
  for (const g of site.green) if (near(g.polygon)) scatter(g.polygon, 16, trees, 1.0);
  for (const p of st.palms) palms.push(p);

  // street lamps along the lot's own street
  const fr = st.roads.find((x) => x.s.name === lot.frontage.street);
  if (fr) {
    const tc = (C[0] - fr.c0[0]) * fr.u[0] + (C[1] - fr.c0[1]) * fr.u[1];
    let k = 0;
    for (let t = tc - 84; t <= tc + 84; t += 28, k++) {
      if (t < 2 || t > fr.L - 2) continue;
      const side = k % 2 ? 1 : -1;
      const p = st.at(fr, t + 9, side * (fr.roadHalf + 0.55));
      const dir = [-side * fr.n[0], side * fr.n[1]]; // toward the roadway, three.js axes
      st.lamps.push({ x: p[0], z: -p[1], y: 0.15, s: 1, ry: Math.atan2(dir[0], dir[1]) });
    }
  }

  const foliage = kit.get("foliage");
  const add = (o) => { if (o) group.add(o); };
  for (const [kind, items] of [["tree", trees], ["palm", palms], ["shrub", shrubs]]) for (const m of plants(THREE, kit, kind, items)) add(m);
  add(instanced(THREE, lampGeo(THREE), foliage, st.lamps));

  return {
    group,
    centre: C,
    streetWidth: fr ? fr.s.width : 11,
    dispose() { disposeTree(group); },
  };
}

function tree(p, s, r) {
  const v = r();
  return { x: p[0], z: -p[1], y: 0.05, s, ry: r() * Math.PI * 2, c: [0.85 + v * 0.3, 0.9 + v * 0.2, 0.85 + v * 0.15] };
}

function outline(THREE, poly, y, out, w = 0.14) {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.05) continue;
    const nx = (-(b[1] - a[1]) / L) * w / 2, ny = ((b[0] - a[0]) / L) * w / 2;
    out.push(polyGeo(THREE, [W([a[0] + nx, a[1] + ny], y), W([b[0] + nx, b[1] + ny], y), W([b[0] - nx, b[1] - ny], y), W([a[0] - nx, a[1] - ny], y)], [0, 1, 0], () => [0, 0]));
  }
}

function hills(THREE, kit, C) {
  // A low ring of hills well inside the fog: soft silhouettes on the horizon, never terrain.
  const segs = 120, rings = 8, r0 = 520, r1 = 940;
  const pos = [], col = [];
  const h = (a, t) => {
    const n = Math.sin(a * 3 + 1.3) * 0.5 + Math.sin(a * 7 + 0.4) * 0.3 + Math.sin(a * 13 + 2.1) * 0.2;
    return Math.max(0, (14 + 30 * (0.5 + 0.5 * n)) * Math.pow(Math.sin(Math.PI * t), 1.5) * (a > 3.5 && a < 5.9 ? 1.3 : 0.8));
  };
  const pt = (i, j) => {
    const a = (i / segs) * Math.PI * 2, t = j / rings, r = r0 + (r1 - r0) * t;
    return [C[0] + Math.cos(a) * r, h(a, t), -(C[1] + Math.sin(a) * r)];
  };
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < rings; j++) {
      const a = pt(i, j), b = pt(i + 1, j), c = pt(i + 1, j + 1), d = pt(i, j + 1);
      for (const p of [a, c, b, a, d, c]) {
        pos.push(...p);
        const v = 0.25 + Math.min(1, p[1] / 50) * 0.15;
        const cc = new THREE.Color().setRGB(0.56 - v * 0.2, 0.6 - v * 0.15, 0.5 - v * 0.12, THREE.SRGBColorSpace);
        col.push(cc.r, cc.g, cc.b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, kit.get("hills"));
  m.name = "hills";
  return m;
}

// --- streets -------------------------------------------------------------------------

function streets(THREE, kit, site, C, R) {
  const group = new THREE.Group();
  group.name = "streets";
  const roads = [];
  for (const s of site.streets) {
    if (s.width < 5) continue; // Calle Marginal is a path
    const [c0, c1] = [s.centerline[0], s.centerline[s.centerline.length - 1]];
    const L = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]);
    const u = [(c1[0] - c0[0]) / L, (c1[1] - c0[1]) / L], n = [-u[1], u[0]];
    const blvd = /boulevard/i.test(s.name);
    const walk = blvd ? 1.5 : s.width > 15 ? 2.0 : 1.5;
    const half = s.width / 2, roadHalf = half - walk, median = blvd ? 2.5 : 0;
    roads.push({ s, c0, c1, L, u, n, blvd, walk, half, roadHalf, median });
  }
  // Is p on some roadway (other than `self`)? Used to cut sidewalks/medians at junctions.
  const onRoad = (p, self, pad = 0.4) => {
    for (const r of roads) {
      if (r === self) continue;
      const dx = p[0] - r.c0[0], dy = p[1] - r.c0[1];
      const t = dx * r.u[0] + dy * r.u[1], o = Math.abs(dx * r.n[0] + dy * r.n[1]);
      if (t >= -pad && t <= r.L + pad && o <= r.roadHalf + pad && o >= r.median - pad) return true;
      for (const cd of r.s.culdesacs || []) if (Math.hypot(p[0] - cd.center[0], p[1] - cd.center[1]) < cd.r - 1.5 + pad) return true;
    }
    return false;
  };
  const at = (r, t, o) => [r.c0[0] + r.u[0] * t + r.n[0] * o, r.c0[1] + r.u[1] * t + r.n[1] * o];
  const quad = (pts, y, out) => out.push(polyGeo(THREE, pts.map((p) => W(p, y)), [0, 1, 0], (p) => [p[0], -p[2]]));
  const asphalt = [], walks = [], kerbs = [], medians = [];
  const palms = [], lamps = [];
  /** Raised strip along r between offsets o0..o1, cut where another roadway crosses. */
  const strip = (r, o0, o1, yTop, topOut, sideOut, t0 = 0, t1 = r.L) => {
    const step = 1;
    let run = null;
    const flush = (tEnd) => {
      if (!run) return;
      const [ta, tb] = [run, tEnd];
      if (tb - ta > 0.3) {
        quad([at(r, ta, o0), at(r, tb, o0), at(r, tb, o1), at(r, ta, o1)], yTop, topOut);
        for (const o of [o0, o1]) {
          const a = at(r, ta, o), b = at(r, tb, o);
          sideOut.push(polyGeo(THREE, [W(a, 0.02), W(b, 0.02), W(b, yTop), W(a, yTop)],
            [r.n[0] * Math.sign(o - (o0 + o1) / 2), 0, -r.n[1] * Math.sign(o - (o0 + o1) / 2)], (p) => [p[0] - p[2], p[1]]));
        }
        for (const [t, dir] of [[ta, -1], [tb, 1]]) {
          const a = at(r, t, o0), b = at(r, t, o1);
          sideOut.push(polyGeo(THREE, [W(a, 0.02), W(b, 0.02), W(b, yTop), W(a, yTop)], [r.u[0] * dir, 0, -r.u[1] * dir], (p) => [p[0] - p[2], p[1]]));
        }
      }
      run = null;
    };
    for (let t = t0; t <= t1 + 1e-6; t += step) {
      const tt = Math.min(t, t1);
      const blocked = onRoad(at(r, tt, (o0 + o1) / 2), r);
      if (!blocked && run === null) run = tt;
      if (blocked) flush(tt);
    }
    flush(t1);
  };

  for (const r of roads) {
    // clip to the detail radius
    const tc = (C[0] - r.c0[0]) * r.u[0] + (C[1] - r.c0[1]) * r.u[1];
    const oc = Math.abs((C[0] - r.c0[0]) * r.n[0] + (C[1] - r.c0[1]) * r.n[1]);
    if (oc > R) continue;
    const span = Math.sqrt(Math.max(0, R * R - oc * oc));
    const t0 = Math.max(0, tc - span), t1 = Math.min(r.L, tc + span);
    if (t1 <= t0) continue;
    quad([at(r, t0, -r.roadHalf), at(r, t1, -r.roadHalf), at(r, t1, r.roadHalf), at(r, t0, r.roadHalf)], 0.03, asphalt);
    for (const side of [-1, 1]) {
      strip(r, side * r.roadHalf, side * (r.roadHalf + 0.18), 0.17, kerbs, kerbs, t0, t1);
      strip(r, side * (r.roadHalf + 0.18), side * r.half, 0.15, walks, walks, t0, t1);
    }
    if (r.blvd) {
      strip(r, -r.median, -r.median + 0.2, 0.2, kerbs, kerbs, t0 + 6, t1 - 3);
      strip(r, r.median - 0.2, r.median, 0.2, kerbs, kerbs, t0 + 6, t1 - 3);
      strip(r, -r.median + 0.2, r.median - 0.2, 0.18, medians, medians, t0 + 6, t1 - 3);
      for (let t = 12; t < r.L - 6; t += 13) {
        if (t < t0 || t > t1) continue;
        const p = at(r, t, 0);
        if (onRoad(p, r, 1.5)) continue;
        palms.push({ x: p[0], z: -p[1], y: 0.18, s: 0.9 + hash01(`pm${t}`) * 0.25, ry: hash01(`pr${t}`) * 6.28 });
      }
    }
    for (const cd of r.s.culdesacs || []) {
      if (Math.hypot(cd.center[0] - C[0], cd.center[1] - C[1]) > R + 20) continue;
      const rr = cd.r - r.walk, seg = 36;
      const disc = new THREE.CircleGeometry(rr, seg);
      disc.rotateX(-Math.PI / 2);
      disc.translate(cd.center[0], 0.03, -cd.center[1]);
      const du = disc.attributes.uv, dp = disc.attributes.position;
      for (let i = 0; i < du.count; i++) du.setXY(i, dp.getX(i), -dp.getZ(i));
      asphalt.push(disc);
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2, am = (a0 + a1) / 2;
        const mid = [cd.center[0] + Math.cos(am) * (rr + 0.8), cd.center[1] + Math.sin(am) * (rr + 0.8)];
        // skip the mouth where the street enters
        const dx = mid[0] - r.c0[0], dy = mid[1] - r.c0[1];
        const t = dx * r.u[0] + dy * r.u[1], o = Math.abs(dx * r.n[0] + dy * r.n[1]);
        if (t >= 0 && t <= r.L + 0.5 && o <= r.roadHalf + 0.3) continue;
        const ring = (ra, rb, y, out) => {
          const p = (ang, rad) => [cd.center[0] + Math.cos(ang) * rad, cd.center[1] + Math.sin(ang) * rad];
          quad([p(a0, ra), p(a1, ra), p(a1, rb), p(a0, rb)], y, out);
          out.push(polyGeo(THREE, [W(p(a0, ra), 0.02), W(p(a1, ra), 0.02), W(p(a1, ra), y), W(p(a0, ra), y)], [-Math.cos(am), 0, Math.sin(am)], (q) => [q[0] - q[2], q[1]]));
        };
        ring(rr, rr + 0.18, 0.17, kerbs);
        ring(rr + 0.18, cd.r, 0.15, walks);
      }
    }
  }
  for (const [mat, geoms] of [["asphalt", asphalt], ["sidewalk", walks], ["kerb", kerbs], ["park", medians]]) {
    const m = meshFrom(THREE, kit, geoms, mat);
    if (m) group.add(m);
  }
  return { group, palms, lamps, roads, at };
}

// --- neighbours ------------------------------------------------------------------------

function neighbours(THREE, kit, site, lot, C, trees) {
  const parts = [];
  for (const l of site.lots) {
    if (l.id === lot.id || l.kind !== "residential") continue;
    if (distToPolygon(C, l.polygon) > 45) continue;
    const frame = frontageFrame(l);
    const r = rng(Math.floor(hash01(l.id, 7) * 1e9) + 1);
    let w = Math.min(14, Math.max(8, frame.width - 4 - r() * 4));
    let d = 8 + r() * 4;
    let fit = null;
    for (let k = 0; k < 4 && !(fit && fit.ok); k++) {
      fit = fitDesign(l, { footprint: { w, d } });
      if (!fit.ok) { w *= 0.85; d *= 0.85; }
    }
    if (!fit.ok || w < 6) continue;
    const storeys = r() < 0.3 ? 2 : 1;
    const H = storeys === 2 ? 5.9 : 3.0;
    const B = new Builder(THREE, kit, {});
    B.box("massWall", 0, 0, 0, w, H, d);
    // a recessed porch on some houses breaks the box
    if (r() < 0.6) B.box("massWall", w * 0.15, 0, -1.6, w * 0.45, 0.25, 0);
    const pitch = ((18 + r() * 8) * Math.PI) / 180, ov = 0.5;
    B.hipRoof(-ov, -ov, w + ov, d + ov, H + 0.1, pitch, { layer: "main", mat: "massRoof", cap: null, soffit: false });
    parts.push(...B.take(frameMatrix(THREE, frame, fit.offset[0], fit.offset[1], 0.12)));
    // a tree in the back garden when there is room
    const local = l.polygon.map((p) => toLocal(frame, p));
    const tx = fit.offset[0] + w * (r() < 0.5 ? 0.15 : 0.85), ty = fit.offset[1] + d + 3.2;
    if (rectInside(local, tx - 1.5, ty - 1.5, tx + 1.5, ty + 1.5)) {
      const p = toWorld(frame, [tx, ty]);
      trees.push(tree(p, 0.7 + r() * 0.35, r));
    }
  }
  if (!parts.length) return null;
  const by = new Map();
  for (const p of parts) { if (!by.has(p.mat)) by.set(p.mat, []); by.get(p.mat).push(p.geometry); }
  const g = new THREE.Group();
  g.name = "neighbours";
  for (const [mat, geoms] of by) {
    const m = meshFrom(THREE, kit, geoms, mat, { cast: true });
    g.add(m);
  }
  return g;
}

// --- garden of the chosen lot ------------------------------------------------------------

/**
 * Garden for the chosen lot around a placed house (or none): front wall with gaps for
 * the path and the drive, hedges on the other sides, path, drive or parking pad (with a
 * car), trees and shrubs. Built in frame-local coordinates under frameMatrix(frame).
 */
export function buildGarden(THREE, kit, lot, frame, placed) {
  const group = new THREE.Group();
  group.name = "garden";
  group.matrixAutoUpdate = false;
  group.matrix.copy(frameMatrix(THREE, frame, 0, 0, 0.15));
  const local = lot.polygon.map((p) => toLocal(frame, p));
  const B = new Builder(THREE, kit, {});
  const keepOut = []; // [x0, y0, x1, y1] in frame-local
  const gaps = [];
  let door = null;
  if (placed) {
    const { offset: [ox, oy], w, d, site: s, extraDepth = 0 } = placed;
    keepOut.push([ox - 1.0, oy - 1.4, ox + w + 1.0, oy + d + 1.0 + extraDepth]);
    door = [ox + s.door[0], oy + s.door[1]];
    gaps.push([door[0] - 0.75, door[0] + 0.75]);
    // path: stepping pavers from the gate to the door
    for (let y = 0.5; y < door[1] - 0.2; y += 0.85) B.box("stone", door[0] - 0.55, 0, y, door[0] + 0.55, 0.06, y + 0.5);
    keepOut.push([door[0] - 0.9, 0, door[0] + 0.9, door[1]]);
    if (s.drive) {
      const x0 = ox + s.drive.x0, x1 = ox + s.drive.x1, yEnd = oy + s.drive.z1;
      gaps.push([x0 - 0.2, x1 + 0.2]);
      for (const [a, b] of [[x0 + 0.35, x0 + 1.15], [x1 - 1.15, x1 - 0.35]]) B.box("concrete", a, 0, 0.05, b, 0.06, yEnd);
      keepOut.push([x0 - 0.5, 0, x1 + 0.5, yEnd]);
    }
    const pad = (s.pads || []).find((p) => rectInside(local, ox + p.x0 - 0.2, 0.3, ox + p.x1 + 0.2, oy + p.z1));
    if (pad) {
      const x0 = ox + pad.x0, x1 = ox + pad.x1, yEnd = oy + pad.z1;
      B.box("concrete", x0, 0, 0.05, x1, 0.07, yEnd);
      gaps.push([x0 - 0.2, x1 + 0.2]);
      keepOut.push([x0 - 0.6, 0, x1 + 0.6, yEnd]);
      if (pad.car) B.car((x0 + x1) / 2, yEnd - 4.7, 0.07);
    }
  }
  // boundary: front wall along street-side edges, hedges elsewhere
  const hedgeShrubs = [];
  const n = local.length;
  let ccw = 0;
  for (let i = 0; i < n; i++) { const a = local[i], b = local[(i + 1) % n]; ccw += a[0] * b[1] - b[0] * a[1]; }
  for (let i = 0; i < n; i++) {
    const a = local[i], b = local[(i + 1) % n];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.6) continue;
    const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
    // inward normal: left of the edge for counter-clockwise polygons
    const s = ccw > 0 ? 1 : -1, ix = -uy * s, iy = ux * s;
    const front = a[1] < 1.2 && b[1] < 1.2;
    const inset = front ? 0.2 : 0.45;
    const A = [a[0] + ix * inset, a[1] + iy * inset], Bp = [b[0] + ix * inset, b[1] + iy * inset];
    if (front) {
      // cut gaps (expressed in frame x) out of the wall
      let runs = [[0, L]];
      for (const [g0, g1] of gaps) {
        const t0 = ux ? (g0 - A[0]) / ux : -1, t1 = ux ? (g1 - A[0]) / ux : -1;
        const lo = Math.min(t0, t1), hi = Math.max(t0, t1);
        runs = runs.flatMap(([r0, r1]) => (hi <= r0 || lo >= r1 ? [[r0, r1]] : [[r0, lo], [hi, r1]].filter(([p, q]) => q - p > 0.3)));
      }
      for (const [r0, r1] of runs) {
        const p0 = [A[0] + ux * r0, A[1] + uy * r0], p1 = [A[0] + ux * r1, A[1] + uy * r1];
        B.wall({ a: p0, b: p1, y0: 0, h: 0.8, t: 0.2, mat: "trim" });
        B.wall({ a: [p0[0] - ux * 0.04, p0[1] - uy * 0.04], b: [p1[0] + ux * 0.04, p1[1] + uy * 0.04], y0: 0.8, h: 0.07, t: 0.28, mat: "stone" });
        for (const p of [p0, p1]) B.box("trim", p[0] - 0.18, 0, p[1] - 0.18, p[0] + 0.18, 1.05, p[1] + 0.18);
      }
    } else {
      B.wall({ a: A, b: Bp, y0: 0, h: kit.foliage ? 0.8 : 0.95, t: kit.foliage ? 0.4 : 0.55, mat: "hedge" });
      // hq: leafy shrub cards along the hedge so it reads as foliage, not a green box
      if (kit.foliage) {
        const hr = rng(Math.floor(L * 1000) + i);
        for (let d = 0.35; d < L - 0.2; d += 0.62) {
          hedgeShrubs.push({ x: A[0] + ux * d, z: A[1] + uy * d, y: 0.08, s: 1.05 + hr() * 0.3, sy: 1.2 + hr() * 0.3, ry: hr() * 6.28 });
        }
      }
    }
  }
  const mesh = [];
  const parts = B.take(null);
  const by = new Map();
  for (const p of parts) { if (!by.has(p.mat)) by.set(p.mat, []); by.get(p.mat).push(p.geometry); }
  for (const [mat, geoms] of by) {
    const m = meshFrom(THREE, kit, geoms, mat, { cast: true });
    group.add(m); mesh.push(m);
  }

  // trees and shrubs (frame-local positions; the group's matrix places them)
  const blocked = (x, y, r) => keepOut.some(([x0, y0, x1, y1]) => x > x0 - r && x < x1 + r && y > y0 - r && y < y1 + r);
  const fits = (x, y, r) => rectInside(local, x - r, y - r, x + r, y + r) && !blocked(x, y, r * 0.6);
  let maxY = 0, maxX = 0;
  for (const p of local) { maxY = Math.max(maxY, p[1]); maxX = Math.max(maxX, p[0]); }
  const r = rng(Math.floor(hash01(lot.id, 3) * 1e9) + 5);
  const trees = [], blooms = [], palms = [], shrubs = [];
  const cands = [
    ["palm", 2.0, 2.6], ["tree", maxX - 2.6, maxY - 3.2], ["bloom", maxX - 2.2, 2.8],
    ["tree", 2.6, maxY - 3.0], ["palm", maxX - 1.8, maxY * 0.55], ["tree", 1.9, maxY * 0.6],
  ];
  for (const [kind, x, y] of cands) {
    if (!fits(x, y, kind === "palm" ? 0.9 : 1.6)) continue;
    const it = { x, z: y, y: 0.02, s: kind === "palm" ? 0.85 + r() * 0.2 : 0.75 + r() * 0.25, ry: r() * 6.28 };
    if (kind === "palm") palms.push(it);
    else (kind === "bloom" ? blooms : trees).push(it);
    keepOut.push([x - 1.5, y - 1.5, x + 1.5, y + 1.5]);
  }
  // shrubs along the inside of the front wall and in front of the house
  for (let x = 1.0; x < maxX - 0.8; x += 1.15) {
    const y = 0.9;
    if (gaps.some(([g0, g1]) => x > g0 - 0.6 && x < g1 + 0.6)) continue;
    if (!rectInside(local, x - 0.6, y - 0.6, x + 0.6, y + 0.6)) continue;
    shrubs.push({ x, z: y, y: 0, s: 0.75 + r() * 0.35, ry: r() * 6 });
  }
  if (placed) {
    const { offset: [ox, oy], w } = placed;
    for (let x = ox + 0.6; x < ox + w - 0.4; x += 0.95) {
      if (gaps.some(([g0, g1]) => x > g0 - 0.4 && x < g1 + 0.4)) continue;
      if (Math.abs(x - door[0]) < 1.4) continue;
      shrubs.push({ x, z: oy - 1.05, y: 0, s: 0.6 + r() * 0.3, ry: r() * 6 });
    }
  }
  for (const [kind, items] of [["tree", trees], ["bloom", blooms], ["palm", palms], ["shrub", [...shrubs, ...hedgeShrubs]]]) {
    for (const im of plants(THREE, kit, kind, items)) group.add(im);
  }
  return { group, dispose() { disposeTree(group); } };
}

/** Free every geometry under `root` (materials belong to the kit). */
export function disposeTree(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.isInstancedMesh) o.dispose();
  });
  if (root.parent) root.parent.remove(root);
}
