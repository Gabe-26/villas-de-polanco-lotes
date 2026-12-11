// Scripted checks for the 3D scene (needs WebGL and the Three.js CDN).
import { test, assert, run } from "./harness.js";
import { createScene } from "../js/scene.js";
import { DESIGNS, fitDesign } from "../js/houses.js";
import { pointInPolygon, distToPolygon } from "../js/geo.js";
import { STRINGS } from "../js/i18n.js";

const notes = document.getElementById("notes");
const note = (s) => { notes.textContent += s + "\n"; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const site = await (await fetch("../data/site.json")).json();
const stage = document.getElementById("stage");

async function waitFor(fn, ms = 8000) {
  const t0 = performance.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (performance.now() - t0 > ms) return null;
    await sleep(50);
  }
}

test("createScene with WebGL forced off reports supported:false", () => {
  const s = createScene(document.createElement("div"), site, { webgl: false });
  assert(s.supported === false, "supported should be false");
  s.open(site.lots[0], "brisa"); s.setDesign("ceiba"); s.close(); s.dispose(); // all no-ops
});

test("app without WebGL: friendly message, map and card keep working", async () => {
  const frame = document.getElementById("app");
  frame.src = "../index.html?nowebgl#lote-a-12";
  await new Promise((r) => frame.addEventListener("load", r, { once: true }));
  const doc = () => frame.contentDocument;
  const btn = await waitFor(() => doc().querySelector('#card [data-action="3d"]'));
  assert(btn, "3D button in the card");
  btn.click();
  const msg = await waitFor(() => doc().querySelector("#card .note--no3d"), 4000);
  assert(msg, "friendly no-3D note in the card");
  const texts = [STRINGS.es.no3d, STRINGS.en.no3d];
  assert(texts.includes(msg.textContent.trim()), `note text: ${msg.textContent}`);
  const v3d = doc().getElementById("v3d");
  assert(!v3d || v3d.hidden, "3D overlay stays closed");
  assert(!doc().getElementById("card").hidden, "card still open");
  assert(doc().querySelectorAll("#map .lot").length > 300, "map lots drawn");
  frame.contentWindow.location.hash = "#lote-b-3";
  const ok = await waitFor(() => /3/.test(doc().getElementById("card-title")?.textContent || "") && frame.contentWindow.location.hash === "#lote-b-3");
  assert(ok, "card follows a new lot");
});

let scene = null;
const getScene = () => scene || (scene = createScene(stage, site, { animate: false }));

test("open + 20 setDesign: geometries and textures return to the first-open level (±5)", async () => {
  const s = getScene();
  assert(s.supported, "WebGL available in this browser");
  const lot = site.lots.find((l) => l.id === "a-12");
  s.open(lot, "brisa");
  s.debug.renderNow();
  const mem = () => ({ ...s.debug.renderer.info.memory });
  const m0 = mem();
  const ids = DESIGNS.map((d) => d.id).filter((id) => fitDesign(lot, DESIGNS.find((d) => d.id === id)).ok);
  assert(ids.length >= 2, "a-12 fits at least two designs");
  for (let i = 1; i <= 20; i++) {
    s.setDesign(ids[i % ids.length]);
    s.debug.renderNow();
  }
  const m1 = mem();
  note(`memory after open: ${JSON.stringify(m0)}; after 20 setDesign: ${JSON.stringify(m1)}`);
  assert(Math.abs(m1.geometries - m0.geometries) <= 5, `geometries ${m0.geometries} → ${m1.geometries}`);
  assert(Math.abs(m1.textures - m0.textures) <= 5, `textures ${m0.textures} → ${m1.textures}`);
});

function localBox(THREE, group) {
  const box = new THREE.Box3();
  group.updateMatrixWorld(true);
  const inv = group.matrixWorld.clone().invert();
  group.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry.computeBoundingBox();
    const b = o.geometry.boundingBox.clone().applyMatrix4(inv.clone().multiply(o.matrixWorld));
    box.union(b);
  });
  return box;
}

test("30 random residential lots: every placed house's footprint corners lie inside the lot", async () => {
  const s = getScene();
  const { THREE } = s.debug;
  let seed = 20261211;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const pool = site.lots.filter((l) => l.kind === "residential" && DESIGNS.some((d) => fitDesign(l, d).ok));
  const picked = new Set();
  while (picked.size < 30 && picked.size < pool.length) picked.add(pool[Math.floor(rnd() * pool.length)]);
  let houses = 0;
  const bad = [];
  const tris = {};
  for (const lot of picked) {
    const ok = DESIGNS.filter((d) => fitDesign(lot, d).ok).map((d) => d.id);
    s.open(lot, ok[0]);
    for (const id of ok) {
      s.setDesign(id);
      const house = s.debug.house;
      assert(house && house.userData.design === id, `${lot.id} ${id} placed`);
      tris[id] = house.userData.tris;
      const b = localBox(THREE, house);
      for (const [x, z] of [[b.min.x, b.min.z], [b.max.x, b.min.z], [b.max.x, b.max.z], [b.min.x, b.max.z]]) {
        const v = new THREE.Vector3(x, 0, z).applyMatrix4(house.matrixWorld);
        const p = [v.x, -v.z];
        if (!pointInPolygon(p, lot.polygon) && distToPolygon(p, lot.polygon) > 0.01) bad.push(`${lot.id}/${id} (${p[0].toFixed(2)}, ${p[1].toFixed(2)}) ${distToPolygon(p, lot.polygon).toFixed(2)} m out`);
      }
      houses++;
    }
  }
  note(`checked ${houses} placed houses on ${picked.size} lots; house triangles: ${JSON.stringify(tris)}`);
  assert(!bad.length, bad.slice(0, 6).join("; "));
});

test("scene triangle budget (a-12, each design) < 150k", async () => {
  const s = getScene();
  const lot = site.lots.find((l) => l.id === "a-12");
  s.open(lot, "brisa");
  const out = {};
  for (const d of DESIGNS) {
    if (!fitDesign(lot, d).ok) continue;
    s.setDesign(d.id);
    s.debug.renderNow();
    out[d.id] = s.debug.renderer.info.render.triangles;
  }
  note(`rendered triangles per frame (incl. environment): ${JSON.stringify(out)}; draw calls ${s.debug.renderer.info.render.calls}`);
  for (const [k, v] of Object.entries(out)) assert(v < 150000, `${k}: ${v}`);
});

await run([]);
