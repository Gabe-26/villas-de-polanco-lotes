import { test, assert, eq, near } from "./harness.js";
import { DESIGNS, fitDesign, SETBACKS, designStats } from "../js/houses.js";

const lot2030 = {
  id: "t-1", block: "T", number: "1", kind: "residential",
  polygon: [[0, 0], [20, 0], [20, 30], [0, 30]], centroid: [10, 15],
  frontage: { street: "Calle Test", a: [0, 0], b: [20, 0] },
};

test("DESIGNS: brisa, ceiba, pacifico with the specified programme", () => {
  eq(DESIGNS.map((d) => d.id), ["brisa", "ceiba", "pacifico"]);
  const [b, c, p] = DESIGNS;
  eq([b.beds, b.baths, b.parking, b.storeys], [2, 1, 1, 1]);
  eq([c.beds, c.baths, c.parking, c.storeys], [3, 2, 2, 1]);
  eq([p.beds, p.baths, p.parking, p.storeys], [4, 3.5, 2, 2]);
  near(b.area_m2, 85, 5); near(c.area_m2, 140, 5); near(p.area_m2, 210, 5);
});

test("setbacks are front 5.0, sides 1.5, rear 3.0", () => {
  eq(SETBACKS, { front: 5.0, side: 1.5, rear: 3.0 });
});

test("every footprint fits the 17×22 buildable area of a 20×30 lot", () => {
  eq(DESIGNS.length, 3, "three designs");
  for (const d of DESIGNS) {
    assert(d.footprint.w <= 17 && d.footprint.d <= 22, `${d.id} ${JSON.stringify(d.footprint)}`);
  }
});

test("fitDesign ok for all three designs on a 20×30 lot", () => {
  eq(DESIGNS.length, 3, "three designs");
  for (const d of DESIGNS) {
    const r = fitDesign(lot2030, d);
    assert(r.ok, `${d.id} should fit`);
    // Centred laterally, front edge at the 5 m setback.
    near(r.offset[0] + d.footprint.w / 2, 10, 0.3, `${d.id} centred`);
    near(r.offset[1], 5, 0.3, `${d.id} front setback`);
    assert(r.frame && r.frame.width > 0, "returns the frame");
  }
});

test("fit rejects tiny triangle", () => {
  const tri = {
    id: "t-2", block: "T", number: "2", kind: "residential",
    polygon: [[0, 0], [8, 0], [0, 8]], centroid: [8 / 3, 8 / 3],
    frontage: { street: "Calle Test", a: [0, 0], b: [8, 0] },
  };
  eq(DESIGNS.length, 3, "three designs");
  for (const d of DESIGNS) eq(fitDesign(tri, d).ok, false, d.id);
});

test("fitDesign rejects a lot one metre too narrow for Pacífico's side setbacks", () => {
  const p = DESIGNS.find((d) => d.id === "pacifico");
  const w = p.footprint.w + 2 * 1.5 - 1;
  const lot = {
    ...lot2030,
    polygon: [[0, 0], [w, 0], [w, 30], [0, 30]],
    frontage: { street: "x", a: [0, 0], b: [w, 0] },
  };
  eq(fitDesign(lot, p).ok, false);
});

test("enclosed areas: each design's enclosed rectangles sum to its card m² and sit in the footprint", () => {
  eq(DESIGNS.length, 3, "three designs");
  for (const d of DESIGNS) {
    assert(Array.isArray(d.enclosed) && d.enclosed.length === d.storeys, `${d.id} one enclosed list per storey`);
    let sum = 0;
    for (const floor of d.enclosed) {
      for (const [x0, z0, x1, z1] of floor) {
        assert(x0 >= 0 && z0 >= 0 && x1 <= d.footprint.w + 1e-9 && z1 <= d.footprint.d + 1e-9, `${d.id} rect inside footprint`);
        sum += (x1 - x0) * (z1 - z0);
      }
    }
    near(sum, d.area_m2, 1e-6, `${d.id} enclosed m²`);
  }
});

test("designStats on a 600 m² lot: built area, rooms, coverage and garden left, per design", () => {
  const lot = { ...lot2030, area_m2: 600 };
  const by = Object.fromEntries(DESIGNS.map((d) => [d.id, designStats(lot, d)]));
  // Brisa: 85 enclosed + 10 × 2 porch = 105 m² under roof
  eq(by.brisa, { built: 85, beds: 2, baths: 1, parking: 1, footprint: 105, coveragePct: 17.5, garden: 495 });
  // Ceiba: 140 enclosed + 10 × 2.4 corredor + 5 × 7.4 carport = 201 m² under the hip roof
  eq(by.ceiba, { built: 140, beds: 3, baths: 2, parking: 2, footprint: 201, coveragePct: 33.5, garden: 399 });
  // Pacífico: 120 ground floor + 5 × 6 carport = 150 m² (the upper floor sits on the ground floor)
  eq(by.pacifico, { built: 210, beds: 4, baths: 3.5, parking: 2, footprint: 150, coveragePct: 25, garden: 450 });
});

test("designStats: footprint is the ground-floor enclosed area plus roofed porch/corredor/carport", () => {
  for (const d of DESIGNS) {
    const ground = d.enclosed[0].reduce((s, [x0, z0, x1, z1]) => s + (x1 - x0) * (z1 - z0), 0);
    const st = designStats({ ...lot2030, area_m2: 1000 }, d);
    eq(st.footprint > ground, true, `${d.id} roofed outdoor space counted`);
    eq(st.footprint <= d.footprint.w * d.footprint.d, true, `${d.id} within the footprint rectangle`);
  }
});

test("designStats on an odd lot area: coverage to one decimal, garden whole m²", () => {
  const st = designStats({ ...lot2030, area_m2: 601.3 }, DESIGNS[0]);
  eq(st.coveragePct, 17.5); // 105 / 601.3 = 17.46 %
  eq(st.garden, 496); // 601.3 − 105 = 496.3
});
