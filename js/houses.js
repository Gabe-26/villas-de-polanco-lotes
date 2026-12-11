// Illustrative house designs and lot fitting. Task 5 adds the 3D builders.
import { frontageFrame, insideGrid } from "./geo.js";

/** Setbacks in metres from the street line, side boundaries and rear boundary. */
export const SETBACKS = { front: 5.0, side: 1.5, rear: 3.0 };

/**
 * footprint.w runs along the street, footprint.d into the lot. Built areas:
 * - Brisa: 10.0 × 8.5 = 85 m², one storey.
 * - Ceiba: L inside a 15.0 × 12.0 box minus a 5.0 × 8.0 front notch (carport) = 140 m².
 * - Pacífico: ground floor 12.0 × 10.0 = 120 m² + upper floor 12.0 × 7.5 = 90 m² → 210 m².
 * All fit the 17 × 22 m buildable area of a 20 × 30 m lot.
 */
export const DESIGNS = [
  {
    id: "brisa", name: "Brisa", area_m2: 85, beds: 2, baths: 1, parking: 1, storeys: 1,
    footprint: { w: 10.0, d: 8.5 },
    roof: "gable",
  },
  {
    id: "ceiba", name: "Ceiba", area_m2: 140, beds: 3, baths: 2, parking: 2, storeys: 1,
    footprint: { w: 15.0, d: 12.0 },
    // The L: the bounding footprint minus a notch at the front-left corner, used as the carport.
    notch: { w: 5.0, d: 8.0, corner: "front-left" },
    roof: "hip",
  },
  {
    id: "pacifico", name: "Pacífico", area_m2: 210, beds: 4, baths: 3.5, parking: 2, storeys: 2,
    footprint: { w: 12.0, d: 10.0 },
    floors: [{ w: 12.0, d: 10.0, area_m2: 120 }, { w: 12.0, d: 7.5, area_m2: 90 }],
    roof: "flat",
  },
];

/**
 * Fit a design on a lot. The house plus its setback envelope
 * ([x − side, x + w + side] × [y − front, y + d + rear]) must lie inside the lot.
 * Chooses the placement nearest the street, centred laterally.
 * offset = the footprint's minimum corner in the lot's frontage frame (x along, y inward).
 */
export function fitDesign(lot, design) {
  const frame = frontageFrame(lot);
  const { w, d } = design.footprint;
  const W = w + 2 * SETBACKS.side;
  const D = d + SETBACKS.front + SETBACKS.rear;
  if (W > frame.width + 1e-6 || D > frame.depth + 1e-6) return { ok: false, frame, offset: null };

  const g = insideGrid(lot, frame);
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
