// Illustrative house designs and lot fitting. Task 5 adds the 3D builders.
import { frontageFrame, insideGrid } from "./geo.js";
export { insideGrid };

/** Setbacks in metres from the street line, side boundaries and rear boundary. */
export const SETBACKS = { front: 5.0, side: 1.5, rear: 3.0 };

/**
 * footprint: the whole plan that must sit inside the setbacks (w along the street, d into
 * the lot), including the porch, corredor and carport. area_m2: ENCLOSED built area;
 * porches, the corredor, carports and terraces are covered or open and not counted.
 * enclosed: the enclosed rectangles per floor, [x0, z0, x1, z1] in footprint metres
 * (x from the front-left corner along the street, z into the lot); they sum to area_m2.
 * - Brisa: 10 × 8.5 = 85 m² enclosed behind a 10 × 2 porch → footprint 10 × 10.5.
 * - Ceiba: L of 10 × 11 + 5 × 6 = 140 m²; 10 × 2.4 corredor in front, 5 × 7.4 carport in
 *   the front-left notch, all under one hip roof → footprint 15 × 13.4.
 * - Pacífico: 10 × 12 = 120 m² ground + 10 × 9 = 90 m² upper = 210 m²; a separate 5 × 6
 *   carport on its left → footprint 15 × 12.
 * All fit the 17 × 22 m buildable area of a 20 × 30 m lot.
 */
export const DESIGNS = [
  {
    id: "brisa", name: "Brisa", area_m2: 85, beds: 2, baths: 1, parking: 1, storeys: 1,
    footprint: { w: 10.0, d: 10.5 },
    enclosed: [[[0, 2, 10, 10.5]]],
    porch: { w: 10.0, d: 2.0 },
    roof: "gable",
  },
  {
    id: "ceiba", name: "Ceiba", area_m2: 140, beds: 3, baths: 2, parking: 2, storeys: 1,
    footprint: { w: 15.0, d: 13.4 },
    enclosed: [[[5, 2.4, 15, 13.4], [0, 7.4, 5, 13.4]]],
    // carport in the front-left notch; corredor along the front of the main block
    notch: { w: 5.0, d: 7.4, corner: "front-left" },
    corredor: { w: 10.0, d: 2.4 },
    roof: "hip",
  },
  {
    id: "pacifico", name: "Pacífico", area_m2: 210, beds: 4, baths: 3.5, parking: 2, storeys: 2,
    footprint: { w: 15.0, d: 12.0 },
    enclosed: [[[5, 0, 15, 12]], [[5, 0, 15, 9]]],
    floors: [{ w: 10.0, d: 12.0, area_m2: 120 }, { w: 10.0, d: 9.0, area_m2: 90 }],
    carport: { w: 5.0, d: 6.0, side: "left" },
    roof: "flat",
  },
];

const rectArea = ([x0, z0, x1, z1]) => (x1 - x0) * (z1 - z0);

/**
 * Ground the design covers under a roof: the ground-floor enclosed rooms plus the roofed
 * porch, corredor and carport (Ceiba's carport is its front-left notch). Pacífico's upper
 * floor sits on its ground floor, so it adds nothing.
 */
export function coveredArea(design) {
  let a = design.enclosed[0].reduce((s, r) => s + rectArea(r), 0);
  for (const k of ["porch", "corredor", "notch", "carport"]) if (design[k]) a += design[k].w * design[k].d;
  return Math.round(a * 100) / 100;
}

/**
 * Facts for one design on THIS lot. built: enclosed m² (the card's figure); footprint: m²
 * under a roof (coveredArea); coveragePct: footprint / lot area, one decimal; garden:
 * lot area − footprint, whole m².
 */
export function designStats(lot, design) {
  const footprint = coveredArea(design);
  return {
    built: design.area_m2,
    beds: design.beds,
    baths: design.baths,
    parking: design.parking,
    footprint,
    coveragePct: Math.round((footprint / lot.area_m2) * 1000) / 10,
    garden: Math.round(lot.area_m2 - footprint),
  };
}

/**
 * Fit a design on a lot. The house plus its setback envelope
 * ([x − side, x + w + side] × [y − front, y + d + rear]) must lie inside the lot.
 * Chooses the placement nearest the street, centred laterally.
 * offset = the footprint's minimum corner in the lot's frontage frame (x along, y inward).
 * opts.frame / opts.grid: a precomputed frontageFrame(lot) and insideGrid(lot, frame, cell).
 */
export function fitDesign(lot, design, opts = {}) {
  const frame = opts.frame || frontageFrame(lot);
  const { w, d } = design.footprint;
  const W = w + 2 * SETBACKS.side;
  const D = d + SETBACKS.front + SETBACKS.rear;
  if (W > frame.width + 1e-6 || D > frame.depth + 1e-6) return { ok: false, frame, offset: null };

  const g = opts.grid || insideGrid(lot, frame); // a caller fitting several designs can share one grid
  const kw = Math.ceil(W / g.h - 1e-6);
  const kd = Math.ceil(D / g.h - 1e-6);
  if (kw > g.nx || kd > g.ny) return { ok: false, frame, offset: null };

  // 2D prefix sums of inside cells.
  const sx = g.nx + 1;
  const S = new Int32Array(sx * (g.ny + 1));
  for (let j = 0; j < g.ny; j++) {
    for (let i = 0; i < g.nx; i++) {
      S[(j + 1) * sx + i + 1] = g.cells[j * g.nx + i] + S[j * sx + i + 1] + S[(j + 1) * sx + i] - S[j * sx + i];
    }
  }
  const full = kw * kd;
  const fits = (i, j) =>
    S[(j + kd) * sx + i + kw] - S[j * sx + i + kw] - S[(j + kd) * sx + i] + S[j * sx + i] === full;

  for (let j = 0; j + kd <= g.ny; j++) {
    // Longest run of valid start columns in this row; centre the house within it.
    let best = null, runStart = -1;
    for (let i = 0; i + kw <= g.nx + 1; i++) {
      const ok = i + kw <= g.nx && fits(i, j);
      if (ok && runStart < 0) runStart = i;
      if (!ok && runStart >= 0) {
        if (!best || i - runStart > best[1] - best[0] + 1) best = [runStart, i - 1];
        runStart = -1;
      }
    }
    if (best) {
      // Continuous slack: the envelope can start anywhere from cell best[0] to best[1],
      // plus the rounding left over from ceil().
      const xa = g.x0 + best[0] * g.h;
      const xb = g.x0 + best[1] * g.h + (kw * g.h - W);
      const ex = (xa + xb) / 2;
      const ey = g.y0 + j * g.h;
      return { ok: true, frame, offset: [ex + SETBACKS.side, ey + SETBACKS.front] };
    }
  }
  return { ok: false, frame, offset: null };
}

// 3D builders live in houses-build.js (Three.js is passed in, never imported, so this
// module stays loadable by the map without the 3D engine).
export { buildHouse, disposeHouse, materialKit, POOL_DEPTH } from "./houses-build.js";
