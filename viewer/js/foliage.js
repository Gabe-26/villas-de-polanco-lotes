// Realistic foliage for the hq tier: coconut palms, broadleaf trees and shrubs built from
// alpha-cut leaf cards with painted leaves and bark. (The photographic tree models run to
// millions of triangles; cards are how real-time scenes do foliage.) Each plant is a few
// geometries, each drawn as one InstancedMesh per material.

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return [c, c.getContext("2d")];
}

const hsl = (h, s, l, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;

/** A palm frond seen flat: rachis along x (base left → tip right), leaflets both sides. */
function frondCanvas() {
  const [c, g] = canvas(512, 256);
  const r = rng(7);
  const mid = 128;
  for (let i = 0; i < 70; i++) {
    const t = 0.04 + (i / 70) * 0.94;
    const x = t * 500 + 6;
    const len = (1 - Math.pow(t, 1.6)) * 104 + 18;
    for (const side of [-1, 1]) {
      const ang = side * (0.95 + r() * 0.2) - 0.55 * side * t;
      const ex = x + Math.cos(ang - side * 1.05) * len * 0.55, ey = mid + Math.sin(ang) * len;
      const w = 3.2 * (1 - t * 0.5);
      const grd = g.createLinearGradient(x, mid, ex, ey);
      const h0 = 76 + r() * 18, l0 = 30 + r() * 9;
      grd.addColorStop(0, hsl(h0, 48, l0));
      grd.addColorStop(1, hsl(h0 + 6, 52, l0 + 12 + r() * 6));
      g.fillStyle = grd;
      g.beginPath();
      g.moveTo(x - w, mid);
      g.quadraticCurveTo((x + ex) / 2 - side * 3, (mid + ey) / 2, ex, ey);
      g.quadraticCurveTo((x + ex) / 2 + side * 3, (mid + ey) / 2, x + w, mid);
      g.fill();
    }
  }
  g.strokeStyle = hsl(52, 40, 52);
  g.lineWidth = 4;
  g.beginPath(); g.moveTo(0, mid); g.lineTo(506, mid); g.stroke();
  return c;
}

/** A cluster of leaves on transparency (tree crowns and shrubs). bloom adds flowers. */
function leavesCanvas(seed, bloom = false) {
  const [c, g] = canvas(512, 512);
  const r = rng(seed);
  const leaf = (x, y, len, ang, fill) => {
    g.save(); g.translate(x, y); g.rotate(ang);
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(len * 0.5, -len * 0.32, len, 0);
    g.quadraticCurveTo(len * 0.5, len * 0.32, 0, 0);
    g.fill();
    g.restore();
  };
  for (let i = 0; i < 1500; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 232 * (0.75 + 0.25 * Math.sin(a * 3 + seed));
    const x = 256 + Math.cos(a) * d, y = 256 + Math.sin(a) * d;
    const edge = d / 232;
    const h = 86 + r() * 28, s = 42 + r() * 22, l = 26 + r() * 16 - (1 - edge) * 6 + (y < 256 ? 8 : 0);
    leaf(x, y, 16 + r() * 16, r() * Math.PI * 2, hsl(h, s, l));
  }
  if (bloom) {
    for (let i = 0; i < 700; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 225;
      const x = 256 + Math.cos(a) * d, y = 256 + Math.sin(a) * d;
      g.fillStyle = hsl(318 + r() * 22, 62 + r() * 20, 48 + r() * 16);
      g.beginPath(); g.arc(x, y, 3 + r() * 4, 0, Math.PI * 2); g.fill();
    }
  }
  return c;
}

function barkCanvas(palm) {
  const [c, g] = canvas(128, 512);
  const r = rng(palm ? 3 : 5);
  g.fillStyle = palm ? hsl(32, 14, 46) : hsl(26, 18, 30);
  g.fillRect(0, 0, 128, 512);
  if (palm) {
    for (let y = 0; y < 512; y += 9 + r() * 5) {
      g.fillStyle = hsl(30, 12, 30 + r() * 10, 0.8);
      g.fillRect(0, y, 128, 2 + r() * 2);
      g.fillStyle = hsl(36, 14, 58 + r() * 8, 0.5);
      g.fillRect(0, y + 3, 128, 2);
    }
  } else {
    for (let i = 0; i < 90; i++) {
      const x = r() * 128;
      g.strokeStyle = hsl(24, 16, 14 + r() * 10, 0.75);
      g.lineWidth = 1 + r() * 3;
      g.beginPath(); g.moveTo(x, 0);
      for (let y = 0; y <= 512; y += 32) g.lineTo(x + Math.sin(y * 0.03 + i) * 4, y);
      g.stroke();
    }
  }
  return c;
}

/** Materials (and their canvas textures) for foliage. dispose() frees both. */
export function foliageKit(THREE, anisotropy = 4) {
  const tex = (cv, srgb = true, wrap = false) => {
    const t = new THREE.CanvasTexture(cv);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = anisotropy;
    return t;
  };
  const T = {
    frond: tex(frondCanvas()),
    leaves: tex(leavesCanvas(11)),
    leaves2: tex(leavesCanvas(23)),
    bloom: tex(leavesCanvas(31, true)),
    palmBark: tex(barkCanvas(true), true, true),
    bark: tex(barkCanvas(false), true, true),
  };
  const card = (map) => new THREE.MeshStandardMaterial({
    map, alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.82, metalness: 0, envMapIntensity: 0.8,
  });
  const mats = {
    frond: card(T.frond),
    leaves: card(T.leaves),
    leaves2: card(T.leaves2),
    bloom: card(T.bloom),
    palmBark: new THREE.MeshStandardMaterial({ map: T.palmBark, roughness: 0.95 }),
    bark: new THREE.MeshStandardMaterial({ map: T.bark, roughness: 0.95 }),
    nuts: new THREE.MeshStandardMaterial({ color: 0x6b6a2a, roughness: 0.6 }),
  };
  return {
    mats,
    dispose() {
      for (const m of Object.values(mats)) m.dispose();
      for (const t of Object.values(T)) t.dispose();
    },
  };
}

// --- geometry ------------------------------------------------------------------------

function fromArrays(THREE, pos, uv, nor) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  if (nor) g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  else g.computeVertexNormals();
  return g;
}

/** Leaf cards scattered in an ellipsoid; normals point out of the crown for soft light. */
function crownCards(THREE, { n, cx = 0, cy, cz = 0, rx, ry, rz, size, seed }) {
  const r = rng(seed);
  const pos = [], uv = [], nor = [];
  const v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), nn = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    // points biased to the shell so the crown reads full, not hollow
    const u = r() * 2 - 1, th = r() * Math.PI * 2, k = 0.55 + 0.45 * Math.cbrt(r());
    const s = Math.sqrt(1 - u * u);
    const px = cx + Math.cos(th) * s * rx * k, py = cy + u * ry * k, pz = cz + Math.sin(th) * s * rz * k;
    // card faces mostly outward (radial) with some jitter: no edge-on slabs
    v.set(px - cx + (r() - 0.5) * rx, (py - cy) * 0.6 + (r() - 0.3) * ry, pz - cz + (r() - 0.5) * rz).normalize();
    a.set(0, 1, 0).cross(v); if (a.lengthSq() < 1e-4) a.set(1, 0, 0); a.normalize();
    b.copy(v).cross(a).normalize();
    const h = size * (0.75 + r() * 0.5) / 2;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const P = corners.map(([i0, j0]) => [px + (a.x * i0 + b.x * j0) * h, py + (a.y * i0 + b.y * j0) * h, pz + (a.z * i0 + b.z * j0) * h]);
    const U = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (const idx of [0, 1, 2, 0, 2, 3]) {
      pos.push(...P[idx]); uv.push(...U[idx]);
      nn.set(P[idx][0] - cx, (P[idx][1] - cy) * 0.7 + ry * 0.3, P[idx][2] - cz).normalize();
      nor.push(nn.x, nn.y, nn.z);
    }
  }
  return fromArrays(THREE, pos, uv, nor);
}

function trunkGeo(THREE, h, r0, r1, bend, radial = 10) {
  const g = new THREE.CylinderGeometry(r1, r0, h, radial, 10, true);
  g.translate(0, h / 2, 0);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    p.setX(i, p.getX(i) + bend * y * y);
    uv.setXY(i, uv.getX(i) * 2, y / 1.6);
  }
  g.computeVertexNormals();
  return g;
}

/** Coconut palm (~7.5 m): {trunk, crown, nuts}; trunk top at (bend·H², H). */
export function palmParts(THREE) {
  const H = 7.4, bend = 0.026;
  const trunk = trunkGeo(THREE, H, 0.2, 0.14, bend);
  const top = [bend * H * H, H - 0.1, 0];
  const r = rng(41);
  const pos = [], uv = [];
  const fronds = 16;
  for (let f = 0; f < fronds; f++) {
    const young = f >= 12;
    const a = (f / (young ? 4 : 12)) * Math.PI * 2 + r() * 0.35 + (young ? 0.4 : 0);
    const dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;
    const len = young ? 2.4 + r() * 0.5 : 3.6 + r() * 0.9;
    const lift = young ? 1.8 : 0.8 + r() * 0.7, droop = young ? 0.9 : 2.6 + r() * 0.8;
    const seg = 9, W = 0.95;
    const rows = [];
    for (let s = 0; s <= seg; s++) {
      const t = s / seg;
      const cx = top[0] + dx * len * t, cy = top[1] + lift * t - droop * t * t, cz = top[2] + dz * len * t;
      const w = W * Math.min(1, t * 6) * (1 - t * 0.35);
      const fold = 0.32 * w; // leaflets hang down from the rachis in a V
      rows.push([[cx - px * w, cy - fold, cz - pz * w], [cx, cy, cz], [cx + px * w, cy - fold, cz + pz * w]]);
    }
    for (let s = 0; s < seg; s++) {
      const [l0, m0, r0] = rows[s], [l1, m1, r1] = rows[s + 1];
      const t0 = s / seg, t1 = (s + 1) / seg;
      const quad = (A, B, C, D, va, vb) => {
        pos.push(...A, ...B, ...C, ...A, ...C, ...D);
        uv.push(t0, va, t1, va, t1, vb, t0, va, t1, vb, t0, vb);
      };
      quad(l0, l1, m1, m0, 0, 0.5);
      quad(m0, m1, r1, r0, 0.5, 1);
    }
  }
  const crown = fromArrays(THREE, pos, uv);
  const nuts = new THREE.IcosahedronGeometry(0.16, 1);
  const parts = [];
  for (let i = 0; i < 7; i++) {
    const g = nuts.clone();
    const a = i * 0.9;
    g.translate(top[0] + Math.cos(a) * 0.22, top[1] - 0.35 - (i % 3) * 0.12, Math.sin(a) * 0.22);
    parts.push(g);
  }
  nuts.dispose();
  return { trunk, crown, nuts: parts };
}

/** Broadleaf shade tree (~5 m): {trunk, crown}. */
export function treeParts(THREE, seed = 1) {
  const trunk = trunkGeo(THREE, 2.9, 0.2, 0.12, 0.0, 8);
  const crown = crownCards(THREE, { n: 44, cy: 3.9, rx: 2.3, ry: 1.6, rz: 2.3, size: 1.8, seed });
  return { trunk, crown };
}

/** Garden shrub (~1 m). */
export function shrubParts(THREE, seed = 3) {
  return { crown: crownCards(THREE, { n: 16, cy: 0.48, rx: 0.6, ry: 0.42, rz: 0.6, size: 0.7, seed }) };
}
