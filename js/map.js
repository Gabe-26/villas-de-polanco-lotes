// SVG site plan with pan / pinch / wheel zoom and tap-to-select.
// Site metres: +x east, +y north. SVG user units are metres with y flipped (svgY = −y).
import { pointInPolygon, distToSegment, centroid } from "./geo.js";

const NS = "http://www.w3.org/2000/svg";
const TAP_SLOP = 6; // px of movement after which a press is a drag, not a tap
const K_MAX = 30; // px per metre

// Zoom thresholds (px per metre) for label layers.
const Z = { streets: 0.62, green: 0.75, lotnums: 1.45, blocksHide: 2.6, extra: 2.4 };

function el(name, attrs = {}, parent) {
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}

const f = (v) => Math.round(v * 100) / 100;
const sv = ([x, y]) => [x, -y];
function pathD(pts, close = true) {
  let d = "";
  pts.forEach((p, i) => { d += (i ? "L" : "M") + f(p[0]) + "," + f(-p[1]); });
  return close ? d + "Z" : d;
}

function bboxOf(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
}

/** Interior point far from the edges (coarse pole of inaccessibility). */
export function labelPoint(pts, n = 14) {
  const c = centroid(pts);
  const b = bboxOf(pts);
  const edgeDist = (p) => {
    let d = Infinity;
    for (let i = 0; i < pts.length; i++) d = Math.min(d, distToSegment(p, pts[i], pts[(i + 1) % pts.length]));
    return d;
  };
  let best = pointInPolygon(c, pts) ? c : null;
  let bestD = best ? edgeDist(c) : -1;
  for (let i = 1; i < n; i++) {
    for (let j = 1; j < n; j++) {
      const p = [b.x0 + ((b.x1 - b.x0) * i) / n, b.y0 + ((b.y1 - b.y0) * j) / n];
      if (!pointInPolygon(p, pts)) continue;
      // Prefer the centroid unless a point is clearly roomier.
      const d = edgeDist(p);
      if (d > bestD * 1.25) { best = p; bestD = d; }
    }
  }
  return best || c;
}

/** Offset an open polyline sideways by d metres (+ = left of travel direction). */
function offsetLine(pts, d) {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1;
    dx /= L; dy /= L;
    return [p[0] - dy * d, p[1] + dx * d];
  });
}

/** Longest straight piece of a polyline, oriented to read left→right (or bottom→top). */
function readableSegment(pts) {
  let best = [pts[0], pts[1]], bl = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (l > bl) { bl = l; best = [pts[i], pts[i + 1]]; }
  }
  let [a, b] = best;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  // Screen: x right, y down (svgY = −y). Read left→right; near-vertical reads bottom→top.
  if (Math.abs(dx) < Math.abs(dy) * 0.35 ? dy < 0 : dx < 0) [a, b] = [b, a];
  return { a, b, len: bl };
}

/**
 * Longest run of a polyline whose direction stays within maxTurnDeg of its first segment,
 * oriented to read left → right.
 */
function straightestRun(pts, maxTurnDeg) {
  const ang = (i) => Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]);
  let best = [0, 1], bestLen = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    let len = 0, j = i;
    while (j + 1 < pts.length) {
      let d = Math.abs(ang(j) - ang(i));
      if (d > Math.PI) d = 2 * Math.PI - d;
      if ((d * 180) / Math.PI > maxTurnDeg) break;
      len += Math.hypot(pts[j + 1][0] - pts[j][0], pts[j + 1][1] - pts[j][1]);
      j++;
    }
    if (len > bestLen) { bestLen = len; best = [i, j]; }
  }
  const run = pts.slice(best[0], best[1] + 1);
  const a = run[0], b = run[run.length - 1];
  return b[0] < a[0] ? run.reverse() : run;
}

export function createMap(svgEl, site, opts = {}) {
  const { onSelect = () => {}, label = (k) => k } = opts;
  const svg = svgEl;
  svg.setAttribute("xmlns", NS);
  svg.textContent = "";

  const reduceMotion = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const siteBox = bboxOf(site.perimeter);
  const metaBox = site.meta.bbox;

  // ---------- defs ----------
  const defs = el("defs", {}, svg);
  const hatch = el("pattern", { id: "hatch-zone", width: 3.2, height: 3.2, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, defs);
  el("rect", { width: 3.2, height: 3.2, class: "zone-bg" }, hatch);
  el("line", { x1: 0, y1: 0, x2: 0, y2: 3.2, class: "zone-line" }, hatch);
  const leaf = el("pattern", { id: "dots-eco", width: 5, height: 5, patternUnits: "userSpaceOnUse" }, defs);
  el("rect", { width: 5, height: 5, class: "eco-bg" }, leaf);
  el("circle", { cx: 1.25, cy: 1.25, r: 0.75, class: "eco-dot" }, leaf);
  el("circle", { cx: 3.75, cy: 3.75, r: 0.75, class: "eco-dot" }, leaf);
  const hatchLegend = el("pattern", { id: "hatch-legend", width: 4, height: 4, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, defs);
  el("rect", { width: 4, height: 4, class: "zone-bg" }, hatchLegend);
  el("line", { x1: 0, y1: 0, x2: 0, y2: 4, class: "zone-line zone-line--legend" }, hatchLegend);

  const world = el("g", { class: "world" }, svg);
  const layer = (cls) => el("g", { class: cls }, world);

  // ---------- context: land, highway, marginal road ----------
  const gCtx = layer("l-context");
  const pad = 3000;
  el("rect", {
    x: metaBox[0] - pad, y: -metaBox[3] - pad,
    width: metaBox[2] - metaBox[0] + 2 * pad, height: metaBox[3] - metaBox[1] + 2 * pad,
    class: "land",
  }, gCtx);

  const hw = site.highway;
  const hp = hw.polygon;
  const half = Math.floor(hp.length / 2);
  const hwNorth = hp.slice(0, half); // east → west
  const hwCenter = hwNorth.map((p, i) => {
    const q = hp[hp.length - 1 - i];
    return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  });

  // Ground between the site and the highway (marginal road and verges).
  const marg = site.streets.find((s) => /marginal/i.test(s.name));
  if (marg) {
    const sx0 = Math.min(...marg.centerline.map((p) => p[0])) - 12;
    const sx1 = Math.max(...marg.centerline.map((p) => p[0])) + 12;
    const outer = marg.centerline; // east → west along the site's south edge
    const north = hwNorth.filter((p) => p[0] >= sx0 && p[0] <= sx1).slice().reverse(); // west → east
    el("path", { d: pathD([...outer, ...north]), class: "verge" }, gCtx);
    const road = offsetLine(marg.centerline, 5.6);
    el("path", { d: pathD(road, false), class: "marginal-road" }, gCtx);
  }
  el("path", { d: pathD(hp), class: "highway" }, gCtx);
  el("path", { d: pathD(hwCenter, false), class: "highway-dash" }, gCtx);

  // ---------- site ground ----------
  const gSite = layer("l-site");
  el("path", { d: pathD(site.perimeter), class: "site-shadow site-shadow--wide" }, gSite);
  el("path", { d: pathD(site.perimeter), class: "site-shadow" }, gSite);
  el("path", { d: pathD(site.perimeter), class: "site" }, gSite);

  // ---------- green + social ----------
  const gGreen = layer("l-green");
  for (const g of site.green) {
    el("path", { d: pathD(g.polygon), class: `green green--${g.kind}` }, gGreen);
  }
  for (const s of site.social || []) el("path", { d: pathD(s.polygon), class: "social" }, gGreen);

  // ---------- protection zones + creeks ----------
  const gZones = layer("l-zones");
  for (const z of site.zones) el("path", { d: pathD(z.polygon), class: "zone" }, gZones);
  for (const c of site.creeks) el("path", { d: pathD(c, false), class: "creek" }, gZones);

  // ---------- streets ----------
  const gStreets = layer("l-streets");
  const kerb = el("g", { class: "street-kerb" }, gStreets);
  const fill = el("g", { class: "street-fill" }, gStreets);
  const roads = site.streets.filter((s) => s !== marg);
  for (const s of roads) {
    const shapes = [s.polygon, ...(s.culdesacs || []).map((c) => c.polygon)];
    for (const p of shapes) {
      el("path", { d: pathD(p) }, kerb);
      el("path", { d: pathD(p) }, fill);
    }
  }
  if (marg) el("path", { d: pathD(marg.polygon), class: "sidewalk" }, gStreets);

  // Boulevard: planted median with palms.
  const blvd = site.streets.find((s) => /boulevard/i.test(s.name));
  let entrance = null;
  if (blvd) {
    const [a, b] = blvd.centerline;
    entrance = a[1] < b[1] ? a : b;
    const far = entrance === a ? b : a;
    const L = Math.hypot(far[0] - entrance[0], far[1] - entrance[1]);
    const ux = (far[0] - entrance[0]) / L, uy = (far[1] - entrance[1]) / L;
    const m0 = [entrance[0] + ux * 6, entrance[1] + uy * 6];
    const m1 = [far[0] - ux * 3, far[1] - uy * 3];
    el("path", { d: pathD([m0, m1], false), class: "median" }, gStreets);
    const palms = el("g", { class: "palms" }, gStreets);
    for (let s = 12; s < L - 6; s += 13) {
      const [px, py] = sv([entrance[0] + ux * s, entrance[1] + uy * s]);
      const star = [];
      for (let i = 0; i < 12; i++) {
        const r = i % 2 ? 0.75 : 2.3;
        const ang = (i * Math.PI) / 6 + s;
        star.push(`${f(px + r * Math.cos(ang))},${f(py + r * Math.sin(ang))}`);
      }
      el("polygon", { points: star.join(" "), class: "palm" }, palms);
    }
  }

  // ---------- lots ----------
  const gLots = layer("l-lots");
  const lotEls = new Map();
  const lotInfo = new Map();
  const ent = entrance || [0, 0];
  for (const lot of site.lots) {
    const p = el("path", {
      d: pathD(lot.polygon),
      class: `lot lot--${lot.kind} lot--${lot.status}`,
      "data-id": lot.id,
    }, gLots);
    const dly = Math.min(900, Math.hypot(lot.centroid[0] - ent[0], lot.centroid[1] - ent[1]) * 1.6);
    p.style.setProperty("--d", `${Math.round(dly)}ms`);
    lotEls.set(lot.id, p);
    lotInfo.set(lot.id, { lot, box: bboxOf(lot.polygon), lp: labelPoint(lot.polygon, 10) });
  }

  // ---------- selection ----------
  const gSel = layer("l-sel");
  const selPath = el("path", { class: "sel", d: "" }, gSel);

  // ---------- labels ----------
  const gLabels = layer("l-labels");
  const gNums = el("g", { class: "lbl-nums" }, gLabels);
  const numEls = new Map();
  for (const { lot, lp } of lotInfo.values()) {
    const [x, y] = sv(lp);
    const t = el("text", { x: f(x), y: f(y), class: `num num--${lot.kind}` }, gNums);
    t.textContent = lot.kind === "commercial" ? `L-${lot.number}` : lot.number;
    numEls.set(lot.id, t);
  }

  const gStreetNames = el("g", { class: "lbl-streets" }, gLabels);
  const pathDefs = el("g", {}, defs);
  const relabelers = [];
  const streetLabel = (name, pts, idx, cls = "") => {
    const seg = readableSegment(pts);
    const id = `st-${idx}`;
    el("path", { id, d: pathD([seg.a, seg.b], false) }, pathDefs);
    const offsets = seg.len > 300 ? [["50%", ""], ["18%", " extra"], ["82%", " extra"]] : [["50%", ""]];
    for (const [off, extra] of offsets) {
      const t = el("text", { class: `street-name${extra}${cls}`, dy: "0.35em" }, gStreetNames);
      const tp = el("textPath", { href: `#${id}`, startOffset: off, "text-anchor": "middle" }, t);
      tp.textContent = name;
    }
  };
  roads.forEach((s, i) => streetLabel(s.name, s.centerline, i));
  if (marg) streetLabel(marg.name, offsetLine(marg.centerline, 5.6), "m", " street-name--ctx");

  // Highway name and directions.
  const gCtxLabels = el("g", { class: "lbl-ctx" }, gLabels);
  {
    // Highway name along its longest straight run near the middle.
    const run = straightestRun(hwCenter, 7);
    el("path", { id: "hw-path", d: pathD(run, false) }, pathDefs);
    const t = el("text", { class: "hw-name", dy: "0.35em" }, gCtxLabels);
    const tp = el("textPath", { href: "#hw-path", startOffset: "40%", "text-anchor": "middle" }, t);
    tp.textContent = hw.name;
  }
  const towardEls = [];
  for (const l of hw.labels || []) {
    // Orient along the nearest highway centre segment.
    let bi = 0, bd = Infinity;
    for (let i = 0; i + 1 < hwCenter.length; i++) {
      const d = distToSegment(l.at, hwCenter[i], hwCenter[i + 1]);
      if (d < bd) { bd = d; bi = i; }
    }
    const a = hwCenter[bi], b = hwCenter[bi + 1];
    let ang = (Math.atan2(-(b[1] - a[1]), b[0] - a[0]) * 180) / Math.PI;
    if (ang > 90) ang -= 180;
    if (ang < -90) ang += 180;
    const [x, y] = sv(l.at);
    const t = el("text", { x: f(x), y: f(y), class: "toward", transform: `rotate(${f(ang)} ${f(x)} ${f(y)})` }, gCtxLabels);
    const place = l.text.replace(/^hacia\s+/i, "");
    const west = l.at[0] < (siteBox.x0 + siteBox.x1) / 2;
    towardEls.push({ t, place, west });
  }

  // Entrance marker.
  let entranceText = null;
  if (entrance) {
    const [x, y] = sv(entrance);
    el("circle", { cx: f(x), cy: f(y), r: 5.5, class: "entrance-ring" }, gCtxLabels);
    entranceText = el("text", { x: f(x + 9), y: f(y + 1), class: "entrance-label" }, gCtxLabels);
  }

  // Block labels ("POLÍGONO C" → "Polígono C" / "Block C"), commercial zones.
  const gBlocks = el("g", { class: "lbl-blocks" }, gLabels);
  const blockEls = [];
  for (const l of site.labels || []) {
    const [x, y] = sv(l.at);
    const t = el("text", { x: f(x), y: f(y), class: "block-name" }, gBlocks);
    const m = l.text.match(/POL[ÍI]GONO\s+([A-Z])/i);
    blockEls.push({ t, block: m ? m[1].toUpperCase() : null, commercial: /COMERCIAL/i.test(l.text) });
  }

  // Green and social labels.
  const gGreenLbl = el("g", { class: "lbl-green" }, gLabels);
  const greenEls = [];
  const fmtArea = (a) => a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  for (const g of site.green) {
    const [x, y] = sv(labelPoint(g.polygon));
    const small = g.area_m2 < 5000 ? " green-name--small" : "";
    const t = el("text", { x: f(x), y: f(y), class: `green-name green-name--${g.kind}${small}` }, gGreenLbl);
    const n = (g.name.match(/(\d+)\s*$/) || [])[1] || "";
    const t1 = el("tspan", { x: f(x), dy: "-0.2em" }, t);
    const t2 = el("tspan", { x: f(x), dy: "1.2em", class: "green-area" }, t);
    t2.textContent = `${fmtArea(g.area_m2)} m²`;
    greenEls.push({ t1, kind: g.kind, n });
  }
  const socialEls = [];
  for (const s of site.social || []) {
    const [x, y] = sv(labelPoint(s.polygon));
    const t = el("text", { x: f(x), y: f(y), class: "green-name green-name--small social-name" }, gGreenLbl);
    const t1 = el("tspan", { x: f(x), dy: "-0.2em" }, t);
    const t2 = el("tspan", { x: f(x), dy: "1.2em", class: "green-area" }, t);
    t2.textContent = `${fmtArea(s.area_m2)} m²`;
    socialEls.push(t1);
  }

  function relabel() {
    for (const { t, block, commercial } of blockEls) {
      t.textContent = block ? label("blockName", { b: block }) : commercial ? label("commercialZone") : "";
    }
    for (const { t1, kind, n } of greenEls) {
      t1.textContent = label(kind === "ecologica" ? "greenEcologica" : "greenRecreativa", { n });
    }
    for (const t1 of socialEls) t1.textContent = label("social");
    for (const { t, place, west } of towardEls) {
      const txt = label("toward", { place });
      t.textContent = west ? `← ${txt}` : `${txt} →`;
    }
    if (entranceText) entranceText.textContent = label("entrance");
    svg.setAttribute("aria-label", label("mapLabel"));
  }
  relabel();

  // ---------- view state ----------
  let W = svg.clientWidth || 360, H = svg.clientHeight || 640;
  let insets = { top: 0, right: 0, bottom: 0, left: 0 };
  const view = { cx: 0, cy: 0, k: 1 };
  let kMin = 0.1;
  let raf = 0, anim = null;
  const flags = {};

  const visRect = () => ({
    x: insets.left, y: insets.top,
    w: Math.max(40, W - insets.left - insets.right),
    h: Math.max(40, H - insets.top - insets.bottom),
  });

  function fitK(box, frac = 1) {
    const v = visRect();
    return Math.min((v.w * frac) / (box.x1 - box.x0), (v.h * frac) / (box.y1 - box.y0));
  }

  function clampView() {
    view.k = Math.max(kMin, Math.min(K_MAX, view.k));
    view.cx = Math.max(siteBox.x0, Math.min(siteBox.x1, view.cx));
    view.cy = Math.max(-siteBox.y1, Math.min(-siteBox.y0, view.cy));
  }

  function apply() {
    raf = 0;
    clampView();
    const w = W / view.k, h = H / view.k;
    svg.setAttribute("viewBox", `${f(view.cx - w / 2)} ${f(view.cy - h / 2)} ${f(w)} ${f(h)}`);
    const mpp = 1 / view.k;
    if (flags.mpp !== mpp) {
      svg.style.setProperty("--mpp", String(mpp));
      flags.mpp = mpp;
    }
    const k = view.k;
    const set = (cls, on) => {
      if (flags[cls] !== on) { svg.classList.toggle(cls, on); flags[cls] = on; }
    };
    set("show-streets", k >= Z.streets);
    set("show-green", k >= Z.green);
    set("show-nums", k >= Z.lotnums);
    set("show-blocks", k < Z.blocksHide);
    set("show-extra", k >= Z.extra);
    if (opts.onView) opts.onView({ k, mpp });
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };

  // Screen point (relative to the svg) → svg user coords.
  const toSvg = (px, py) => [view.cx + (px - W / 2) / view.k, view.cy + (py - H / 2) / view.k];

  // Place svg point s at screen point (px,py) with zoom k.
  function pin(s, px, py, k) {
    view.k = k;
    view.cx = s[0] - (px - W / 2) / k;
    view.cy = s[1] - (py - H / 2) / k;
  }

  function zoomAt(px, py, factor) {
    stopAnim();
    const s = toSvg(px, py);
    const k = Math.max(kMin, Math.min(K_MAX, view.k * factor));
    pin(s, px, py, k);
    schedule();
  }

  function stopAnim() { if (anim) { cancelAnimationFrame(anim.id); anim = null; } }

  function animateTo(target, ms = 520) {
    stopAnim();
    if (reduceMotion() || ms <= 0) {
      Object.assign(view, target);
      schedule();
      return;
    }
    const from = { ...view };
    const t0 = performance.now();
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const step = (now) => {
      const t = Math.min(1, (now - t0) / ms);
      const e = ease(t);
      view.k = Math.exp(Math.log(from.k) + (Math.log(target.k) - Math.log(from.k)) * e);
      view.cx = from.cx + (target.cx - from.cx) * e;
      view.cy = from.cy + (target.cy - from.cy) * e;
      apply();
      if (t < 1) anim.id = requestAnimationFrame(step);
      else anim = null;
    };
    anim = { id: requestAnimationFrame(step) };
  }

  // Centre of the visible region, as an offset from the svg centre (px).
  const visCentreOffset = () => {
    const v = visRect();
    return [v.x + v.w / 2 - W / 2, v.y + v.h / 2 - H / 2];
  };

  function targetFor(box, k) {
    const [ox, oy] = visCentreOffset();
    const cx = (box.x0 + box.x1) / 2, cy = -(box.y0 + box.y1) / 2;
    return { k, cx: cx - ox / k, cy: cy - oy / k };
  }

  function fitAll(animate = true) {
    const k = fitK(siteBox, 0.94);
    kMin = Math.max(0.05, k * 0.7);
    const t = targetFor(siteBox, k);
    if (animate) animateTo(t); else { Object.assign(view, t); schedule(); }
  }

  function focus(id, { zoom = true } = {}) {
    const info = lotInfo.get(id);
    if (!info) return;
    const b = info.box;
    const size = Math.max(b.x1 - b.x0, b.y1 - b.y0);
    const v = visRect();
    let k = view.k;
    if (zoom) {
      // Close enough to read lot numbers, far enough to keep the neighbours in view.
      const want = Math.max(1.8, Math.min(2.8, (Math.min(v.w, v.h) * 0.2) / size));
      k = Math.max(view.k, want);
    }
    animateTo(targetFor(b, k));
  }

  /** Pan just enough to bring a lot fully into the visible region (no zoom change). */
  function reveal(id) {
    const info = lotInfo.get(id);
    if (!info) return;
    const v = visRect();
    const b = info.box;
    const m = 20;
    // Screen-space box of the lot (svg y is −north).
    const sx0 = (b.x0 - view.cx) * view.k + W / 2, sx1 = (b.x1 - view.cx) * view.k + W / 2;
    const sy0 = (-b.y1 - view.cy) * view.k + H / 2, sy1 = (-b.y0 - view.cy) * view.k + H / 2;
    const shift = (lo, hi, vlo, vhi) => {
      if (hi - lo > vhi - vlo - 2 * m) return (lo + hi) / 2 - (vlo + vhi) / 2; // too big: centre it
      if (lo < vlo + m) return lo - (vlo + m);
      if (hi > vhi - m) return hi - (vhi - m);
      return 0;
    };
    const dx = shift(sx0, sx1, v.x, v.x + v.w);
    const dy = shift(sy0, sy1, v.y, v.y + v.h);
    if (!dx && !dy) return;
    animateTo({ k: view.k, cx: view.cx + dx / view.k, cy: view.cy + dy / view.k }, 380);
  }

  let selected = null;
  function select(id) {
    if (selected) {
      lotEls.get(selected)?.classList.remove("is-selected");
      numEls.get(selected)?.classList.remove("is-selected");
    }
    selected = lotEls.has(id) ? id : null;
    if (selected) {
      const p = lotEls.get(selected);
      p.classList.add("is-selected");
      numEls.get(selected)?.classList.add("is-selected");
      selPath.setAttribute("d", p.getAttribute("d"));
      svg.classList.add("has-selection");
    } else {
      selPath.setAttribute("d", "");
      svg.classList.remove("has-selection");
    }
    return selected;
  }

  // ---------- input ----------
  const pointers = new Map();
  let gesture = null;
  let lastTap = null;

  const local = (e) => {
    const r = svg.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  function startGesture() {
    const pts = [...pointers.values()];
    if (pts.length === 1) {
      gesture = { type: "pan", sx: pts[0][0], sy: pts[0][1], cx: view.cx, cy: view.cy, moved: gesture ? gesture.moved : 0, multi: gesture ? gesture.multi : false };
    } else if (pts.length >= 2) {
      const [a, b] = pts;
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      gesture = { type: "pinch", d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, k0: view.k, anchor: toSvg(mid[0], mid[1]), moved: 99, multi: true };
    }
  }

  svg.addEventListener("pointerdown", (e) => {
    if (e.button !== undefined && e.button > 0) return;
    stopAnim();
    pointers.set(e.pointerId, local(e));
    try { svg.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (pointers.size === 1) gesture = null;
    startGesture();
  });

  svg.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, local(e));
    if (!gesture) return;
    const pts = [...pointers.values()];
    if (gesture.type === "pan" && pts.length === 1) {
      const dx = pts[0][0] - gesture.sx, dy = pts[0][1] - gesture.sy;
      gesture.moved = Math.max(gesture.moved, Math.hypot(dx, dy));
      if (gesture.moved > TAP_SLOP) {
        view.cx = gesture.cx - dx / view.k;
        view.cy = gesture.cy - dy / view.k;
        svg.classList.add("is-dragging");
        schedule();
      }
    } else if (gesture.type === "pinch" && pts.length >= 2) {
      const [a, b] = pts;
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const k = Math.max(kMin, Math.min(K_MAX, gesture.k0 * (d / gesture.d0)));
      pin(gesture.anchor, mid[0], mid[1], k);
      schedule();
    }
  });

  function endPointer(e, cancelled) {
    if (!pointers.has(e.pointerId)) return;
    const p = pointers.get(e.pointerId);
    pointers.delete(e.pointerId);
    const g = gesture;
    if (pointers.size > 0) { startGesture(); if (gesture) { gesture.moved = 99; gesture.multi = true; } return; }
    gesture = null;
    svg.classList.remove("is-dragging");
    if (cancelled || !g || g.multi || g.moved > TAP_SLOP) return;
    // A tap.
    const now = performance.now();
    if (lastTap && now - lastTap.t < 320 && Math.hypot(p[0] - lastTap.p[0], p[1] - lastTap.p[1]) < 30) {
      lastTap = null;
      zoomAt(p[0], p[1], 2);
      return;
    }
    lastTap = { t: now, p };
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const target = hit && hit.closest ? hit.closest("[data-id]") : null;
    if (target && svg.contains(target)) {
      const id = target.getAttribute("data-id");
      const info = lotInfo.get(id);
      if (info) onSelect(info.lot);
    }
  }
  svg.addEventListener("pointerup", (e) => endPointer(e, false));
  svg.addEventListener("pointercancel", (e) => endPointer(e, true));
  svg.addEventListener("lostpointercapture", (e) => { if (pointers.has(e.pointerId)) endPointer(e, true); });

  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const [px, py] = local(e);
    const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
    const factor = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0016));
    zoomAt(px, py, factor);
  }, { passive: false });

  svg.addEventListener("keydown", (e) => {
    const step = 80;
    const keys = {
      ArrowLeft: () => { view.cx -= step / view.k; },
      ArrowRight: () => { view.cx += step / view.k; },
      ArrowUp: () => { view.cy -= step / view.k; },
      ArrowDown: () => { view.cy += step / view.k; },
      "+": () => zoomBy(1.5), "=": () => zoomBy(1.5), "-": () => zoomBy(1 / 1.5),
      "0": () => fitAll(),
    };
    if (keys[e.key]) { e.preventDefault(); stopAnim(); keys[e.key](); schedule(); }
  });

  function zoomBy(factor) {
    const v = visRect();
    const px = v.x + v.w / 2, py = v.y + v.h / 2;
    const s = toSvg(px, py);
    const k = Math.max(kMin, Math.min(K_MAX, view.k * factor));
    const t = { k, cx: s[0] - (px - W / 2) / k, cy: s[1] - (py - H / 2) / k };
    animateTo(t, 260);
  }

  function resize() {
    const nW = svg.clientWidth, nH = svg.clientHeight;
    if (!nW || !nH) return;
    W = nW; H = nH;
    schedule();
  }
  if (window.ResizeObserver) new ResizeObserver(resize).observe(svg);
  window.addEventListener("resize", resize);

  function setInsets(next) {
    insets = { ...insets, ...next };
    kMin = Math.max(0.05, fitK(siteBox, 0.94) * 0.7);
  }

  resize();
  fitAll(false);

  return {
    select, fitAll, focus, reveal, zoomBy, setInsets, relabel,
    entrance,
    get scale() { return view.k; },
  };
}
