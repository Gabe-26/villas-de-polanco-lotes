// First-person walk-through: a body 1.7 m tall that walks on whatever is underneath
// (lawn, porch steps, floors, Pacífico's stairs) and is stopped by walls, glass,
// furniture and closed doors. Collision uses a BVH of the scene (three-mesh-bvh, MIT):
// a capsule from knee to head is pushed out of triangles, and a ray down finds the floor,
// so steps up to 45 cm are climbed without jumping.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { MeshBVH } from "three-mesh-bvh";

const EYE = 1.6, KNEE = 0.45, HEAD = 1.75, R = 0.27;
const STEP = 0.48, GRAVITY = -14, WALK = 1.45, RUN = 3.2;

/** World-space, position-only geometry of everything solid under `roots`. */
function colliderGeometry(roots) {
  const parts = [];
  for (const root of roots) {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || !o.visible || o.userData.door || o.name === "sky") return;
      const src = o.geometry;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", src.attributes.position.clone());
      if (src.index) g.setIndex(src.index.clone());
      g.applyMatrix4(o.matrixWorld);
      parts.push(g.index ? g.toNonIndexed() : g);
    });
  }
  const geo = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return geo;
}

/**
 * createWalker({roots, doors, start, yaw}) → walker. roots: objects to collide with;
 * doors: [{pivot, mesh, base, open, angle, width, centre}] (house doors, world transform
 * via doorParent). The walker owns the camera pose while active.
 */
export function createWalker({ roots, doors = [], doorParent = null, start, yaw = 0, bounds = null }) {
  const geo = colliderGeometry(roots);
  const bvh = new MeshBVH(geo);
  const pos = start.clone(); // feet
  const vel = new THREE.Vector3();
  let pitch = -0.04, heading = yaw, grounded = false;
  const move = new THREE.Vector2(); // x: strafe right, y: forward (−1…1)
  let running = false;
  const doorAnims = new Set();

  const seg = new THREE.Line3(), box = new THREE.Box3();
  const tp = new THREE.Vector3(), cp = new THREE.Vector3(), push = new THREE.Vector3();
  const ray = new THREE.Ray(), down = new THREE.Vector3(0, -1, 0);
  const tmpM = new THREE.Matrix4(), rotY = new THREE.Matrix4();
  // a leaf's pose: swung by `a` radians, or (sliding doors) moved `a` metres along the wall
  const leaf = (d, a) => (d.slide ? rotY.makeTranslation(a, 0, 0) : rotY.makeRotationY(a));

  // closed doors block as a thin segment in XZ (their current leaf line)
  function doorWorld(d) {
    const parentM = doorParent ? doorParent.matrixWorld : new THREE.Matrix4();
    tmpM.copy(parentM).multiply(d.base).multiply(leaf(d, d.angle));
    const hinge = new THREE.Vector3().setFromMatrixPosition(tmpM);
    // the leaf runs along local +x (left-hinged) or −x (right-hinged) from the hinge
    if (!d.mesh.geometry.boundingBox) d.mesh.geometry.computeBoundingBox();
    const bb = d.mesh.geometry.boundingBox;
    const sx = bb.max.x > 0.05 ? bb.max.x : bb.min.x;
    const end = new THREE.Vector3(sx, 0, 0).applyMatrix4(tmpM);
    return { a: hinge, b: end, y0: hinge.y, y1: hinge.y + bb.max.y };
  }

  function collideDoors() {
    for (const d of doors) {
      if (!d.mesh.visible) continue;
      const { a, b, y0, y1 } = doorWorld(d);
      if (pos.y + HEAD < y0 || pos.y + KNEE > y1) continue;
      // closest point on the leaf segment (XZ) to the body
      const abx = b.x - a.x, abz = b.z - a.z;
      const L2 = abx * abx + abz * abz || 1;
      const k = Math.max(0, Math.min(1, ((pos.x - a.x) * abx + (pos.z - a.z) * abz) / L2));
      const qx = a.x + abx * k, qz = a.z + abz * k;
      const dx = pos.x - qx, dz = pos.z - qz, dist = Math.hypot(dx, dz);
      const min = R + 0.04;
      if (dist < min) {
        const nx = dist > 1e-5 ? dx / dist : -abz / Math.sqrt(L2), nz = dist > 1e-5 ? dz / dist : abx / Math.sqrt(L2);
        pos.x = qx + nx * min; pos.z = qz + nz * min;
      }
    }
  }

  function collideWalls() {
    // capsule from knee to head; push out horizontally only (floors are the ray's job)
    seg.start.set(pos.x, pos.y + KNEE + R, pos.z);
    seg.end.set(pos.x, pos.y + HEAD - R, pos.z);
    box.makeEmpty().expandByPoint(seg.start).expandByPoint(seg.end);
    box.min.addScalar(-R); box.max.addScalar(R);
    for (let iter = 0; iter < 2; iter++) {
      bvh.shapecast({
        intersectsBounds: (b) => b.intersectsBox(box),
        intersectsTriangle: (tri) => {
          const dist = tri.closestPointToSegment(seg, tp, cp);
          if (dist < R) {
            push.subVectors(cp, tp); push.y = 0;
            const len = push.length();
            if (len < 1e-6) return;
            push.multiplyScalar((R - dist) / len);
            seg.start.add(push); seg.end.add(push);
          }
        },
      });
    }
    pos.x = seg.start.x; pos.z = seg.start.z;
  }

  /** Highest floor under the body within one step up; null when nothing is below. */
  function floorBelow() {
    let best = null;
    for (const [ox, oz] of [[0, 0], [0.12, 0], [-0.12, 0], [0, 0.12], [0, -0.12]]) {
      ray.origin.set(pos.x + ox, pos.y + STEP, pos.z + oz);
      ray.direction.copy(down);
      const hit = bvh.raycastFirst(ray, THREE.DoubleSide);
      if (hit && (best === null || hit.point.y > best)) best = hit.point.y;
    }
    return best;
  }

  function update(dt) {
    dt = Math.min(dt, 0.05);
    let changed = false;
    // walk
    if (move.lengthSq() > 1e-4) {
      const speed = running ? RUN : WALK;
      const fx = -Math.sin(heading), fz = -Math.cos(heading);
      const rx = Math.cos(heading), rz = -Math.sin(heading);
      const m = Math.min(1, move.length());
      const mx = move.x / (move.length() || 1) * m, my = move.y / (move.length() || 1) * m;
      pos.x += (fx * my + rx * mx) * speed * dt;
      pos.z += (fz * my + rz * mx) * speed * dt;
      changed = true;
    }
    // gravity and floor
    const fl = floorBelow();
    if (fl !== null && fl >= pos.y - 0.05 - (grounded ? STEP : 0)) {
      if (Math.abs(fl - pos.y) > 1e-4) changed = true;
      // smooth the climb a little so stairs don't jolt
      pos.y = fl > pos.y ? pos.y + Math.min(fl - pos.y, 6 * dt + 0.02) : fl;
      vel.y = 0; grounded = true;
    } else {
      vel.y += GRAVITY * dt;
      pos.y += vel.y * dt;
      if (fl !== null && pos.y < fl) { pos.y = fl; vel.y = 0; grounded = true; } else grounded = false;
      changed = true;
    }
    collideWalls();
    collideDoors();
    if (bounds) {
      const dx = pos.x - bounds.x, dz = pos.z - bounds.z, d = Math.hypot(dx, dz);
      if (d > bounds.r) { pos.x = bounds.x + (dx / d) * bounds.r; pos.z = bounds.z + (dz / d) * bounds.r; }
    }
    if (pos.y < -5) { pos.copy(start); vel.set(0, 0, 0); }
    // doors swinging
    for (const a of [...doorAnims]) {
      a.t = Math.min(1, a.t + dt / 0.65);
      const k = a.t < 0.5 ? 2 * a.t * a.t : 1 - Math.pow(-2 * a.t + 2, 2) / 2;
      a.d.angle = a.from + (a.to - a.from) * k;
      a.d.pivot.matrix.copy(a.d.base).multiply(leaf(a.d, a.d.angle));
      a.d.pivot.matrixWorldNeedsUpdate = true;
      if (a.t >= 1) doorAnims.delete(a);
      changed = true;
    }
    return changed || !grounded;
  }

  function applyCamera(camera) {
    camera.position.set(pos.x, pos.y + EYE, pos.z);
    camera.rotation.set(pitch, heading, 0, "YXZ");
    camera.updateMatrixWorld();
  }

  /** The door the walker faces within reach (≤ 2.6 m, roughly in front), or null. */
  function doorAhead() {
    let best = null, bestD = 2.6;
    const fx = -Math.sin(heading), fz = -Math.cos(heading);
    const eye = new THREE.Vector3(pos.x, pos.y + EYE, pos.z);
    for (const d of doors) {
      if (!d.mesh.visible) continue;
      const c = d.centre.clone();
      if (doorParent) c.applyMatrix4(doorParent.matrixWorld);
      const dx = c.x - eye.x, dz = c.z - eye.z, dist = Math.hypot(dx, dz);
      if (dist > bestD || Math.abs(c.y - eye.y) > 2.2) continue;
      if ((dx * fx + dz * fz) / (dist || 1) < 0.45) continue;
      best = d; bestD = dist;
    }
    return best;
  }

  function toggleDoor(d) {
    if (!d) return;
    for (const a of doorAnims) if (a.d === d) doorAnims.delete(a);
    const opening = Math.abs(d.angle) < Math.abs(d.open) / 2;
    // twin leaves of one doorway open together
    const twins = doors.filter((o) => o !== d && o.oid !== undefined && o.oid === d.oid);
    for (const x of [d, ...twins]) doorAnims.add({ d: x, from: x.angle, to: opening ? x.open : 0, t: 0 });
  }

  return {
    get position() { return pos; },
    get heading() { return heading; },
    get busy() { return doorAnims.size > 0 || !grounded || move.lengthSq() > 1e-4; },
    setMove(x, y) { move.set(x, y); },
    setRun(on) { running = !!on; },
    look(dx, dy) {
      heading -= dx;
      pitch = Math.max(-1.35, Math.min(1.35, pitch - dy));
    },
    update, applyCamera, doorAhead, toggleDoor,
    /** Is the door open (or opening)? */
    isOpen(d) { return Math.abs(d.angle) >= Math.abs(d.open) / 2; },
    dispose() {
      geo.dispose();
      for (const d of doors) {
        d.angle = d.initial || 0;
        d.pivot.matrix.copy(d.base).multiply(leaf(d, d.angle));
        d.pivot.matrixWorldNeedsUpdate = true;
      }
    },
  };
}
