// 3D overlay: loads Three.js on first use (with real download progress), hosts the scene
// and its controls (design switcher, sun slider, views, layout toggle, disclaimer).
import { t, getLang, fmtArea } from "./i18n.js";
import { DESIGNS, fitDesign, designStats } from "./houses.js";
import { CONFIG } from "./config.js";
import { webglAvailable } from "./webgl.js";

export { webglAvailable };

const THREE_URL = "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js";
const THREE_BYTES = 1314681; // uncompressed size of three.module.js r170, for progress
const DEFAULT_HOUR = 15.5;


const NS = "http://www.w3.org/2000/svg";
function svg(viewBox, d, cls) {
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("viewBox", viewBox);
  s.setAttribute("aria-hidden", "true");
  if (cls) s.setAttribute("class", cls);
  for (const one of [].concat(d)) {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", one);
    s.appendChild(p);
  }
  return s;
}

// Street elevations of each design (48 × 28), drawn like an architect's thumbnail.
const ELEVATIONS = {
  brisa: ["M2 26h44", "M10 26V14.5M38 26V14.5", "M7 15.5 24 5l17 10.5", "M10 26V17h28", "M14 26v-6h3v6M22 26v-9h4v9M31 26v-6h3v6", "M22 10.5h4v2.5h-4z"],
  ceiba: ["M1 26h46", "M4 26V15M44 26V15", "M1 15.5 10 8h28l9 7.5", "M4 15h40", "M15 26V15M15 19h29", "M20 26v-5h3v5M27 26v-7h4v7M36 26v-5h3v5", "M7.5 26v-5"],
  pacifico: ["M2 26h44", "M5 26V15h38v11", "M3 15h42M3 5.5h42", "M5 15V5.5M43 15V5.5", "M18 15V5.5", "M8 7.5v5.5M10.5 7.5v5.5M13 7.5v5.5M15.5 7.5v5.5", "M22 13V8h17v5", "M24 26v-8h4v8M31 23v-5h9v5", "M5 26v-8h11"],
};
const ICON = {
  back: "M15 5 8 12l7 7",
  plan: ["M4 4h16v16H4z", "M4 11h8v9M12 4v4M15 11h5"],
  orbit: ["M12 4.5c4.5 0 8 2.2 8 5s-3.5 5-8 5-8-2.2-8-5", "M4 9.5c0 2.3 2.3 4.2 5.5 4.8", "m8 12.4 1.6 1.9-1.9 1.6", "M12 15v4.5"],
  street: ["M3 20h18", "M6 20V11l6-4 6 4v9", "M10 20v-5h4v5"],
  aerial: ["M4 4h16v16H4z", "M9 8h6v8H9z", "M4 12h5M15 12h5"],
  camera: ["M4 8h3l2-3h6l2 3h3v11H4z", "M12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"],
  walk: ["M13.5 4.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z", "M10 20.5l1.6-6.2-1.8-2.1.9-4.2 3.6 2.3 2.2.9", "M10.7 8 8 10.2v3", "M11.6 14.3l2.6 2 .9 4.2"],
  door: ["M6 20V4h9v16", "M15 6l3 1v13", "M4 20h16", "M12.5 12.5v.5"],
  car: ["M4 16.5v-3.2l1.8-4.6a1.6 1.6 0 0 1 1.5-1h9.4a1.6 1.6 0 0 1 1.5 1l1.8 4.6v3.2z", "M4.6 12.5h14.8", "M6 16.5v2M18 16.5v2", "M7.5 14.5h1.5M15 14.5h1.5"],
  left: "M15 5 8 12l7 7",
  right: "m9 5 7 7-7 7",
  gas: ["M8 4h8v16H8z", "M10 8h4M10 11h4M10 14h4"],
  brake: ["M5 9h14v8H5z", "M7.5 12h9M7.5 14.5h9"],
};

function h(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") n.className = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k.nodeType ? k : String(k));
  return n;
}

function fmtCount(n) {
  const whole = Math.floor(n), half = n - whole >= 0.5;
  return `${whole}${half ? "½" : ""}`;
}
function bedsText(n) { return t(n === 1 ? "beds1" : "bedsN", { n: fmtCount(n) }); }
function bathsText(n) { return t(n === 1 ? "baths1" : "bathsN", { n: fmtCount(n) }); }
function hourText(x) {
  const hh = Math.floor(x), mm = Math.round((x - hh) * 60);
  if (getLang() === "en") {
    const h12 = ((hh + 11) % 12) + 1;
    return `${h12}:${String(mm).padStart(2, "0")} ${hh < 12 ? "am" : "pm"}`;
  }
  return `${hh}:${String(mm).padStart(2, "0")}`;
}

/**
 * createView3D({site, onRequestClose, onUnsupported}) → {enter(lot), exit(), relabel(), isOpen}
 * onRequestClose: the user asked to go back to the map (the app updates routing).
 * onUnsupported: WebGL is missing; the app shows the friendly message.
 */
export function createView3D({ site, onRequestClose, onUnsupported, onInterest, interestControl }) {
  let scene = null, loading = null, lot = null, design = null, hour = DEFAULT_HOUR, view = "orbit", cutaway = false;
  let floor = 0, returnFocus = null;
  let fits = {};

  // ------------------------------------------------------------------ DOM
  const stage = h("div", { class: "v3d__stage" });
  const back = h("button", { type: "button", class: "v3d__back", "data-i18n-aria": "v3dBack" }, svg("0 0 24 24", ICON.back, "icon"));
  const title = h("h2", { class: "v3d__title", id: "v3d-title" });
  const sub = h("p", { class: "v3d__sub" });
  const layoutBtn = h("button", { type: "button", class: "v3d__chip", "aria-pressed": "false" }, svg("0 0 24 24", ICON.plan, "icon"), h("span", {}));
  const bar = h("header", { class: "v3d__bar" }, back, h("div", { class: "v3d__heading" }, title, sub), layoutBtn);
  const designs = h("div", { class: "v3d__designs", role: "radiogroup" });
  const nofit = h("p", { class: "v3d__nofit", hidden: true });
  const slider = h("input", { type: "range", min: "6", max: "18", step: "0.25", value: String(DEFAULT_HOUR), class: "v3d__range" });
  const hourOut = h("output", { class: "v3d__hour" });
  const sunMorning = h("span", { class: "v3d__sun-end" });
  const sunAfternoon = h("span", { class: "v3d__sun-end" });
  const sunRow = h("div", { class: "v3d__sun" },
    h("div", { class: "v3d__sun-ends" }, sunMorning, hourOut, sunAfternoon),
    slider);
  const viewBtns = Object.fromEntries(["orbit", "street", "aerial"].map((v) => [v,
    h("button", { type: "button", class: "v3d__view", "data-view": v, "aria-pressed": String(v === "orbit") },
      svg("0 0 24 24", ICON[v], "icon"), h("span", {}))]));
  const walkBtn = h("button", { type: "button", class: "v3d__view", "data-view": "walk", "aria-pressed": "false" },
    svg("0 0 24 24", ICON.walk, "icon"), h("span", {}));
  const driveBtn = h("button", { type: "button", class: "v3d__view", "data-view": "drive", "aria-pressed": "false" },
    svg("0 0 24 24", ICON.car, "icon"), h("span", {}));
  const views = h("div", { class: "v3d__views", role: "group" }, ...Object.values(viewBtns), walkBtn, driveBtn);
  // first-person walk HUD: exit, hint, joystick (touch), door button, photo
  const walkExit = h("button", { type: "button", class: "btn v3d__walk-exit" }, svg("0 0 24 24", ICON.back, "icon"), h("span", {}));
  const walkHint = h("p", { class: "v3d__walk-hint" });
  const knob = h("span", { class: "v3d__stick-knob" });
  const stick = h("div", { class: "v3d__stick", "aria-hidden": "true" }, knob);
  const walkDoor = h("button", { type: "button", class: "btn btn--primary v3d__walk-door", hidden: true }, svg("0 0 24 24", ICON.door, "icon"), h("span", {}));
  const walkPhoto = h("button", { type: "button", class: "btn v3d__walk-photo" }, svg("0 0 24 24", ICON.camera, "icon"));
  const walkHud = h("div", { class: "v3d__walk", hidden: true }, walkExit, walkHint, stick, walkDoor, walkPhoto);
  // drive HUD: get out, hint, speed, and on touch screens a wheel (left) and pedals (right)
  const driveExit = h("button", { type: "button", class: "btn v3d__walk-exit" }, svg("0 0 24 24", ICON.back, "icon"), h("span", {}));
  const driveHint = h("p", { class: "v3d__walk-hint" });
  const driveSpeed = h("p", { class: "v3d__drive-speed", "aria-live": "off" });
  const pad = (k, cls) => h("button", { type: "button", class: `v3d__pedal ${cls}`, "data-pad": k }, svg("0 0 24 24", ICON[k], "icon"));
  const padLeft = pad("left", "v3d__pedal--left"), padRight = pad("right", "v3d__pedal--right");
  const padGas = pad("gas", "v3d__pedal--gas"), padBrake = pad("brake", "v3d__pedal--brake");
  const driveHud = h("div", { class: "v3d__walk v3d__drive", hidden: true }, driveExit, driveHint, driveSpeed,
    h("div", { class: "v3d__wheel" }, padLeft, padRight), h("div", { class: "v3d__pedals" }, padBrake, padGas));
  const disclaimer = h("p", { class: "v3d__disclaimer" });
  // facts for the chosen design on THIS lot, and the lead naming lot + design
  const statsTitle = h("h3", { class: "v3d__stats-title", id: "v3d-stats-title" });
  const statsList = h("dl", { class: "v3d__stats-list" });
  const stats = h("section", { class: "v3d__stats", "aria-labelledby": "v3d-stats-title", hidden: true }, statsTitle, statsList);
  const cta = h("div", { class: "v3d__cta" });
  const photoBtn = h("button", { type: "button", class: "btn btn--ghost v3d__photo-btn", hidden: true }, svg("0 0 24 24", ICON.camera, "icon"), h("span", {}));
  const dock = h("div", { class: "v3d__dock" }, designs, nofit, stats, sunRow, views, photoBtn, cta, disclaimer);
  // "Foto realista": progress while tracing, then the still with save / back
  const photoImg = h("img", { class: "v3d__photo-img", alt: "", hidden: true });
  const photoFill = h("span", { class: "v3d__bar-fill" });
  const photoText = h("p", { class: "v3d__photo-text", role: "status" });
  const photoHint = h("p", { class: "v3d__photo-hint" });
  const photoStop = h("button", { type: "button", class: "btn btn--ghost" });
  const photoWork = h("div", { class: "v3d__photo-card" }, h("div", { class: "v3d__progress" }, photoFill), photoText, photoHint, photoStop);
  const photoTitle = h("p", { class: "v3d__photo-title" });
  const photoNote = h("p", { class: "v3d__photo-hint" });
  const photoSave = h("a", { class: "btn btn--primary", href: "#" });
  const photoBack = h("button", { type: "button", class: "btn btn--ghost" });
  const photoDone = h("div", { class: "v3d__photo-card", hidden: true }, photoTitle, photoNote, h("div", { class: "v3d__photo-actions" }, photoSave, photoBack));
  const photoPane = h("div", { class: "v3d__photo", hidden: true }, photoImg, photoWork, photoDone);
  const hint = h("p", { class: "v3d__hint", "aria-hidden": "true" });
  const progress = h("span", { class: "v3d__bar-fill" });
  const loadText = h("p", { class: "v3d__load-text", role: "status" });
  const retry = h("button", { type: "button", class: "btn btn--primary v3d__retry", hidden: true });
  const loader = h("div", { class: "v3d__loader" },
    h("div", { class: "v3d__progress" }, progress), loadText, retry);
  // plan floor switch for two-storey designs in "Ver distribución"
  const floorBtns = [0, 1].map((f) => h("button", { type: "button", class: "v3d__floor", "data-floor": String(f), "aria-pressed": String(f === 0) }));
  const floors = h("div", { class: "v3d__floors", role: "group", hidden: true }, ...floorBtns);
  const root = h("section", { id: "v3d", class: "v3d", hidden: true, "aria-labelledby": "v3d-title", tabindex: "-1" },
    stage, bar, floors, dock, hint, loader, walkHud, driveHud, photoPane);
  // Mounted beside .app (not inside it) so the whole map UI can be made inert while open.
  const app = document.querySelector(".app");
  app.after(root);

  // ------------------------------------------------------------------ text
  function relabel() {
    back.setAttribute("aria-label", t("v3dBack"));
    back.title = t("v3dBack");
    layoutBtn.lastChild.textContent = t("layoutToggle");
    designs.setAttribute("aria-label", t("designsLabel"));
    slider.setAttribute("aria-label", t("sunLabel"));
    sunMorning.textContent = t("sunMorning");
    sunAfternoon.textContent = t("sunAfternoon");
    views.setAttribute("aria-label", t("viewsLabel"));
    viewBtns.orbit.lastChild.textContent = t("viewOrbit");
    viewBtns.street.lastChild.textContent = t("viewStreet");
    viewBtns.aerial.lastChild.textContent = t("viewAerial");
    disclaimer.textContent = t("disclaimer");
    nofit.textContent = t("noneFit");
    retry.textContent = t("v3dRetry");
    hint.textContent = t("gestureHint");
    floors.setAttribute("aria-label", t("floorsLabel"));
    floorBtns[0].textContent = t("groundFloor");
    floorBtns[1].textContent = t("upperFloor");
    photoBtn.lastChild.textContent = t("btnPhoto");
    walkBtn.lastChild.textContent = t("viewWalk");
    walkExit.lastChild.textContent = t("walkExit");
    walkHint.textContent = t(window.matchMedia("(pointer: coarse)").matches ? "walkHintTouch" : "walkHintKeys");
    walkPhoto.setAttribute("aria-label", t("btnPhoto"));
    driveBtn.lastChild.textContent = t("viewDrive");
    driveExit.lastChild.textContent = t("driveExit");
    driveHint.textContent = t(window.matchMedia("(pointer: coarse)").matches ? "driveHintTouch" : "driveHintKeys");
    for (const [b, k] of [[padLeft, "driveLeft"], [padRight, "driveRight"], [padGas, "driveGas"], [padBrake, "driveBrake"]]) {
      b.setAttribute("aria-label", t(k));
      b.title = t(k);
    }
    walkPhoto.title = t("btnPhoto");
    photoHint.textContent = t("photoHint");
    photoStop.textContent = t("photoStop");
    photoTitle.textContent = t("photoDone");
    photoNote.textContent = t("photoNote");
    photoSave.textContent = t("photoSave");
    photoBack.textContent = t("photoBack");
    if (root.classList.contains("is-lost")) loadText.textContent = t("v3dLost");
    hourOut.textContent = hourText(hour);
    slider.setAttribute("aria-valuetext", hourText(hour));
    if (lot) {
      title.textContent = t("lotTitle", { n: lot.number });
      sub.textContent = `${t("blockName", { b: lot.block })}, ${lot.frontage.street}`;
      renderDesigns();
    }
    if (scene) { scene.relabel(); if (scene.canvas) scene.canvas.setAttribute("aria-label", `${t("v3dTitle")} ${lot ? lot.number : ""}`); }
  }

  function renderDesigns() {
    designs.replaceChildren();
    for (const d of DESIGNS) {
      const ok = fits[d.id] && fits[d.id].ok;
      const on = d.id === design;
      const card = h("button", {
        type: "button", role: "radio", class: `dcard${ok ? "" : " is-off"}`, "data-id": d.id,
        "aria-checked": String(on), "aria-disabled": ok ? null : "true", tabindex: on || (!design && ok) ? "0" : "-1",
      },
      svg("0 0 48 28", ELEVATIONS[d.id], "dcard__elev"),
      h("span", { class: "dcard__name" }, d.name),
      ok
        ? h("span", { class: "dcard__meta" },
          h("span", { class: "dcard__area" }, `${d.area_m2}`, h("small", {}, " m²")),
          h("span", { class: "dcard__rooms" }, h("span", {}, bedsText(d.beds)), h("span", {}, bathsText(d.baths))))
        : h("span", { class: "dcard__warn" }, t("notRecommended")));
      designs.append(card);
    }
    nofit.hidden = DESIGNS.some((d) => fits[d.id] && fits[d.id].ok);
    renderStats();
    renderCta();
  }

  function renderStats() {
    const d = design && DESIGNS.find((x) => x.id === design);
    stats.hidden = !d;
    if (!d) { statsList.replaceChildren(); return; }
    const s = designStats(lot, d);
    const pct = `${Number.isInteger(s.coveragePct) ? s.coveragePct : s.coveragePct.toFixed(1)}${getLang() === "es" ? " %" : "%"}`;
    // built area and rooms repeat the chosen card; on phones only the rest is shown
    const item = (dt, dd, dup) => h("div", { class: `v3d__stat${dup ? " is-dup" : ""}` }, h("dt", {}, dt), h("dd", {}, dd));
    statsTitle.textContent = t("statsTitle", { design: d.name });
    statsList.replaceChildren(
      item(t("statLot"), `${fmtArea(lot.area_m2)} m²`, true),
      item(t("statBuilt"), `${fmtArea(s.built)} m²`, true),
      item(t("statRooms"), `${bedsText(s.beds)} · ${bathsText(s.baths)}`, true),
      item(t("statParking"), t(s.parking === 1 ? "parking1" : "parkingN", { n: s.parking })),
      item(t("statCoverage"), pct),
      item(t("statGarden"), `${fmtArea(s.garden)} m²`));
  }

  function renderCta() {
    if (!interestControl || !lot) { cta.replaceChildren(); return; }
    cta.replaceChildren(interestControl(lot, design, "btn btn--primary v3d__interest"));
  }

  function syncControls() {
    for (const [v, b] of Object.entries(viewBtns)) b.setAttribute("aria-pressed", String(v === view));
    layoutBtn.setAttribute("aria-pressed", String(cutaway));
    layoutBtn.disabled = !design;
    photoBtn.hidden = !(scene && scene.canPhoto);
    const two = !!(scene && design && scene.floors > 1);
    floors.hidden = !(cutaway && two);
    for (const b of floorBtns) b.setAttribute("aria-pressed", String(Number(b.dataset.floor) === floor));
    hourOut.textContent = hourText(hour);
    slider.value = String(hour);
    slider.setAttribute("aria-valuetext", hourText(hour));
    slider.style.setProperty("--k", String((hour - 6) / 12));
  }

  // ------------------------------------------------------------------ insets
  function updateInsets() {
    if (!scene || root.hidden) return;
    const H = window.innerHeight;
    const wide = window.matchMedia(`(min-width: ${CONFIG.wideMin}px)`).matches;
    if (wide) {
      const d = dock.getBoundingClientRect();
      scene.setInsets({ top: 0, left: d.right, right: 0, bottom: 0 });
    } else {
      const b = bar.getBoundingClientRect(), d = dock.getBoundingClientRect();
      scene.setInsets({ top: b.bottom, left: 0, right: 0, bottom: H - d.top });
    }
  }
  window.addEventListener("resize", () => requestAnimationFrame(updateInsets));

  // ------------------------------------------------------------------ loading
  async function load() {
    if (scene) return scene;
    if (loading) return loading;
    loading = (async () => {
      root.classList.add("is-loading");
      retry.hidden = true;
      const setP = (p) => {
        progress.style.setProperty("--p", String(p));
        loadText.textContent = p < 1 ? t("v3dLoading", { p: Math.round(p * 100) }) : t("v3dPreparing");
      };
      setP(0);
      // Fetch the engine ourselves to show real progress; the module import below is then
      // served from the HTTP cache (jsDelivr sends immutable, year-long cache headers).
      const res = await fetch(THREE_URL);
      if (!res.ok || !res.body) throw new Error(`three ${res.status}`);
      const reader = res.body.getReader();
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        got += value.length;
        setP(Math.min(0.96, got / THREE_BYTES));
      }
      setP(1);
      const mod = await import("./scene.js");
      const s = mod.createScene(stage, site, {
        label: (k) => t(k), hour,
        onContextLost: () => {
          root.classList.add("is-lost");
          loadText.textContent = t("v3dLost");
        },
        onContextRestored: () => root.classList.remove("is-lost"),
        onAssetProgress: (p) => {
          progress.style.setProperty("--p", String(p));
          loadText.textContent = t("v3dMaterials", { p: Math.round(p * 100) });
        },
      });
      if (!s.supported) return null;
      await s.ready;
      if (new URLSearchParams(location.search).has("debug")) window.__v3d = s; // tooling: camera control for screenshots
      scene = s;
      return s;
    })();
    try {
      return await loading;
    } finally {
      loading = null;
    }
  }

  // ------------------------------------------------------------------ enter / exit
  async function enter(theLot) {
    if (!webglAvailable()) { onUnsupported(); return false; }
    lot = theLot;
    fits = Object.fromEntries(DESIGNS.map((d) => [d.id, fitDesign(lot, d)]));
    const pref = design && fits[design] && fits[design].ok ? design : null;
    design = pref || (DESIGNS.find((d) => fits[d.id].ok) || {}).id || null;
    view = "orbit"; cutaway = false; floor = 0;
    if (root.hidden) returnFocus = document.activeElement;
    root.hidden = false;
    document.body.classList.add("in-3d");
    // the map, search and card beneath leave the tab order and the accessibility tree
    app.inert = true;
    relabel();
    syncControls();
    root.focus({ preventScroll: true }); // announces the lot; Tab reaches "Volver al plano" first
    let s = null;
    try {
      s = await load();
    } catch {
      loadText.textContent = t("v3dLoadError");
      retry.hidden = false;
      return false;
    }
    if (!s) { exit(); onUnsupported(); return false; }
    // let the loader paint "Preparando la escena…" before the synchronous scene build
    if (root.classList.contains("is-loading")) await new Promise((r) => setTimeout(r, 60));
    if (lot !== theLot || root.hidden) return false; // closed or switched meanwhile
    root.classList.remove("is-loading");
    updateInsets();
    // Tooling-only query parameters (screenshots, demos): ?design=ceiba&hour=9&view=street&layout=1
    const q = new URLSearchParams(location.search);
    if (q.get("design") && fits[q.get("design")]?.ok) design = q.get("design");
    if (q.get("hour") && Number.isFinite(Number(q.get("hour")))) hour = Math.min(18, Math.max(6, Number(q.get("hour"))));
    s.setHour(hour);
    design = s.open(lot, design);
    if (["street", "aerial"].includes(q.get("view"))) { view = q.get("view"); s.setView(view); }
    if (q.get("layout") === "1" && design) {
      cutaway = true; s.setCutaway(true); view = s.view;
      if (q.get("floor") === "1") { floor = 1; s.setFloor(1); }
    }
    relabel();
    syncControls();
    root.classList.add("show-hint");
    setTimeout(() => root.classList.remove("show-hint"), 4200);
    requestAnimationFrame(updateInsets);
    return true;
  }

  function exit() {
    if (root.hidden) return;
    if (walking) endWalkUi();
    if (driving) endDriveUi();
    root.hidden = true;
    root.classList.remove("show-hint", "is-lost");
    document.body.classList.remove("in-3d");
    app.inert = false;
    endPhoto();
    if (scene) scene.close();
    lot = null;
    // back to "Ver en 3D" (the card may re-render first, so look it up after a frame)
    const prev = returnFocus;
    returnFocus = null;
    // retry briefly: the card re-renders after the hash change, sometimes a few frames later
    let tries = 0;
    const restore = () => {
      const btn = document.querySelector('#card:not([hidden]) [data-action="3d"]');
      const target = btn || (prev && prev.isConnected ? prev : null);
      const lostFocus = !document.activeElement || document.activeElement === document.body || root.contains(document.activeElement);
      if (!lostFocus) return;
      if (target) target.focus({ preventScroll: true });
      if ((!btn || document.activeElement !== btn) && ++tries < 12) setTimeout(restore, 60);
    };
    setTimeout(restore, 0);
  }

  // ------------------------------------------------------------------ events
  back.addEventListener("click", () => onRequestClose());
  cta.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-action='interest']");
    if (b && lot && onInterest) onInterest(lot, design);
  });
  retry.addEventListener("click", () => { if (lot) enter(lot); });
  designs.addEventListener("click", (e) => {
    const b = e.target.closest(".dcard");
    if (!b || b.getAttribute("aria-disabled") === "true" || !scene) return;
    design = scene.setDesign(b.getAttribute("data-id"));
    renderDesigns();
    syncControls();
    designs.querySelector(`[data-id="${design}"]`)?.focus({ preventScroll: true });
  });
  designs.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    const ok = DESIGNS.filter((d) => fits[d.id] && fits[d.id].ok).map((d) => d.id);
    if (!ok.length || !scene) return;
    e.preventDefault();
    const i = ok.indexOf(design);
    const step = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
    design = scene.setDesign(ok[(i + step + ok.length) % ok.length]);
    renderDesigns();
    syncControls();
    designs.querySelector(`[data-id="${design}"]`)?.focus({ preventScroll: true });
  });
  slider.addEventListener("input", () => {
    hour = Number(slider.value);
    if (scene) scene.setHour(hour);
    syncControls();
  });
  for (const [v, b] of Object.entries(viewBtns)) {
    b.addEventListener("click", () => {
      view = v;
      if (v === "street" && cutaway) { cutaway = false; if (scene) scene.setCutaway(false); }
      if (scene) scene.setView(v);
      syncControls();
    });
  }
  layoutBtn.addEventListener("click", () => {
    cutaway = !cutaway;
    if (scene) { scene.setCutaway(cutaway); view = scene.view; }
    syncControls();
  });
  for (const b of floorBtns) {
    b.addEventListener("click", () => {
      floor = Number(b.dataset.floor);
      if (scene) scene.setFloor(floor);
      syncControls();
    });
  }
  stage.addEventListener("pointerdown", () => root.classList.remove("show-hint"));
  root.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    if (!photoPane.hidden) endPhoto();
    else if (walking) stopWalkMode();
    else if (driving) stopDriveMode();
    else onRequestClose();
  });

  // ------------------------------------------------------------------ realistic photo
  let job = null;
  const setPhotoP = (p) => {
    photoFill.style.setProperty("--p", String(p));
    photoText.textContent = t("photoWorking", { p: Math.round(p * 100) });
  };
  async function startPhoto() {
    if (!scene || !scene.canPhoto || job || !lot) return;
    root.classList.add("is-photo");
    photoPane.hidden = false;
    photoImg.hidden = true;
    photoWork.hidden = false;
    photoDone.hidden = true;
    setPhotoP(0);
    photoStop.focus({ preventScroll: true });
    const small = window.matchMedia("(max-width: 700px)").matches;
    job = scene.photo({ samples: small ? 120 : 300, maxSeconds: small ? 35 : 45, onProgress: setPhotoP });
    if (!job) { endPhoto(); return; }
    const forLot = lot;
    try {
      const url = await job.done;
      if (!url || lot !== forLot || photoPane.hidden) return;
      photoImg.src = url;
      photoImg.alt = t("photoNote");
      photoImg.hidden = false;
      photoSave.href = url;
      photoSave.download = `villas-de-polanco-lote-${lot.block}-${lot.number}.jpg`.toLowerCase();
      photoWork.hidden = true;
      photoDone.hidden = false;
      photoBack.focus({ preventScroll: true });
    } catch (err) {
      console.error(err);
      endPhoto();
    } finally {
      job = null;
      scene.endPhoto();
    }
  }
  function endPhoto() {
    if (job) { job.cancel(); job = null; if (scene) scene.endPhoto(); }
    root.classList.remove("is-photo");
    photoPane.hidden = true;
    photoImg.removeAttribute("src");
    photoSave.setAttribute("href", "#");
    if (!root.hidden) photoBtn.focus({ preventScroll: true });
  }
  photoBtn.addEventListener("click", startPhoto);

  // ------------------------------------------------------------------ walk-through
  let walking = false, walkPoll = 0;
  const keys = new Set();
  function sendKeys() {
    if (!scene) return;
    const k = (a, b) => (keys.has(a) || keys.has(b) ? 1 : 0);
    const y = k("KeyW", "ArrowUp") - k("KeyS", "ArrowDown");
    const x = k("KeyD", "ArrowRight") - k("KeyA", "ArrowLeft");
    scene.walkMove(x, y);
    scene.walkRun(keys.has("ShiftLeft") || keys.has("ShiftRight"));
  }
  function updateDoorBtn() {
    if (!scene || !walking) return;
    const st = scene.walkState();
    walkDoor.hidden = !st.door;
    walkDoor.lastChild.textContent = t(st.open ? "doorClose" : "doorOpen");
  }
  async function startWalkMode() {
    if (!scene || walking || driving || job) return;
    if (!(await scene.startWalk())) return;
    walking = true;
    cutaway = false;
    root.classList.add("is-walk");
    walkBtn.setAttribute("aria-pressed", "true");
    walkHud.hidden = false;
    syncControls();
    walkPoll = setInterval(updateDoorBtn, 200);
    walkExit.focus({ preventScroll: true });
  }
  function endWalkUi() {
    walking = false;
    clearInterval(walkPoll);
    keys.clear();
    root.classList.remove("is-walk");
    walkBtn.setAttribute("aria-pressed", "false");
    walkHud.hidden = true;
    walkDoor.hidden = true;
  }
  function stopWalkMode() {
    if (!walking) return;
    endWalkUi();
    if (scene) scene.stopWalk();
    view = "orbit";
    syncControls();
    walkBtn.focus({ preventScroll: true });
  }
  walkBtn.addEventListener("click", startWalkMode);
  walkExit.addEventListener("click", stopWalkMode);
  walkDoor.addEventListener("click", () => { if (scene) { scene.walkUse(); updateDoorBtn(); setTimeout(updateDoorBtn, 700); } });
  walkPhoto.addEventListener("click", startPhoto);
  window.addEventListener("keydown", (e) => {
    if (!walking || !photoPane.hidden) return;
    if (["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ShiftLeft", "ShiftRight"].includes(e.code)) {
      e.preventDefault(); keys.add(e.code); sendKeys();
    } else if ((e.code === "KeyE" || e.code === "Space") && scene) {
      e.preventDefault(); scene.walkUse(); setTimeout(updateDoorBtn, 50);
    }
  });
  window.addEventListener("keyup", (e) => { if (keys.delete(e.code)) sendKeys(); });
  window.addEventListener("blur", () => { if (keys.size) { keys.clear(); sendKeys(); } });
  // look: drag anywhere on the view; a quick tap uses the door in front
  let look = null;
  stage.addEventListener("pointerdown", (e) => {
    if (!walking) return;
    look = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now() };
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener("pointermove", (e) => {
    if (!walking || !look || e.pointerId !== look.id) return;
    const k = e.pointerType === "touch" ? 0.0065 : 0.0042;
    scene.walkLook((e.clientX - look.x) * k, (e.clientY - look.y) * k);
    look.x = e.clientX; look.y = e.clientY;
  });
  const endLook = (e) => {
    if (!look || e.pointerId !== look.id) return;
    const tap = Math.hypot(e.clientX - look.x0, e.clientY - look.y0) < 8 && performance.now() - look.t < 350;
    look = null;
    if (tap && walking && scene) { scene.walkUse(); setTimeout(updateDoorBtn, 50); }
  };
  stage.addEventListener("pointerup", endLook);
  stage.addEventListener("pointercancel", endLook);
  // joystick (touch): drag the knob; up walks forward
  let stickId = null;
  const stickMove = (e) => {
    const r = stick.getBoundingClientRect();
    let x = e.clientX - (r.left + r.width / 2), y = e.clientY - (r.top + r.height / 2);
    const max = r.width / 2 - 8, d = Math.hypot(x, y);
    if (d > max) { x *= max / d; y *= max / d; }
    knob.style.transform = `translate(${x}px, ${y}px)`;
    const n = Math.min(1, d / max);
    scene.walkMove(x / max, -y / max);
    scene.walkRun(n > 0.95);
  };
  stick.addEventListener("pointerdown", (e) => {
    if (!walking || !scene) return;
    e.stopPropagation();
    stickId = e.pointerId;
    stick.setPointerCapture(e.pointerId);
    stickMove(e);
  });
  stick.addEventListener("pointermove", (e) => { if (e.pointerId === stickId) stickMove(e); });
  const stickEnd = (e) => {
    if (e.pointerId !== stickId) return;
    stickId = null;
    knob.style.transform = "";
    if (scene) { scene.walkMove(0, 0); scene.walkRun(false); }
  };
  stick.addEventListener("pointerup", stickEnd);
  stick.addEventListener("pointercancel", stickEnd);
  // ------------------------------------------------------------------ drive
  let driving = false, drivePoll = 0;
  const dkeys = new Set();
  const held = { left: 0, right: 0, gas: 0, brake: 0 }; // touch pads: number of fingers on each
  function sendDrive() {
    if (!scene) return;
    const k = (...c) => (c.some((x) => dkeys.has(x)) ? 1 : 0);
    const gas = Math.max(k("KeyW", "ArrowUp"), held.gas ? 1 : 0);
    const back = Math.max(k("KeyS", "ArrowDown"), held.brake ? 1 : 0);
    const left = Math.max(k("KeyA", "ArrowLeft"), held.left ? 1 : 0);
    const right = Math.max(k("KeyD", "ArrowRight"), held.right ? 1 : 0);
    scene.driveInput({ throttle: gas - back, steer: left - right, brake: dkeys.has("Space") });
  }
  function updateSpeed() {
    if (!scene || !driving) return;
    const st = scene.driveState();
    driveSpeed.textContent = `${Math.round(st.kmh)} km/h${st.reverse ? " · R" : ""}`;
  }
  async function startDriveMode() {
    if (!scene || driving || job) return;
    if (walking) stopWalkMode();
    if (!(await scene.startDrive())) return;
    driving = true;
    cutaway = false;
    root.classList.add("is-walk", "is-drive");
    driveBtn.setAttribute("aria-pressed", "true");
    driveHud.hidden = false;
    syncControls();
    updateSpeed();
    drivePoll = setInterval(updateSpeed, 250);
    driveExit.focus({ preventScroll: true });
  }
  function endDriveUi() {
    driving = false;
    clearInterval(drivePoll);
    dkeys.clear();
    for (const k of Object.keys(held)) held[k] = 0;
    for (const b of [padLeft, padRight, padGas, padBrake]) b.classList.remove("is-down");
    root.classList.remove("is-walk", "is-drive");
    driveBtn.setAttribute("aria-pressed", "false");
    driveHud.hidden = true;
  }
  function stopDriveMode() {
    if (!driving) return;
    endDriveUi();
    if (scene) scene.stopDrive();
    view = "orbit";
    syncControls();
    driveBtn.focus({ preventScroll: true });
  }
  driveBtn.addEventListener("click", startDriveMode);
  driveExit.addEventListener("click", stopDriveMode);
  window.addEventListener("keydown", (e) => {
    if (!driving || !photoPane.hidden) return;
    if (["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
      e.preventDefault(); dkeys.add(e.code); sendDrive();
    }
  });
  window.addEventListener("keyup", (e) => { if (dkeys.delete(e.code)) sendDrive(); });
  window.addEventListener("blur", () => { if (dkeys.size) { dkeys.clear(); sendDrive(); } });
  // touch pads: hold to press; each pad follows its own finger, so gas and steering work together
  for (const b of [padLeft, padRight, padGas, padBrake]) {
    const k = b.dataset.pad;
    const pointers = new Set();
    const down = (e) => {
      if (!driving) return;
      e.preventDefault();
      pointers.add(e.pointerId);
      try { b.setPointerCapture(e.pointerId); } catch { /* already released */ }
      held[k] = pointers.size;
      b.classList.add("is-down");
      sendDrive();
    };
    const up = (e) => {
      if (!pointers.delete(e.pointerId)) return;
      held[k] = pointers.size;
      if (!pointers.size) b.classList.remove("is-down");
      sendDrive();
    };
    b.addEventListener("pointerdown", down);
    b.addEventListener("pointerup", up);
    b.addEventListener("pointercancel", up);
    b.addEventListener("lostpointercapture", up);
    b.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  photoStop.addEventListener("click", () => { if (job) job.stop(); });
  photoBack.addEventListener("click", endPhoto);

  relabel();
  return {
    enter, exit, relabel,
    get isOpen() { return !root.hidden; },
    get scene() { return scene; },
  };
}
