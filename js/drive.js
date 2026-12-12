// Drive mode: a car you steer through the subdivision's streets with a chase camera.
// roadMap() answers "can a car be here?" from the street data (shared with the traffic);
// createCar() is the car itself: a small kinematic model (bicycle steering) and its mesh.
// Site metres: +x east, +y north. three.js: x = east, y = up, z = −north.
import { Builder } from "./houses-build.js";
import { pointInPolygon } from "./geo.js";

/**
 * roadMap(roads, {highway, lamps}) → {drivable(x, y), surface(x, y), spawn(point), lamps}
 * roads: the street records from buildEnvironment (centre line, width, sidewalks, median).
 * A car may use the roadway, the sidewalks and cul-de-sacs, but not the boulevard median
 * and not the lots. lamps: [{x, z}] posts on the sidewalk (three.js x/z) that block it.
 */
export function roadMap(roads, { highway = null, lamps = [] } = {}) {
  const posts = lamps.map((l) => [l.x, -l.z]);
  function where(x, y) {
    let best = null; // "road" (asphalt) beats "walk" (sidewalk)
    for (const r of roads) {
      const dx = x - r.c0[0], dy = y - r.c0[1];
      const t = dx * r.u[0] + dy * r.u[1], o = Math.abs(dx * r.n[0] + dy * r.n[1]);
      if (t >= -0.6 && t <= r.L + 0.6 && o <= r.half + 0.05) {
        const median = r.blvd && o < r.median && t > 6 && t < r.L - 3;
        if (!median) {
          if (o <= r.roadHalf) return "road";
          best = "walk";
        }
      }
      for (const cd of r.s.culdesacs || []) {
        const d = Math.hypot(x - cd.center[0], y - cd.center[1]);
        if (d <= cd.r - r.walk) return "road";
        if (d <= cd.r) best = "walk";
      }
    }
    if (!best && highway && pointInPolygon([x, y], highway)) return "road";
    return best;
  }
  /** Lane spawn in front of a point (the lot's frontage): {x, y, h} with h the heading. */
  function spawn(p) {
    let pick = null;
    for (const r of roads) {
      const dx = p[0] - r.c0[0], dy = p[1] - r.c0[1];
      const t = dx * r.u[0] + dy * r.u[1], o = dx * r.n[0] + dy * r.n[1];
      const out = Math.max(0, -t, t - r.L);
      const score = out * 3 + Math.max(0, Math.abs(o) - r.half);
      if (!pick || score < pick.score) pick = { r, t, o, score };
    }
    if (!pick) return null;
    const { r, o } = pick;
    const t = Math.min(Math.max(pick.t, Math.min(9, r.L / 2)), Math.max(r.L - 9, r.L / 2));
    // keep right: the lot's side of the street is on the right of the heading, unless the
    // street ends just ahead that way (then start in the other lane, facing the open road)
    let side = o >= 0 ? 1 : -1;
    const ahead = side > 0 ? t : r.L - t, behind = r.L - ahead;
    if (ahead < 30 && behind > ahead) side = -side;
    const lane = side * (r.median + (r.roadHalf - r.median) / 2);
    const h = Math.atan2(r.u[1], r.u[0]) + (side > 0 ? Math.PI : 0);
    return { x: r.c0[0] + r.u[0] * t + r.n[0] * lane, y: r.c0[1] + r.u[1] * t + r.n[1] * lane, h };
  }
  return {
    drivable: (x, y) => where(x, y) !== null,
    surface: (x, y) => (where(x, y) === "walk" ? 0.15 : 0.03),
    where,
    spawn,
    posts,
  };
}

// car size (metres) and handling
const HALF_W = 0.9, FRONT = 2.2, REAR = 2.2, WHEELBASE = 2.6;
const MAX_V = 16, MAX_REV = 5, ACCEL = 4.2, BRAKE = 9, REV_ACCEL = 3;
const MAX_STEER = 0.6;

/**
 * createCar(THREE, kit, map, start) → {object, state, input, update(dt), forward, dispose()}
 * object: a three.js group placed by update(). input: {throttle −1..1, steer −1..1, brake}.
 * Positive steer turns left. Backing into the brake pedal from a stop reverses.
 */
export function createCar(THREE, kit, map, start, { color = 0xb0362b } = {}) {
  const { object, wheels, dispose } = carModel(THREE, kit, color);
  const state = { x: start.x, y: start.y, h: start.h, v: 0, steer: 0, z: map.surface(start.x, start.y), spin: 0, bumped: 0 };
  const input = { throttle: 0, steer: 0, brake: false };
  const cs = { x: 0, y: 0 };

  /** Does the car fit at (x, y) heading h? Corners and mid-sides on the street, no posts. */
  function fits(x, y, h) {
    const c = Math.cos(h), s = Math.sin(h);
    for (const [f, l] of [[FRONT, HALF_W], [FRONT, -HALF_W], [-REAR, HALF_W], [-REAR, -HALF_W], [0, HALF_W], [0, -HALF_W], [FRONT, 0], [-REAR, 0]]) {
      if (!map.drivable(x + c * f - s * l, y + s * f + c * l)) return false;
    }
    for (const [px, py] of map.posts) {
      const dx = px - x, dy = py - y;
      if (dx * dx + dy * dy > 16) continue;
      const f = dx * c + dy * s, l = -dx * s + dy * c;
      if (f > -REAR - 0.2 && f < FRONT + 0.2 && Math.abs(l) < HALF_W + 0.2) return false;
    }
    if (obstacle && obstacle(x, y, h, state)) return false; // state: where the car is now
    return true;
  }
  let obstacle = null; // optional extra blocker (other cars), set by the traffic

  function step(dt) {
    const v0 = state.v;
    // steering: less lock at speed, eased toward the input
    const lock = MAX_STEER / (1 + Math.abs(state.v) / 9);
    const target = input.steer * lock;
    const rate = 2.6 * dt;
    state.steer += Math.max(-rate, Math.min(rate, target - state.steer));
    if (!input.steer && Math.abs(state.steer) < 0.004) state.steer = 0;
    // pedals
    let v = state.v;
    const th = input.throttle;
    if (input.brake) v -= Math.sign(v) * Math.min(Math.abs(v), BRAKE * 1.3 * dt);
    else if (th > 0) {
      if (v < -0.1) v = Math.min(0, v + BRAKE * th * dt);
      else v = Math.min(MAX_V, v + ACCEL * th * (1 - (v / MAX_V) ** 2 * 0.6) * dt);
    } else if (th < 0) {
      if (v > 0.1) v = Math.max(0, v + BRAKE * th * dt);
      else v = Math.max(-MAX_REV, v + REV_ACCEL * th * dt);
    } else {
      v -= Math.sign(v) * Math.min(Math.abs(v), (0.9 + 0.012 * v * v) * dt); // rolling + air drag
    }
    state.v = v;
    if (Math.abs(v) < 1e-3 && !th) { state.v = 0; return v0 !== 0; }
    // move (bicycle model about the rear axle midpoint, close enough at these speeds)
    const h1 = state.h + (v / WHEELBASE) * Math.tan(state.steer) * dt;
    const hm = (state.h + h1) / 2;
    const nx = state.x + Math.cos(hm) * v * dt, ny = state.y + Math.sin(hm) * v * dt;
    if (fits(nx, ny, h1)) { state.x = nx; state.y = ny; state.h = h1; }
    else if (fits(nx, state.y, state.h)) { state.x = nx; state.v *= 0.9; }
    else if (fits(state.x, ny, state.h)) { state.y = ny; state.v *= 0.9; }
    else {
      // hit: stop with a small push back
      state.v = Math.abs(v) > 2 ? -Math.sign(v) * 0.6 : 0;
      state.bumped = performance.now();
    }
    state.spin += (state.v * dt) / 0.33;
    return true;
  }

  /** Advance dt seconds; returns true when the car moved. */
  function update(dt) {
    dt = Math.min(dt, 0.1);
    const n = Math.max(1, Math.ceil(dt / 0.02));
    let moved = false;
    for (let i = 0; i < n; i++) moved = step(dt / n) || moved;
    const z = map.surface(state.x, state.y);
    if (Math.abs(z - state.z) > 1e-3) { state.z += (z - state.z) * Math.min(1, dt * 10); moved = true; }
    if (moved || state.steer) place();
    return moved;
  }

  function place() {
    object.position.set(state.x, state.z, -state.y);
    object.rotation.y = state.h - Math.PI / 2; // the model's nose is local −z
    for (const w of wheels) {
      w.rotation.set(0, 0, 0);
      if (w.userData.front) w.rotation.y = state.steer;
      w.children[0].rotation.x = -state.spin;
    }
  }
  place();

  return {
    object, state, input,
    update, fits,
    set obstacle(fn) { obstacle = fn; },
    /** Unit vector the car faces, three.js axes. */
    forward(out = new THREE.Vector3()) { return out.set(Math.cos(state.h), 0, -Math.sin(state.h)); },
    get speedKmh() { return Math.abs(state.v) * 3.6; },
    dispose,
  };
}

/** The car: body boxes merged per material, four wheels that steer and spin. */
export function carModel(THREE, kit, color) {
  const B = new Builder(THREE, kit, {});
  const w = HALF_W * 2 - 0.04, x0 = -w / 2, x1 = w / 2, z0 = -FRONT, L = FRONT + REAR, y = 0.02;
  // nose toward −z
  B.box("carBody", x0, y + 0.3, z0 + 0.05, x1, y + 0.62, z0 + 1.1); // bonnet front
  B.box("carBody", x0, y + 0.3, z0 + 1.1, x1, y + 0.86, z0 + L - 0.05); // body
  B.box("carBody", x0 + 0.1, y + 0.62, z0 + 0.25, x1 - 0.1, y + 0.8, z0 + 1.1); // bonnet slope
  B.box("carBody", x0 + 0.12, y + 0.86, z0 + 1.55, x1 - 0.12, y + 1.4, z0 + 3.55); // cabin
  B.box("carGlass", x0 + 0.1, y + 0.9, z0 + 1.5, x1 - 0.1, y + 1.33, z0 + 3.6); // windows
  B.box("tyre", x0 - 0.02, y + 0.22, z0 - 0.02, x1 + 0.02, y + 0.42, z0 + 0.22); // bumpers
  B.box("tyre", x0 - 0.02, y + 0.22, z0 + L - 0.22, x1 + 0.02, y + 0.42, z0 + L + 0.02);
  const object = B.bake();
  object.name = "my-car";
  const own = [];
  for (const m of object.children) {
    if (m.name.endsWith("|carBody")) {
      const mat = m.material.clone();
      mat.color.setHex(color);
      m.material = mat;
      own.push(mat);
    }
  }
  // lights
  const glow = (c) => { const m = new THREE.MeshBasicMaterial({ color: c }); own.push(m); return m; };
  const head = glow(0xfff4d6), tail = glow(0xd2241b);
  const lamp = new THREE.BoxGeometry(0.34, 0.12, 0.04);
  own.push(lamp);
  for (const s of [-1, 1]) {
    const hl = new THREE.Mesh(lamp, head);
    hl.position.set(s * (w / 2 - 0.25), y + 0.52, z0 + 0.03);
    const tl = new THREE.Mesh(lamp, tail);
    tl.position.set(s * (w / 2 - 0.25), y + 0.62, z0 + L - 0.03);
    object.add(hl, tl);
  }
  // wheels: a pivot per wheel (steers) holding the tyre (spins about x)
  const tyreGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 14).rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.25, 8).rotateZ(Math.PI / 2);
  own.push(tyreGeo, hubGeo);
  const hubMat = kit.get("metal");
  const wheels = [];
  for (const [zz, front] of [[z0 + 0.8, true], [z0 + L - 0.8, false]]) {
    for (const xx of [x0 + 0.08, x1 - 0.08]) {
      const pivot = new THREE.Group();
      pivot.position.set(xx, y + 0.33, zz);
      pivot.userData.front = front;
      const tyre = new THREE.Mesh(tyreGeo, kit.get("tyre"));
      tyre.castShadow = true;
      tyre.add(new THREE.Mesh(hubGeo, hubMat));
      pivot.add(tyre);
      object.add(pivot);
      wheels.push(pivot);
    }
  }
  function dispose() {
    object.removeFromParent();
    for (const m of object.children) if (m.isMesh && m.name.includes("|")) m.geometry.dispose();
    for (const o of own) o.dispose();
  }
  return { object, wheels, dispose };
}
