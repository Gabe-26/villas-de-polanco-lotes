import { test, assert, eq, near } from "./harness.js";
import {
  polygonArea, centroid, frontageFrame, largestRectInFrame,
  sunPosition, parseHash, lotHash, frontageLength, lotDims, streetShapes,
} from "../js/geo.js";
import { findLot, searchLots } from "../js/app.js";

// A 20 × 30 m lot fronting a street on y = 0 (street to the south).
const RECT = [[0, 0], [20, 0], [20, 30], [0, 30]];
const rectLot = {
  id: "t-1", block: "T", number: "1", kind: "residential",
  polygon: RECT, centroid: [10, 15],
  frontage: { street: "Calle Test", a: [0, 0], b: [20, 0] },
};

test("polygonArea of 20×30 rectangle = 600", () => {
  near(polygonArea(RECT), 600, 1e-9);
  near(polygonArea([...RECT].reverse()), 600, 1e-9, "orientation-independent");
});

test("centroid of 20×30 rectangle", () => {
  const c = centroid(RECT);
  near(c[0], 10, 1e-9); near(c[1], 15, 1e-9);
});

test("frontageFrame of an axis rectangle with frontage on y=0 gives width 20, depth 30", () => {
  const f = frontageFrame(rectLot);
  near(f.width, 20, 1e-9, "width");
  near(f.depth, 30, 1e-9, "depth");
  near(Math.abs(f.along[0]), 1, 1e-9, "along is ±x");
  near(f.inward[1], 1, 1e-9, "inward points north into the lot");
});

test("frontageFrame works when the frontage is given b→a and on a rotated lot", () => {
  const ang = 0.6, c = Math.cos(ang), s = Math.sin(ang);
  const rot = ([x, y]) => [x * c - y * s + 100, x * s + y * c - 50];
  const lot = {
    ...rectLot, polygon: RECT.map(rot),
    frontage: { street: "x", a: rot([20, 0]), b: rot([0, 0]) },
  };
  const f = frontageFrame(lot);
  near(f.width, 20, 1e-6); near(f.depth, 30, 1e-6);
});

test("largestRectInFrame of a rectangle is the whole rectangle", () => {
  const f = frontageFrame(rectLot);
  const r = largestRectInFrame(rectLot, f);
  near(r.x1 - r.x0, 20, 0.3, "width"); near(r.y1 - r.y0, 30, 0.3, "depth");
});

test("sunPosition(13.2, 12) elevation > 50°", () => {
  const p = sunPosition(13.2, 12);
  assert(p.el > 50, `el=${p.el}`);
  near(p.el, 90 - 13.2 - 23.44, 0.5, "solar noon at the December solstice");
  near(p.az, 180, 1, "noon sun due south in December");
});

test("sunPosition morning sun is east, afternoon west", () => {
  const am = sunPosition(13.2, 8), pm = sunPosition(13.2, 16);
  assert(am.az > 90 && am.az < 180, `am az=${am.az}`);
  assert(pm.az > 180 && pm.az < 270, `pm az=${pm.az}`);
  assert(am.el > 0 && pm.el > 0);
});

test('parseHash("#lote-a-12") → {type:"lot", id:"a-12"}', () => {
  eq(parseHash("#lote-a-12"), { type: "lot", id: "a-12" });
});

test('parseHash("#lote-a-12-3d") → 3D view of a-12', () => {
  eq(parseHash("#lote-a-12-3d"), { type: "lot", id: "a-12", view: "3d" });
  eq(parseHash("#comercial-l-7-3d"), { type: "none", id: null });
});

test("parseHash commercial and junk", () => {
  eq(parseHash("#comercial-l-7"), { type: "lot", id: "com-7" });
  eq(parseHash("#LOTE-B-3"), { type: "lot", id: "b-3" });
  eq(parseHash(""), { type: "none", id: null });
  eq(parseHash("#/lote/a-12"), { type: "none", id: null });
  eq(parseHash("#lote-a"), { type: "none", id: null });
});

test("lotHash round-trips through parseHash", () => {
  eq(lotHash({ id: "a-12", block: "A", number: "12", kind: "residential" }), "#lote-a-12");
  eq(lotHash({ id: "com-7", block: "L", number: "7", kind: "commercial" }), "#comercial-l-7");
  eq(parseHash(lotHash({ id: "l-5", block: "L", number: "5", kind: "residential" })).id, "l-5");
});

test("parseHash unknown id: returns the id, app.findLot returns null", async () => {
  const site = await (await fetch("../data/site.json")).json();
  const h = parseHash("#lote-z-99");
  eq(h, { type: "lot", id: "z-99" });
  eq(findLot(site, h.id), null);
  const a12 = findLot(site, parseHash("#lote-a-12").id);
  assert(a12 && a12.id === "a-12", "a-12 exists");
  const l7 = findLot(site, parseHash("#comercial-l-7").id);
  assert(l7 && l7.kind === "commercial", "com-7 exists");
});

test("searchLots: A-12 first, L-7 finds residential and commercial", async () => {
  const site = await (await fetch("../data/site.json")).json();
  eq(searchLots(site, "A-12")[0].id, "a-12");
  eq(searchLots(site, "a 12")[0].id, "a-12");
  eq(searchLots(site, "lote a12")[0].id, "a-12");
  const l7 = searchLots(site, "L-7").map((l) => l.id);
  assert(l7[0] === "l-7" && l7.includes("com-7"), JSON.stringify(l7));
  eq(searchLots(site, "zz"), []);
});

// Street south of the lot: the lot's y = 0 edge is its street boundary.
const STREET = [[[-30, -11], [60, -11], [60, 0], [-30, 0]]];

test("lotDims: 20×30 rectangle → frente 20, fondo 30", () => {
  near(frontageLength(rectLot, STREET), 20, 1e-6, "frontage");
  const d = lotDims(rectLot, STREET);
  near(d.frontage, 20, 1e-6, "frente");
  near(d.depth, 30, 1e-6, "fondo");
});

test("lotDims: trapezoid → frente is its street edge, no fondo", () => {
  const trap = {
    id: "t-3", block: "T", number: "3", kind: "residential",
    polygon: [[0, 0], [10, 0], [25, 30], [-5, 30]], centroid: [7.5, 18],
    frontage: { street: "Calle Test", a: [0, 0], b: [10, 0] },
  };
  const d = lotDims(trap, STREET);
  near(d.frontage, 10, 1e-6, "frente");
  eq(d.depth, null, "no fondo on a trapezoid");
});

test("lotDims on site.json: e-19 frente ≈ 8.8 m; cul-de-sac lots exceed their chord", async () => {
  const site = await (await fetch("../data/site.json")).json();
  const dims = (id) => {
    const lot = findLot(site, id);
    return { lot, d: lotDims(lot, streetShapes(site, lot.frontage.street)) };
  };
  const e19 = dims("e-19");
  near(e19.d.frontage, 8.8, 0.5, "e-19 frente");
  for (const id of ["f-14", "b-14"]) {
    const { lot, d } = dims(id);
    const chord = Math.hypot(lot.frontage.b[0] - lot.frontage.a[0], lot.frontage.b[1] - lot.frontage.a[1]);
    assert(d.frontage > chord + 1, `${id} frontage ${d.frontage} vs chord ${chord}`);
  }
  // A standard interior lot reads as a rectangle.
  const a12 = dims("a-12").d;
  assert(a12.depth !== null && Math.abs(a12.frontage - 20) < 0.6, JSON.stringify(a12));
});
