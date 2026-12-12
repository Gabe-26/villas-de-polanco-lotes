// Furniture audit: builds each house and checks every furniture piece against walls,
// windows, doorways, door swings and the other pieces (house-local boxes recorded by
// the builder in group.userData.solids). Returns a list of problems per design.
import * as THREE from "three";
import { buildHouse, disposeHouse } from "../js/houses.js";
import { makeTextures } from "../js/textures.js";

const FLAT = /^(rug|rugBlue|bathTile)$/; // lie on the floor: never "in the way"
const WALL_MOUNTED = /^(art\d|artPaper|mirror|lampGlow|frameWhite|curtain)$/;

const ov = (a, b, k) => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]);
const tag = (p) => `${p.name}@${p.boxes[0].min.map((v) => v.toFixed(1)).join(",")}`;

export function auditDesign(id) {
  const tex = makeTextures(THREE);
  const house = buildHouse(THREE, id, { textures: tex, rearSpace: 20 });
  const { solids, doorSwings } = house.userData;
  const issues = [];
  const pieces = solids.pieces;
  const body = (p) => p.boxes.filter((b) => !FLAT.test(b.mat) && !WALL_MOUNTED.test(b.mat));

  // A. through walls (more than 11 cm into one: exterior walls are 20 cm, partitions 12 cm)
  for (const p of pieces) {
    for (const b of body(p)) {
      for (const w of solids.walls) {
        if (ov(b, w, 1) < 0.05) continue;
        const pen = Math.min(ov(b, w, 0), ov(b, w, 2));
        if (pen > 0.11) { issues.push(`${tag(p)} goes ${pen.toFixed(2)} m into a wall (${b.mat})`); break; }
      }
    }
  }
  // B. overlapping other pieces
  for (let i = 0; i < pieces.length; i++) {
    for (let j = i + 1; j < pieces.length; j++) {
      let worst = 0;
      for (const a of body(pieces[i])) for (const b of body(pieces[j])) {
        const m = Math.min(ov(a, b, 0), ov(a, b, 1), ov(a, b, 2));
        if (m > worst) worst = m;
      }
      if (worst > 0.03) issues.push(`${tag(pieces[i])} overlaps ${tag(pieces[j])} by ${worst.toFixed(2)} m`);
    }
  }
  // C. blocking a doorway (0.6 m clear on both sides, below 2 m)
  for (const d of solids.doorways) {
    const alongX = d.max[0] - d.min[0] > d.max[2] - d.min[2];
    const zone = { min: [...d.min], max: [...d.max] };
    const k = alongX ? 2 : 0;
    zone.min[k] -= 0.6; zone.max[k] += 0.6;
    zone.max[1] = Math.min(zone.max[1], zone.min[1] + 2.0);
    for (const p of pieces) {
      if (body(p).some((b) => ov(b, zone, 0) > 0.03 && ov(b, zone, 1) > 0.03 && ov(b, zone, 2) > 0.03)) {
        issues.push(`${tag(p)} blocks a ${d.kind} doorway at ${d.min.map((v) => v.toFixed(1)).join(",")}`);
      }
    }
  }
  // D. tall pieces standing in front of a window (within 0.35 m of it, above the sill)
  for (const wdw of solids.windows) {
    const alongX = wdw.max[0] - wdw.min[0] > wdw.max[2] - wdw.min[2];
    const zone = { min: [...wdw.min], max: [...wdw.max] };
    const k = alongX ? 2 : 0;
    zone.min[k] -= 0.35; zone.max[k] += 0.35;
    zone.min[1] += 0.05;
    for (const p of pieces) {
      if (body(p).some((b) => ov(b, zone, 0) > 0.05 && ov(b, zone, 1) > 0.05 && ov(b, zone, 2) > 0.02)) {
        issues.push(`${tag(p)} stands in front of a ${wdw.kind} at ${wdw.min.map((v) => v.toFixed(1)).join(",")}`);
      }
    }
  }
  // E. doors whose swing still hits something on the side they chose
  for (const s of doorSwings) if (s.interior && s.hits > 0) issues.push(`interior door #${s.oid} sweeps into ${s.hits} sample points`);
  disposeHouse(house);
  house.userData.ownKit && house.userData.ownKit.dispose();
  tex.dispose();
  return issues;
}
