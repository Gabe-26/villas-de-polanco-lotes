// Plane geometry in site metres (+x east, +y north), sun position, and hash routing.

const EPS = 1e-6;

export function polygonArea(pts) {
  let s = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % n];
    s += x1 * y2 - x2 * y1;
  }
  return Math.abs(s) / 2;
}

export function centroid(pts) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % n];
    const c = x1 * y2 - x2 * y1;
    a += c; cx += (x1 + x2) * c; cy += (y1 + y2) * c;
  }
  if (Math.abs(a) < EPS) {
    const n = pts.length;
    return [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

export function pointInPolygon([x, y], pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function distToSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const L = dx * dx + dy * dy;
  let t = L ? ((px - ax) * dx + (py - ay) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Distance from a point to a polygon's area (0 when inside). */
export function distToPolygon(p, pts) {
  if (pointInPolygon(p, pts)) return 0;
  let d = Infinity;
  for (let i = 0; i < pts.length; i++) d = Math.min(d, distToSegment(p, pts[i], pts[(i + 1) % pts.length]));
  return d;
}

export function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/**
 * Local frame of a lot: x along the street frontage, y into the lot (right-handed).
 * origin sits on the frontage line at the lot's smallest x, so the lot spans x ∈ [0, width]
 * and y ∈ [~0, depth].
 */
export function frontageFrame(lot) {
  const { a, b } = lot.frontage;
  let fx = b[0] - a[0], fy = b[1] - a[1];
  const fl = Math.hypot(fx, fy) || 1;
  fx /= fl; fy /= fl;
  // Inward normal: perpendicular to the frontage, pointing at the lot's centroid.
  let ix = -fy, iy = fx;
  const c = lot.centroid || centroid(lot.polygon);
  if ((c[0] - a[0]) * ix + (c[1] - a[1]) * iy < 0) { ix = -ix; iy = -iy; }
  // Along = inward rotated −90°, so along × inward = +1 (never a mirrored frame).
  const ux = iy, uy = -ix;
  let minX = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [px, py] of lot.polygon) {
    const x = (px - a[0]) * ux + (py - a[1]) * uy;
    const y = (px - a[0]) * ix + (py - a[1]) * iy;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  return {
    origin: [a[0] + ux * minX, a[1] + uy * minX],
    along: [ux, uy],
    inward: [ix, iy],
    width: maxX - minX,
    depth: maxY,
  };
}

export function toLocal(frame, [px, py]) {
  const dx = px - frame.origin[0], dy = py - frame.origin[1];
  return [dx * frame.along[0] + dy * frame.along[1], dx * frame.inward[0] + dy * frame.inward[1]];
}

export function toWorld(frame, [x, y]) {
  return [
    frame.origin[0] + x * frame.along[0] + y * frame.inward[0],
    frame.origin[1] + x * frame.along[1] + y * frame.inward[1],
  ];
}

/**
 * Rasterise a lot in its frame. A cell counts as inside when all four corners are inside
 * the polygon (or on its boundary).
 */
export function insideGrid(lot, frame, cell) {
  const local = lot.polygon.map((p) => toLocal(frame, p));
  let minY = 0;
  for (const p of local) minY = Math.min(minY, p[1]);
  const x0 = 0, y0 = minY;
  const h = cell || Math.max(0.25, Math.max(frame.width, frame.depth - minY) / 160);
  const nx = Math.max(1, Math.ceil(frame.width / h - 1e-9));
  const ny = Math.max(1, Math.ceil((frame.depth - minY) / h - 1e-9));
  const tol = 1e-4;
  const onEdge = (p) => {
    for (let i = 0; i < local.length; i++) {
      if (distToSegment(p, local[i], local[(i + 1) % local.length]) < tol) return true;
    }
    return false;
  };
  const vin = new Uint8Array((nx + 1) * (ny + 1));
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const p = [x0 + i * h, y0 + j * h];
      vin[j * (nx + 1) + i] = pointInPolygon(p, local) || onEdge(p) ? 1 : 0;
    }
  }
  const cells = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * (nx + 1) + i;
      cells[j * nx + i] = vin[k] & vin[k + 1] & vin[k + nx + 1] & vin[k + nx + 2];
    }
  }
  return { x0, y0, h, nx, ny, cells };
}

/** Largest-area rectangle aligned with the frame that fits inside the lot (local coords). */
export function largestRectInFrame(lot, frame) {
  const g = insideGrid(lot, frame);
  const heights = new Int32Array(g.nx);
  let best = { area: 0, i0: 0, i1: 0, j0: 0, j1: 0 };
  for (let j = 0; j < g.ny; j++) {
    for (let i = 0; i < g.nx; i++) heights[i] = g.cells[j * g.nx + i] ? heights[i] + 1 : 0;
    const stack = [];
    for (let i = 0; i <= g.nx; i++) {
      const hgt = i < g.nx ? heights[i] : 0;
      let start = i;
      while (stack.length && stack[stack.length - 1][1] >= hgt) {
        const [si, sh] = stack.pop();
        const area = sh * (i - si);
        if (area > best.area) best = { area, i0: si, i1: i, j0: j - sh + 1, j1: j + 1 };
        start = si;
      }
      stack.push([start, hgt]);
    }
  }
  return {
    x0: g.x0 + best.i0 * g.h, x1: g.x0 + best.i1 * g.h,
    y0: g.y0 + best.j0 * g.h, y1: g.y0 + best.j1 * g.h,
  };
}

/**
 * Sun azimuth (degrees clockwise from north) and elevation (degrees) for local solar time.
 * Default day 355 ≈ 21 December.
 */
export function sunPosition(latDeg, hour, dayOfYear = 355) {
  const rad = Math.PI / 180;
  const decl = -23.44 * Math.cos(((2 * Math.PI) / 365) * (dayOfYear + 10)) * rad;
  const lat = latDeg * rad;
  const H = 15 * (hour - 12) * rad;
  const sinEl = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(H);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat));
  return { az: ((az / rad + 180) % 360 + 360) % 360, el: el / rad };
}

/** "#lote-a-12" → {type:"lot", id:"a-12"}; "#comercial-l-7" → {type:"lot", id:"com-7"}. */
export function parseHash(h) {
  let s = String(h || "");
  try { s = decodeURIComponent(s); } catch { /* keep raw */ }
  s = s.trim().toLowerCase().replace(/^#/, "");
  let m = s.match(/^lote-([a-z])-0*(\d+)$/);
  if (m) return { type: "lot", id: `${m[1]}-${Number(m[2])}` };
  m = s.match(/^comercial-l-0*(\d+)$/);
  if (m) return { type: "lot", id: `com-${Number(m[1])}` };
  return { type: "none", id: null };
}

export function lotHash(lot) {
  return lot.kind === "commercial"
    ? `#comercial-l-${lot.number}`
    : `#lote-${String(lot.block).toLowerCase()}-${lot.number}`;
}
