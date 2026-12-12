// The rest of the neighbourhood: one of the three designs on every other residential lot,
// as empty shells (outside only: no rooms, no furniture, doors shut, tinted glass).
//
// Each design is built once and drawn with instancing, so ~280 houses cost a few dozen
// draw calls. Two levels of detail: houses near the camera get the real outside of the
// design; far ones get a simple block with the same colours and roof. update(camera)
// moves houses between the two as the camera travels (orbit, walk or drive).
//
// Instancing note: lot frames are mirrored relative to three.js axes (see scene-env
// frameMatrix), and an InstancedMesh can't flip face winding per instance. So each
// geometry is built pre-mirrored with Builder.take(MZ) (which fixes the winding) and
// each instance uses frameMatrix · MZ, which is a plain rotation + translation.
import { DESIGNS, fitDesign, insideGrid } from "./houses.js";
import { Builder, mergeGeometries, buildBuilderParts } from "./houses-build.js";
import { frontageFrame, toWorld } from "./geo.js";
import { frameMatrix, hash01 } from "./scene-env.js";

const PICKS = new WeakMap(); // site → Map(lot id → house or null)
const LOT_TOP = 0.12; // neighbouring lot slabs are 12 cm thick

/** Materials kept on a shell (the outside of a house). Everything else is inside. */
const OUTSIDE = new Set([
  "base", "porch", "plasterWhite", "plasterWarm", "plasterSand", "trim", "teal", "wood", "woodDark",
  "stone", "concrete", "tile", "tileCap", "ceiling", "roofFlat", "metal", "glassRail", "frameWhite",
  "frameDark", "carBody", "carGlass", "tyre", "glass",
]);
const WALLS = new Set(["plasterWhite", "plasterWarm", "plasterSand"]);
// far blocks: colours for materials whose look comes mostly from their texture
const FAR_COLOURS = { tile: 0xa65a40, shellGlass: 0x34444b };
const WALL_OF = { brisa: "plasterWarm", ceiba: "plasterSand", pacifico: "plasterWhite" };

// gentle wall tints (multiplied with the design's plaster colour), one per lot
const TINTS = [
  [1, 1, 1], [1, 0.97, 0.9], [0.99, 0.92, 0.8], [0.93, 0.96, 1.0], [1, 0.93, 0.87], [0.94, 0.98, 0.9], [1, 0.95, 0.75],
];

/** Shell parts for a design: [{mat, geometry}] in pre-mirrored house-local metres. */
function shellParts(THREE, id, MZ) {
  const B = buildBuilderParts(THREE, id, { rearSpace: 0 });
  // exterior doors shut: a plain leaf in each doorway (sliding ones become a glass panel)
  for (const d of B.doors) {
    if (d.interior) continue;
    const h = d.y1 - d.y0, lw = d.lw;
    const base = d.m.clone().multiply(new THREE.Matrix4().makeTranslation(d.hx, d.y0, d.wc));
    const g = new THREE.BoxGeometry(lw, h, d.slide ? 0.03 : 0.05);
    const x0 = d.slide ? 0 : d.dir > 0 ? 0 : -lw;
    g.translate(x0 + lw / 2, h / 2, 0);
    g.applyMatrix4(base);
    B.add(g, d.slide ? "glass" : d.mat);
  }
  B.doors = [];
  const out = [];
  for (const p of B.take(MZ)) {
    if (!OUTSIDE.has(p.mat)) { p.geometry.dispose(); continue; }
    out.push({ mat: p.mat === "glass" ? "shellGlass" : p.mat, layer: p.layer, geometry: p.geometry });
  }
  return out;
}

/** Simple far-away block of a design: walls, a few dark windows, its roof. */
function massParts(THREE, kit, design, tops, MZ) {
  const B = new Builder(THREE, kit, {});
  const wall = WALL_OF[design.id];
  const { w, d } = design.footprint;
  const win = (x0, x1, z, y0, y1) => B.box("shellGlass", x0, y0, z - 0.06, x1, y1, z);
  for (const [x0, z0, x1, z1] of design.enclosed[0]) B.box(wall, x0, 0, z0, x1, tops[0], z1);
  const front = Math.min(...design.enclosed[0].map((r) => r[1]));
  const [fx0, , fx1] = design.enclosed[0].find((r) => r[1] === front);
  for (let x = fx0 + 1.2; x + 1.4 < fx1; x += 3.2) win(x, x + 1.4, front, 0.95, 2.2);
  if (design.id === "pacifico") {
    for (const [x0, z0, x1, z1] of design.enclosed[1]) B.box(wall, x0, tops[0], z0, x1, tops[1], z1);
    for (let x = fx0 + 1.2; x + 1.4 < fx1; x += 3.2) win(x, x + 1.4, front, tops[0] + 0.9, tops[0] + 2.2);
    B.box("roofFlat", fx0 - 0.3, tops[1], -0.3, fx1 + 0.3, tops[1] + 0.25, 9.3);
    B.box("roofFlat", fx0 - 0.3, tops[0], 9, fx1 + 0.3, tops[0] + 0.25, d + 0.3);
    // carport roof on posts
    B.box("roofFlat", 0, 2.5, 0, 5, 2.7, 6);
    for (const [x, z] of [[0.15, 0.15], [4.65, 0.15]]) B.box("trim", x, 0, z, x + 0.2, 2.5, z + 0.2);
  } else {
    B.hipRoof(-0.5, -0.5, w + 0.5, d + 0.5, tops[0] + 0.05, (24 * Math.PI) / 180, { layer: "main", mat: "tile", cap: null, soffit: false });
    // porch / corredor posts
    for (let x = 0.2; x < w; x += design.id === "ceiba" ? 3.3 : 4.8) B.box("trim", x, 0, 0.2, x + 0.22, tops[0], 0.42);
  }
  return B.take(MZ).map((p) => ({ mat: p.mat, geometry: p.geometry }));
}

/** Highest point of the wall material in a list of parts (house-local, pre-mirrored). */
function wallTop(THREE, parts, layer) {
  let top = 0;
  for (const p of parts) {
    if (!WALLS.has(p.mat) || p.layer !== layer) continue;
    p.geometry.computeBoundingBox();
    top = Math.max(top, p.geometry.boundingBox.max.y);
  }
  return top;
}

/**
 * buildTown(THREE, kit, site, lot, {near, shadows}) → {group, houses, trees, update(camera), dispose()}
 * near: detail radius (m) around the camera; shadows: near shells cast shadows.
 * lot: the lot being viewed (left empty here: the scene puts its own house there).
 * houses: [{lot, frame, design, offset, w, d}] for collision and paths.
 * trees: back-garden tree items (world positions) for the environment's tree instancing.
 */
export function buildTown(THREE, kit, site, lot, { near = 60, shadows = true, tree } = {}) {
  const group = new THREE.Group();
  group.name = "town";
  const MZ = new THREE.Matrix4().makeScale(1, 1, -1);

  // choose a design per lot: a fair mix of the designs that fit it (remembered per site,
  // so opening another lot doesn't fit them all again)
  if (!PICKS.has(site)) PICKS.set(site, new Map());
  const memo = PICKS.get(site);
  const houses = [];
  for (const l of site.lots) {
    if (l.kind !== "residential" || l.id === lot.id) continue;
    if (memo.has(l.id)) { const h = memo.get(l.id); if (h) houses.push(h); continue; }
    // one coarse (0.5 m) grid per lot, shared by the three designs: fitting every lot
    // at the viewer's fine grid would take seconds on a phone
    const fr = frontageFrame(l);
    const grid = insideGrid(l, fr, Math.max(0.5, Math.max(fr.width, fr.depth) / 90));
    const ok = DESIGNS.map((d) => ({ d, fit: fitDesign(l, d, { frame: fr, grid }) })).filter((x) => x.fit.ok);
    if (!ok.length) { memo.set(l.id, null); continue; }
    const pick = ok[Math.floor(hash01(l.id, 11) * ok.length) % ok.length];
    const frame = fr;
    const m = frameMatrix(THREE, frame, pick.fit.offset[0], pick.fit.offset[1], LOT_TOP).multiply(MZ);
    const c = toWorld(frame, [pick.fit.offset[0] + pick.d.footprint.w / 2, pick.fit.offset[1] + pick.d.footprint.d / 2]);
    const h = {
      lot: l, frame, design: pick.d.id, offset: pick.fit.offset, w: pick.d.footprint.w, d: pick.d.footprint.d,
      matrix: m, x: c[0], z: -c[1], tint: TINTS[Math.floor(hash01(l.id, 5) * TINTS.length) % TINTS.length],
    };
    memo.set(l.id, h);
    houses.push(h);
  }

  // geometry per design: detailed shell merged per material; the far block is one mesh
  // per design, its materials baked into vertex colours (one draw call instead of six)
  const sets = []; // {design, lod: "near"|"far", mesh, wall}
  const tint = new THREE.Color();
  const farMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  farMat.name = "townFar";
  const farColour = (mat) => {
    if (FAR_COLOURS[mat]) return new THREE.Color(FAR_COLOURS[mat]);
    const m = kit.get(mat);
    return m && m.color ? m.color.clone() : new THREE.Color(0xdddddd);
  };
  for (const design of DESIGNS) {
    const mine = houses.filter((h) => h.design === design.id);
    if (!mine.length) continue;
    const shell = shellParts(THREE, design.id, MZ);
    const tops = [wallTop(THREE, shell, "main") || 3, wallTop(THREE, shell, "upper") || 6];
    const far = massParts(THREE, kit, design, tops, MZ);
    {
      const geoms = far.map((p) => {
        const c = farColour(p.mat), g = p.geometry, n = g.attributes.position.count;
        const a = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
        g.setAttribute("color", new THREE.BufferAttribute(a, 3));
        return g;
      });
      const mesh = new THREE.InstancedMesh(mergeGeometries(THREE, geoms), farMat, mine.length);
      mesh.name = `town-${design.id}-far`;
      mesh.count = 0;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mine.forEach((h, i) => mesh.setColorAt(i, tint.setRGB(...h.tint)));
      group.add(mesh);
      sets.push({ design: design.id, lod: "far", mesh, wall: true });
    }
    for (const [lod, parts] of [["near", shell]]) {
      const by = new Map();
      for (const p of parts) { if (!by.has(p.mat)) by.set(p.mat, []); by.get(p.mat).push(p.geometry); }
      for (const [mat, geoms] of by) {
        const g = mergeGeometries(THREE, geoms);
        const mesh = new THREE.InstancedMesh(g, kit.get(mat), mine.length);
        mesh.name = `town-${design.id}-${lod}-${mat}`;
        mesh.count = 0;
        mesh.castShadow = shadows && mat !== "shellGlass" && mat !== "glassRail";
        mesh.receiveShadow = true;
        const wall = WALLS.has(mat);
        if (wall) {
          mine.forEach((h, i) => mesh.setColorAt(i, tint.setRGB(...h.tint)));
        }
        group.add(mesh);
        sets.push({ design: design.id, lod, mesh, wall });
      }
    }
  }

  // back-garden trees where there is room (same rule as the old massing neighbours)
  const trees = [];
  if (tree) {
    for (const h of houses) {
      const r = hash01(h.lot.id, 9);
      const tx = h.offset[0] + h.w * (r < 0.5 ? 0.15 : 0.85), ty = h.offset[1] + h.d + 3.2;
      if (ty + 1.5 > h.frame.depth - 0.5) continue;
      const p = toWorld(h.frame, [tx, ty]);
      trees.push(tree(p, 0.7 + hash01(h.lot.id, 13) * 0.35));
    }
  }

  // level of detail: rewrite instance lists when a house crosses the near radius
  let lastKey = "";
  const nearSet = new Uint8Array(houses.length);
  function update(camera) {
    const px = camera.position.x, pz = camera.position.z;
    let key = 0, changed = false;
    for (let i = 0; i < houses.length; i++) {
      const h = houses[i];
      const n = Math.hypot(h.x - px, h.z - pz) < near ? 1 : 0;
      if (n !== nearSet[i]) { nearSet[i] = n; changed = true; }
      key += n;
    }
    if (!changed && lastKey) return false;
    lastKey = `k${key}`;
    for (const s of sets) {
      let k = 0;
      const want = s.lod === "near" ? 1 : 0;
      houses.forEach((h, i) => {
        if (h.design !== s.design || nearSet[i] !== want) return;
        s.mesh.setMatrixAt(k, h.matrix);
        if (s.wall) s.mesh.setColorAt(k, tint.setRGB(...h.tint));
        k++;
      });
      s.mesh.count = k;
      s.mesh.instanceMatrix.needsUpdate = true;
      if (s.mesh.instanceColor) s.mesh.instanceColor.needsUpdate = true;
      s.mesh.boundingSphere = null; // recomputed for frustum culling from the live instances
      s.mesh.visible = k > 0;
    }
    return true;
  }

  return {
    group, houses, trees, update,
    stats() {
      let tris = 0, calls = 0;
      for (const s of sets) if (s.mesh.count) { calls++; tris += (s.mesh.geometry.attributes.position.count / 3) * s.mesh.count; }
      return { houses: houses.length, near: nearSet.reduce((a, b) => a + b, 0), tris: Math.round(tris), calls };
    },
    dispose() {
      for (const s of sets) { s.mesh.geometry.dispose(); s.mesh.dispose(); }
      farMat.dispose();
      if (group.parent) group.parent.remove(group);
    },
  };
}
