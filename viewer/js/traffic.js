// Traffic: neighbours' cars driving the streets. Each keeps to the right-hand lane, turns
// onto a connecting street at the end of its own (or turns round at a dead end), and slows
// and stops for whatever is in front of it: your car, another car, someone crossing. All
// the cars are one instanced mesh (one draw call), coloured per car.
// Site metres: +x east, +y north. three.js: x = east, y = up, z = −north.
import { Builder, mergeGeometries } from "./houses-build.js";
import { hash01 } from "./scene-env.js";

const COLOURS = [0xf2f2ef, 0xb9bcc0, 0x2a2d31, 0xa8322a, 0x2f5d8a, 0x6d7177, 0xd9cfb6, 0x3f6b4f, 0xf2f2ef, 0xb9bcc0];
const PART_COLOUR = { carBody: 0xffffff, carGlass: 0x1d262b, tyre: 0x161718, lampHead: 0xfff3d0, lampTail: 0x8a1a14 };
const HALF_LEN = 2.2, HALF_W = 0.9;

/** One car shape, nose toward −z, with its materials baked into vertex colours. */
function carGeometry(THREE) {
  const B = new Builder(THREE, { foliage: null }, {});
  const w = 1.76, x0 = -w / 2, x1 = w / 2, z0 = -HALF_LEN, L = 2 * HALF_LEN, y = 0.02;
  B.box("carBody", x0, y + 0.3, z0 + 0.05, x1, y + 0.62, z0 + 1.1);
  B.box("carBody", x0, y + 0.3, z0 + 1.1, x1, y + 0.86, z0 + L - 0.05);
  B.box("carBody", x0 + 0.12, y + 0.86, z0 + 1.55, x1 - 0.12, y + 1.4, z0 + 3.55);
  B.box("carGlass", x0 + 0.1, y + 0.9, z0 + 1.5, x1 - 0.1, y + 1.33, z0 + 3.6);
  B.box("tyre", x0 - 0.02, y + 0.22, z0 - 0.02, x1 + 0.02, y + 0.42, z0 + 0.22);
  B.box("tyre", x0 - 0.02, y + 0.22, z0 + L - 0.22, x1 + 0.02, y + 0.42, z0 + L + 0.02);
  for (const s of [-1, 1]) {
    B.box("lampHead", s * (w / 2 - 0.42), y + 0.46, z0, s * (w / 2 - 0.08), y + 0.58, z0 + 0.06);
    B.box("lampTail", s * (w / 2 - 0.42), y + 0.56, z0 + L - 0.06, s * (w / 2 - 0.08), y + 0.68, z0 + L);
  }
  for (const zz of [z0 + 0.8, z0 + L - 0.8]) {
    for (const xx of [x0 + 0.08, x1 - 0.08]) {
      const g = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 10);
      g.rotateZ(Math.PI / 2);
      g.translate(xx, y + 0.33, zz);
      B.add(g, "tyre");
    }
  }
  const c = new THREE.Color();
  const geoms = B.take(null).map(({ mat, geometry: g }) => {
    c.setHex(PART_COLOUR[mat] ?? 0xffffff);
    const n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
    g.setAttribute("color", new THREE.BufferAttribute(a, 3));
    return g;
  });
  return mergeGeometries(THREE, geoms);
}

/**
 * createTraffic(THREE, map, roads, {cars, centre}) →
 *   {group, cars, update(dt, camera, mine, people), blocks(x, y, h), stats(), dispose()}
 * mine: your car (or null): they stop for it and never drive into it. people: walkers
 * ({x, y, r}) that may be crossing. blocks() tells your car whether one of them is in the way.
 */
export function createTraffic(THREE, map, roads, { cars = 10, centre = [0, 0] } = {}) {
  const group = new THREE.Group();
  group.name = "traffic";
  const streets = roads.filter((r) => r.L > 30 && r.roadHalf >= 2.4);
  const geo = carGeometry(THREE);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.25 });
  mat.name = "traffic";
  const mesh = new THREE.InstancedMesh(geo, mat, cars);
  mesh.name = "traffic-cars";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  group.add(mesh);

  let seed = Math.floor(hash01(`${centre[0]},${centre[1]}`, 21) * 1e9) || 11;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const col = new THREE.Color();
  const lane = (r, dir) => -dir * (r.median + (r.roadHalf - r.median) / 2); // keep right
  const fleet = [];
  for (let i = 0; i < cars; i++) {
    mesh.setColorAt(i, col.setHex(COLOURS[Math.floor(rnd() * COLOURS.length)]));
    fleet.push({ i, r: null, t: 0, dir: 1, v: 0, cruise: 8, x: 0, y: 0, h: 0, from: null, blend: 1, waited: 0, dx: 0, dy: 0, dh: 0 });
  }

  function setLogical(c) {
    const o = lane(c.r, c.dir);
    c.x = c.r.c0[0] + c.r.u[0] * c.t + c.r.n[0] * o;
    c.y = c.r.c0[1] + c.r.u[1] * c.t + c.r.n[1] * o;
    c.h = Math.atan2(c.r.u[1] * c.dir, c.r.u[0] * c.dir);
  }
  /** Start a smooth move from where the car is drawn to its new lane (a turn). */
  function turn(c) {
    c.from = { x: c.dx, y: c.dy, h: c.dh };
    c.blend = 0;
  }
  function free(x, y, others, mine, clear = 9) {
    if (mine && Math.hypot(mine.state.x - x, mine.state.y - y) < clear) return false;
    return !others.some((o) => o.r && Math.hypot(o.x - x, o.y - y) < clear);
  }
  /** Put a car on a lane between rMin and rMax metres from (cx, cy). */
  function place(c, cx, cy, rMin, rMax, mine) {
    for (let tries = 0; tries < 30; tries++) {
      const r = streets[Math.floor(rnd() * streets.length)];
      if (!r) return false;
      const tc = (cx - r.c0[0]) * r.u[0] + (cy - r.c0[1]) * r.u[1];
      const oc = Math.abs((cx - r.c0[0]) * r.n[0] + (cy - r.c0[1]) * r.n[1]);
      if (oc > rMax) continue;
      const span = Math.sqrt(rMax * rMax - oc * oc);
      const t = tc + (rnd() * 2 - 1) * span;
      if (t < 8 || t > r.L - 8) continue;
      Object.assign(c, { r, t, dir: rnd() < 0.5 ? -1 : 1, v: 0, cruise: 7 + rnd() * 4, waited: 0, blend: 1, from: null });
      setLogical(c);
      const d = Math.hypot(c.x - cx, c.y - cy);
      if (d < rMin || d > rMax || !free(c.x, c.y, fleet.filter((o) => o !== c), mine)) { c.r = null; continue; }
      c.v = c.cruise * 0.6;
      c.dx = c.x; c.dy = c.y; c.dh = c.h;
      return true;
    }
    c.r = null;
    return false;
  }
  for (const c of fleet) place(c, centre[0], centre[1], 15, 170, null);

  /** At the end of its street: onto a connecting street, or turn round at a dead end. */
  function nextStreet(c) {
    const r = c.r, end = c.dir > 0 ? r.L : 0;
    const o = lane(r, c.dir);
    const E = [r.c0[0] + r.u[0] * end + r.n[0] * o, r.c0[1] + r.u[1] * end + r.n[1] * o];
    const options = [];
    for (const r2 of streets) {
      if (r2 === r) continue;
      const dx = E[0] - r2.c0[0], dy = E[1] - r2.c0[1];
      const t2 = dx * r2.u[0] + dy * r2.u[1], o2 = Math.abs(dx * r2.n[0] + dy * r2.n[1]);
      if (t2 < -3 || t2 > r2.L + 3 || o2 > r2.half + 4) continue;
      if (r2.L - t2 > 25) options.push({ r: r2, t: Math.max(0, t2) + 3, dir: 1 });
      if (t2 > 25) options.push({ r: r2, t: Math.min(r2.L, t2) - 3, dir: -1 });
    }
    turn(c);
    if (options.length) {
      const pick = options[Math.floor(rnd() * options.length)];
      Object.assign(c, pick);
    } else {
      c.dir = -c.dir; // dead end or cul-de-sac: turn round
      c.t = Math.min(r.L - 4, Math.max(4, c.t));
    }
    setLogical(c);
    c.waited = 0;
  }

  /** How far ahead (m) the lane is clear for car c, up to `look`. */
  function clearAhead(c, mine, people, look) {
    const fx = Math.cos(c.h), fy = Math.sin(c.h);
    let gap = look;
    const test = (x, y, halfLen, halfW) => {
      const dx = x - c.x, dy = y - c.y;
      const f = dx * fx + dy * fy;
      if (f <= 0 || f > look + halfLen + HALF_LEN) return;
      if (Math.abs(-dx * fy + dy * fx) > halfW + 1.0) return;
      gap = Math.min(gap, f - halfLen - HALF_LEN);
    };
    for (const o of fleet) if (o !== c && o.r) test(o.x, o.y, HALF_LEN, HALF_W);
    if (mine) test(mine.state.x, mine.state.y, HALF_LEN, HALF_W);
    for (const p of people || []) if (p.r) test(p.x, p.y, 0.3, 0.3);
    return gap;
  }

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const yAxis = new THREE.Vector3(0, 1, 0);
  function pose(c) {
    if (!c.r) { m.makeScale(0, 0, 0); mesh.setMatrixAt(c.i, m); return; }
    const z = map.surface(c.dx, c.dy);
    m.compose(pos.set(c.dx, z, -c.dy), q.setFromAxisAngle(yAxis, c.dh - Math.PI / 2), one);
    mesh.setMatrixAt(c.i, m);
  }

  function update(dt, camera, mine, people) {
    const cx = camera.position.x, cy = -camera.position.z;
    for (const c of fleet) {
      if (!c.r || Math.hypot(c.x - cx, c.y - cy) > 240) {
        // far behind: it turns up again on a street ahead
        if (!place(c, cx, cy, 70, 190, mine)) { pose(c); continue; }
      }
      const turning = c.blend < 1;
      const gap = clearAhead(c, mine, people, 26);
      // slow for what's ahead, stop about 2.5 m short of it; take turns gently
      const want = Math.max(0, Math.min(turning ? 4 : c.cruise, (gap - 2.5) * 0.9));
      const a = want > c.v ? 2.6 : 7;
      c.v += Math.max(-a * dt, Math.min(a * dt, want - c.v));
      if (gap < 0.5) c.v = 0;
      c.waited = c.v < 0.2 ? c.waited + dt : 0;
      if (c.waited > 9) { turn(c); c.dir = -c.dir; setLogical(c); c.waited = 0; } // stuck: turn round
      c.t += c.v * dt * c.dir;
      if (c.t > c.r.L - 3 || c.t < 3) nextStreet(c);
      else setLogical(c);
      if (c.blend < 1) {
        c.blend = Math.min(1, c.blend + dt / 1.3);
        const k = c.blend * c.blend * (3 - 2 * c.blend);
        let dh = c.h - c.from.h;
        dh = Math.atan2(Math.sin(dh), Math.cos(dh));
        c.dx = c.from.x + (c.x - c.from.x) * k;
        c.dy = c.from.y + (c.y - c.from.y) * k;
        c.dh = c.from.h + dh * k;
      } else {
        c.dx = c.x; c.dy = c.y; c.dh = c.h;
      }
      pose(c);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
  for (const c of fleet) pose(c);
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  function touches(c, x, y, fc, fs) {
    for (const k of [-1.7, 0, 1.7]) {
      const px = c.dx + Math.cos(c.dh) * k - x, py = c.dy + Math.sin(c.dh) * k - y;
      const f = px * fc + py * fs, l = -px * fs + py * fc;
      if (f > -HALF_LEN - 0.9 && f < HALF_LEN + 0.9 && Math.abs(l) < HALF_W + 0.85) return true;
    }
    return false;
  }
  /**
   * Does your car at (x, y) heading h touch one of them (where it is drawn)? from: where
   * your car is now; if it already touches a car (one turned the corner into it), any move
   * that doesn't bring it closer is allowed, so it never gets stuck.
   */
  function blocks(x, y, h, from) {
    const fc = Math.cos(h), fs = Math.sin(h);
    for (const c of fleet) {
      if (!c.r) continue;
      const ddx = c.dx - x, ddy = c.dy - y;
      if (ddx * ddx + ddy * ddy > 64) continue;
      if (!touches(c, x, y, fc, fs)) continue;
      if (from && touches(c, from.x, from.y, Math.cos(from.h), Math.sin(from.h))
        && Math.hypot(c.dx - x, c.dy - y) >= Math.hypot(c.dx - from.x, c.dy - from.y) - 1e-3) continue;
      return true;
    }
    return false;
  }

  return {
    group, update, blocks,
    get cars() { return fleet; },
    stats() { return { cars: fleet.filter((c) => c.r).length, tris: Math.round((geo.attributes.position.count / 3) * cars) }; },
    dispose() {
      group.removeFromParent();
      geo.dispose(); mat.dispose(); mesh.dispose();
    },
  };
}
