// Scripted checks for the 3D scene (needs WebGL and the Three.js CDN).
import { test, assert, run } from "./harness.js";
import { createScene } from "../js/scene.js";
import { DESIGNS, fitDesign } from "../js/houses.js";
import { pointInPolygon, distToPolygon } from "../js/geo.js";
import { STRINGS } from "../js/i18n.js";
import { webglAvailable } from "../js/webgl.js";
import { auditDesign } from "./audit.js";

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
  assert(ids.length === 3, "a-12 fits all three designs");
  // 20 switches, the last one landing back on the first design so like is compared with like
  for (let i = 1; i <= 20; i++) {
    s.setDesign(ids[(i + 1) % ids.length]);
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

// the whole subdivision is built (a house on every lot), so the budget covers it: about
// 135k in the main pass + 85k in the shadow pass for the environment alone on a desktop
test("scene triangle budget (a-12, each design) < 400k", async () => {
  const s = getScene();
  const lot = site.lots.find((l) => l.id === "a-12");
  s.open(lot, "brisa");
  const out = {};
  for (const d of DESIGNS) {
    if (!fitDesign(lot, d).ok) continue;
    s.setDesign(d.id);
    out[d.id] = s.debug.drawStats(); // the scene pass itself, not a post-processing pass
  }
  note(`rendered per frame (incl. environment): ${JSON.stringify(out)}`);
  for (const [k, v] of Object.entries(out)) assert(v.triangles > 1000 && v.triangles < 400000, `${k}: ${v.triangles}`);
});

const BED = { room_bed: 1, room_master: 1, room_bedStudy: 1 };
const BATH = { room_bath: 1, room_masterBath: 1, room_halfBath: 0.5 };

test("'Ver distribución' labels match each card: bedrooms and baths, on every floor", () => {
  const s = getScene();
  const lot = site.lots.find((l) => l.id === "a-12");
  s.open(lot, "brisa");
  const seen = {};
  for (const d of DESIGNS) {
    assert(s.setDesign(d.id) === d.id || s.design === d.id, `${d.id} placed on a-12`);
    const rooms = s.debug.house.userData.rooms;
    const beds = rooms.reduce((n, r) => n + (BED[r.name_key] || 0), 0);
    const baths = rooms.reduce((n, r) => n + (BATH[r.name_key] || 0), 0);
    seen[d.id] = { beds, baths, floors: s.debug.house.userData.floors };
    assert(beds === d.beds, `${d.id}: ${beds} bedroom labels, card says ${d.beds}`);
    assert(baths === d.baths, `${d.id}: ${baths} bath labels, card says ${d.baths}`);
    assert(s.debug.house.userData.floors === d.storeys, `${d.id}: floors`);
    for (const r of rooms) assert(STRINGS.es[r.name_key] && STRINGS.en[r.name_key], `${r.name_key} translated`);
  }
  note(`labels per design: ${JSON.stringify(seen)}`);
});

test("Pacífico plan view: planta baja hides the upper floor, planta alta shows it with its labels", async () => {
  const s = getScene();
  s.open(site.lots.find((l) => l.id === "a-12"), "pacifico");
  s.setCutaway(true);
  s.setFloor(0);
  s.debug.renderNow();
  const ud = () => s.debug.house.userData;
  const vis = (parts) => parts.every((m) => m.visible);
  const hid = (parts) => parts.every((m) => !m.visible);
  assert(hid(ud().roofParts) && hid(ud().upperParts), "ground plan: roof and upper hidden");
  const shown = () => [...document.querySelectorAll(".v3d-labels .v3d-label")].filter((el) => el.style.visibility !== "hidden").map((el) => el.dataset.floor);
  assert(shown().length && shown().every((f) => f === "0"), `ground plan labels ${shown()}`);
  s.setFloor(1);
  s.debug.renderNow();
  assert(hid(ud().roofParts) && vis(ud().upperParts), "upper plan: roof hidden, upper shown");
  assert(shown().length >= 5 && shown().every((f) => f === "1"), `upper plan labels ${shown()}`);
  s.setCutaway(false);
  s.debug.renderNow();
  assert(vis(ud().roofParts) && vis(ud().upperParts), "normal view: everything shown");
  s.setFloor(0);
});

test("WebGL probe is memoised: repeated checks create no new contexts", () => {
  const orig = HTMLCanvasElement.prototype.getContext;
  let calls = 0;
  HTMLCanvasElement.prototype.getContext = function (...a) { calls++; return orig.apply(this, a); };
  try {
    for (let i = 0; i < 5; i++) assert(webglAvailable() === true, "available");
  } finally {
    HTMLCanvasElement.prototype.getContext = orig;
  }
  assert(calls === 0, `${calls} getContext calls`);
});

test("context loss: friendly pause, then the lot is rebuilt on restore", async () => {
  const div = document.createElement("div");
  div.style.cssText = "position:relative;width:320px;height:240px";
  stage.after(div);
  const events = [];
  const s = createScene(div, site, { animate: false, onContextLost: () => events.push("lost"), onContextRestored: () => events.push("restored") });
  try {
    s.open(site.lots.find((l) => l.id === "a-12"), "ceiba");
    s.debug.renderNow();
    const ext = s.debug.renderer.getContext().getExtension("WEBGL_lose_context");
    assert(ext, "WEBGL_lose_context available");
    ext.loseContext();
    assert(await waitFor(() => events.includes("lost"), 3000), "lost reported");
    ext.restoreContext();
    assert(await waitFor(() => events.includes("restored"), 3000), "restored reported");
    assert(s.design === "ceiba" && s.debug.house, "same design rebuilt");
    s.debug.renderNow();
    assert(s.debug.drawStats().triangles > 1000, "renders again");
  } finally {
    s.dispose();
    div.remove();
  }
});

test("app 3D overlay: map is inert while open, focus moves in, and returns to 'Ver en 3D' on close", async () => {
  const frame = document.getElementById("app");
  frame.src = "../index.html?a11y#lote-a-12";
  await new Promise((r) => frame.addEventListener("load", r, { once: true }));
  const doc = () => frame.contentDocument;
  const btn = await waitFor(() => doc().querySelector('#card [data-action="3d"]'));
  assert(btn, "3D button");
  btn.focus();
  btn.click();
  const v3d = await waitFor(() => { const v = doc().getElementById("v3d"); return v && !v.hidden && !v.classList.contains("is-loading") ? v : null; }, 20000);
  assert(v3d, "overlay open and loaded");
  assert(doc().querySelector(".app").inert, ".app is inert");
  assert(doc().getElementById("q").closest("[inert]"), "search is inert");
  assert(doc().getElementById("card").closest("[inert]"), "card is inert");
  assert(doc().getElementById("map").closest("[inert]"), "map is inert");
  assert(v3d.contains(doc().activeElement), "focus is inside the overlay");
  doc().querySelector(".v3d__back").click();
  const closed = await waitFor(() => doc().getElementById("v3d").hidden && frame.contentWindow.location.hash === "#lote-a-12", 4000);
  assert(closed, "closed back to the card");
  assert(!doc().querySelector("[inert]"), "nothing inert after close");
  const focused = await waitFor(() => doc().activeElement && doc().activeElement.getAttribute("data-action") === "3d", 2000);
  assert(focused, `focus back on 'Ver en 3D' (now ${doc().activeElement && doc().activeElement.outerHTML.slice(0, 60)})`);
});

test("furniture audit: nothing through walls, overlapping, blocking doors or windows; doors swing clear", () => {
  for (const d of DESIGNS) {
    const issues = auditDesign(d.id);
    assert(issues.length === 0, `${d.id}: ${issues.join("; ")}`);
  }
});

test("interior doors start open, exterior doors closed, and every leaf has an opening id", async () => {
  const s = getScene();
  const lot = site.lots.find((l) => l.id === "a-12");
  for (const d of DESIGNS) {
    s.open(lot, d.id);
    const doors = s.debug.house.userData.doors;
    assert(doors.some((x) => x.interior) && doors.some((x) => !x.interior), `${d.id}: has both kinds`);
    for (const x of doors) {
      assert(x.oid > 0, `${d.id}: opening id`);
      assert(x.interior ? Math.abs(x.angle) > 1.4 : x.angle === 0, `${d.id}: door #${x.oid} starts ${x.interior ? "open" : "closed"}`);
    }
  }
});

test("drive: the car starts on the street, moves forward, stays on the street and returns to the orbit view", async () => {
  const s = getScene();
  const lot = site.lots.find((l) => l.id === "a-12");
  s.open(lot, "brisa");
  assert(await s.startDrive(), "drive started");
  const map = s.debug.car;
  const a = s.debug.driveStep(1 / 60, 1);
  s.driveInput({ throttle: 1, steer: 0 });
  const b = s.debug.driveStep(1 / 60, 240);
  assert(Math.hypot(b.x - a.x, b.y - a.y) > 15, `moved ${Math.hypot(b.x - a.x, b.y - a.y).toFixed(1)} m`);
  s.driveInput({ throttle: 1, steer: 1 });
  const c = s.debug.driveStep(1 / 60, 600);
  assert(map.fits(c.x, c.y, c.h), "still on the street after turning into the kerb");
  s.stopDrive();
  assert(!s.driving && s.view === "orbit", "back to orbit");
});

test("people: a crowd stands on the sidewalks around the lot, and walks", async () => {
  const s = getScene();
  s.open(site.lots.find((l) => l.id === "a-12"), "brisa");
  const life = s.debug.life;
  assert(life && life.stats().people >= 10, `people: ${life && life.stats().people}`);
  const before = life.people.map((p) => (p.r ? [p.x, p.y] : null));
  for (let i = 0; i < 120; i++) life.update(1 / 60, s.debug.camera, null);
  const moved = life.people.filter((p, i) => p.r && before[i] && Math.hypot(p.x - before[i][0], p.y - before[i][1]) > 0.5).length;
  assert(moved >= 5, `walking: ${moved}`);
});

test("traffic: neighbours' cars drive the streets and stop for yours", async () => {
  const s = getScene();
  s.open(site.lots.find((l) => l.id === "a-12"), "brisa");
  const tr = s.debug.traffic;
  assert(tr && tr.stats().cars >= 4, `cars: ${tr && tr.stats().cars}`);
  const map = s.debug.roadMap;
  const before = tr.cars.map((c) => (c.r ? [c.x, c.y] : null));
  for (let i = 0; i < 180; i++) tr.update(1 / 60, s.debug.camera, null, []);
  const moved = tr.cars.filter((c, i) => c.r && before[i] && Math.hypot(c.x - before[i][0], c.y - before[i][1]) > 3).length;
  assert(moved >= 3, `driving: ${moved}`);
  assert(tr.cars.every((c) => !c.r || c.blend < 1 || map.where(c.x, c.y) === "road"), "every car on the roadway");
  // park your car right in front of one of them: it stops short
  const c = tr.cars.find((k) => k.r && k.blend >= 1 && k.v > 3);
  const mine = { state: { x: c.x + Math.cos(c.h) * 9, y: c.y + Math.sin(c.h) * 9, h: c.h } };
  for (let i = 0; i < 300; i++) tr.update(1 / 60, s.debug.camera, mine, []);
  const gap = Math.hypot(c.x - mine.state.x, c.y - mine.state.y);
  assert(c.r !== null && (gap > 4.4 || c.v < 0.01), `stopped behind it: gap ${gap.toFixed(1)} m`);
});

await run([]);
