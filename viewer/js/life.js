// Life in the neighbourhood: people walking the sidewalks (and, later, cars on the streets).
// Everything is instanced (two draw calls for all the people) and stays near the camera:
// whoever drifts too far is moved to a sidewalk ahead, so you meet people wherever you go.
// Site metres: +x east, +y north. three.js: x = east, y = up, z = −north.
import { hash01 } from "./scene-env.js";

const SHIRTS = [0xd9483b, 0x2f6fa8, 0xf2c14e, 0x3d8b63, 0xf4f1ea, 0x7a4fa0, 0xe07a3a, 0x2b2f36, 0x5bb3c4, 0xc94f7c];
const PANTS = [0x2c3e5c, 0x34302b, 0x6b5e4a, 0x1f2328, 0x8a8f96, 0x3f5a3a];
const SKIN = [0xf1c8a4, 0xd9a47c, 0xb57a52, 0x8c5a3a, 0x5e3b28];

// a person, in metres, built from unit boxes: [part, w, h, d, pivot x, pivot y, colour]
// limbs hang from their pivot (shoulder, hip) and swing about x
const PARTS = [
  ["torso", 0.42, 0.6, 0.24, 0, 0.86, "shirt"],
  ["leg", 0.15, 0.84, 0.17, -0.1, 0.86, "pants"],
  ["leg", 0.15, 0.84, 0.17, 0.1, 0.86, "pants"],
  ["arm", 0.1, 0.62, 0.11, -0.27, 1.44, "shirt"],
  ["arm", 0.1, 0.62, 0.11, 0.27, 1.44, "shirt"],
];
const HEAD_Y = 1.6, HEAD_R = 0.12;

/**
 * createLife(THREE, map, roads, {people, centre}) → {group, update(dt, camera, car), blocks(x, y, h), stats(), dispose()}
 * map: roadMap() from drive.js; roads: the street records; car: the drivable car or null.
 * blocks(x, y, h) tells the car whether someone stands where it wants to be.
 */
export function createLife(THREE, map, roads, { people = 32, centre = [0, 0] } = {}) {
  const group = new THREE.Group();
  group.name = "life";
  const walks = roads.filter((r) => r.L > 12);

  // --- people ---------------------------------------------------------------------
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, -0.5, 0); // hangs from its top
  const head = new THREE.SphereGeometry(HEAD_R, 10, 8);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82 });
  mat.name = "people";
  const bodies = new THREE.InstancedMesh(box, mat, people * PARTS.length);
  const heads = new THREE.InstancedMesh(head, mat, people);
  for (const m of [bodies, heads]) {
    m.castShadow = true;
    m.receiveShadow = false;
    m.frustumCulled = false; // they move every frame; the whole crowd is a few hundred triangles
    group.add(m);
  }
  bodies.name = "people-bodies";
  heads.name = "people-heads";

  let seed = Math.floor(hash01(`${centre[0]},${centre[1]}`, 3) * 1e9) || 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const col = new THREE.Color();
  const crowd = [];
  for (let i = 0; i < people; i++) {
    const p = { i, r: null, t: 0, o: 0, dir: 1, speed: 1.2, phase: rnd() * 6.28, x: 0, y: 0, h: 0, wait: 0, turnAt: 0 };
    const shirt = SHIRTS[Math.floor(rnd() * SHIRTS.length)], pants = PANTS[Math.floor(rnd() * PANTS.length)];
    PARTS.forEach((part, k) => bodies.setColorAt(i * PARTS.length + k, col.setHex(part[6] === "pants" ? pants : shirt)));
    heads.setColorAt(i, col.setHex(SKIN[Math.floor(rnd() * SKIN.length)]));
    crowd.push(p);
  }

  /** Put p on a sidewalk between rMin and rMax metres from (cx, cy). */
  function place(p, cx, cy, rMin, rMax) {
    for (let tries = 0; tries < 30; tries++) {
      const r = walks[Math.floor(rnd() * walks.length)];
      if (!r) return false;
      // the stretch of this street that lies in the ring
      const tc = (cx - r.c0[0]) * r.u[0] + (cy - r.c0[1]) * r.u[1];
      const oc = Math.abs((cx - r.c0[0]) * r.n[0] + (cy - r.c0[1]) * r.n[1]);
      if (oc > rMax) continue;
      const span = Math.sqrt(rMax * rMax - oc * oc);
      const t = tc + (rnd() * 2 - 1) * span;
      if (t < 3 || t > r.L - 3) continue;
      const side = rnd() < 0.5 ? -1 : 1;
      const dir = rnd() < 0.5 ? -1 : 1;
      // keep right on the sidewalk: the inner half going one way, the outer half the other
      const inner = r.roadHalf + 0.18, w = r.half - inner;
      const o = side * (inner + w * (dir * side > 0 ? 0.68 : 0.32));
      const x = r.c0[0] + r.u[0] * t + r.n[0] * o, y = r.c0[1] + r.u[1] * t + r.n[1] * o;
      const d = Math.hypot(x - cx, y - cy);
      if (d < rMin || d > rMax || map.where(x, y) !== "walk") continue;
      Object.assign(p, { r, t, o, dir, x, y, speed: 1.05 + rnd() * 0.5, wait: 0, turnAt: 25 + rnd() * 90 });
      return true;
    }
    return false;
  }
  for (const p of crowd) if (!place(p, centre[0], centre[1], 6, 140)) p.r = null;

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3();
  const yAxis = new THREE.Vector3(0, 1, 0), xAxis = new THREE.Vector3(1, 0, 0);
  const base = new THREE.Matrix4(), limb = new THREE.Matrix4(), rot = new THREE.Matrix4();

  function pose(p) {
    const z = map.surface(p.x, p.y);
    base.compose(v.set(p.x, z, -p.y), q.setFromAxisAngle(yAxis, p.h - Math.PI / 2), s.set(1, 1, 1));
    const moving = p.wait <= 0 ? 1 : 0;
    const swing = Math.sin(p.phase) * 0.5 * moving;
    PARTS.forEach(([kind, w, h, d, px, py], k) => {
      const a = kind === "leg" ? (px < 0 ? swing : -swing) : kind === "arm" ? (px < 0 ? -swing : swing) * 0.8 : 0;
      limb.makeTranslation(px, py + (kind === "torso" ? 0.6 : 0), 0);
      rot.makeRotationAxis(xAxis, a);
      m.copy(base).multiply(limb).multiply(rot).multiply(limb.makeScale(w, h, d));
      bodies.setMatrixAt(p.i * PARTS.length + k, m);
    });
    m.copy(base).multiply(limb.makeTranslation(0, HEAD_Y, 0));
    heads.setMatrixAt(p.i, m);
  }
  function hide(p) {
    m.makeScale(0, 0, 0);
    for (let k = 0; k < PARTS.length; k++) bodies.setMatrixAt(p.i * PARTS.length + k, m);
    heads.setMatrixAt(p.i, m);
  }

  /** Does the car at (x, y) heading h (footprint ±0.9 × −2.2..2.2) touch anyone? */
  function blocks(x, y, h) {
    const c = Math.cos(h), sn = Math.sin(h);
    for (const p of crowd) {
      if (!p.r) continue;
      const dx = p.x - x, dy = p.y - y;
      if (dx * dx + dy * dy > 9) continue;
      const f = dx * c + dy * sn, l = -dx * sn + dy * c;
      if (f > -2.45 && f < 2.45 && Math.abs(l) < 1.15) return true;
    }
    return false;
  }

  /** Advance dt seconds around the camera; cars: positions {x, y} to wait for (yours, traffic). */
  function update(dt, camera, cars) {
    const cx = camera.position.x, cy = -camera.position.z;
    const list = !cars ? [] : Array.isArray(cars) ? cars : [cars.state];
    for (const p of crowd) {
      if (!p.r || Math.hypot(p.x - cx, p.y - cy) > 170) {
        // gone too far: someone new turns up on a sidewalk ahead
        if (!place(p, cx, cy, 45, 140)) { p.r = null; hide(p); continue; }
      }
      const r = p.r;
      // wait for a car right in front of them (including yours)
      let stop = false;
      for (const cs of list) {
        if (!cs) continue;
        const dx = cs.x - p.x, dy = cs.y - p.y, d2 = dx * dx + dy * dy;
        if (d2 > 16) continue;
        const ahead = (dx * r.u[0] + dy * r.u[1]) * p.dir;
        if (ahead > -1) { stop = true; break; }
      }
      if (stop) p.wait = Math.max(p.wait, 0.6);
      if (p.wait > 0) {
        p.wait -= dt;
      } else {
        const step = p.speed * dt * p.dir;
        p.t += step;
        p.turnAt -= Math.abs(step);
        // turn round at the end of the street, or now and then
        if (p.t < 2 || p.t > r.L - 2 || p.turnAt <= 0) {
          p.t = Math.min(r.L - 2, Math.max(2, p.t));
          p.dir = -p.dir;
          // same side of the street, the other half of the sidewalk (keep right)
          const inner = r.roadHalf + 0.18, w = r.half - inner, side = Math.sign(p.o) || 1;
          p.o = side * (inner + w * (p.dir * side > 0 ? 0.68 : 0.32));
          p.turnAt = 30 + rnd() * 90;
          p.wait = 0.4 + rnd() * 1.6; // a pause before heading back
        }
        p.phase += dt * p.speed * 5.2;
      }
      p.x = r.c0[0] + r.u[0] * p.t + r.n[0] * p.o;
      p.y = r.c0[1] + r.u[1] * p.t + r.n[1] * p.o;
      p.h = Math.atan2(r.u[1] * p.dir, r.u[0] * p.dir);
      pose(p);
    }
    bodies.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
  }
  // first pose, so they stand somewhere sensible before the first update
  for (const p of crowd) { if (p.r) { p.h = Math.atan2(p.r.u[1] * p.dir, p.r.u[0] * p.dir); pose(p); } else hide(p); }
  if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
  if (heads.instanceColor) heads.instanceColor.needsUpdate = true;

  return {
    group, update, blocks,
    get people() { return crowd; },
    stats() {
      return { people: crowd.filter((p) => p.r).length, tris: Math.round((box.index.count / 3) * bodies.count + (head.index.count / 3) * heads.count) };
    },
    dispose() {
      group.removeFromParent();
      box.dispose(); head.dispose(); mat.dispose();
      bodies.dispose(); heads.dispose();
    },
  };
}
