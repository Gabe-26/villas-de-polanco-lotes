// Entry: wires the map, lot card, search, hash routing and language toggle.
import { CONFIG } from "./config.js";
import { t, setLang, getLang, fmtArea } from "./i18n.js";
import { createMap } from "./map.js";
import { parseHash, lotHash, distToPolygon, dist, lotDims, streetShapes } from "./geo.js";
import { createView3D, webglAvailable } from "./view3d.js";
import { leadText, leadUrl } from "./lead.js";

export function findLot(site, id) {
  if (!site || !id) return null;
  return site.lots.find((l) => l.id === id) || null;
}

/** Search lots by "A-12", "a12", "L 7", "12", "comercial 7". Exact matches first. */
export function searchLots(site, query, limit = 8) {
  const q = String(query || "")
    .toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/\b(lote|lot|poligono|block)\b/g, "")
    .replace(/[\s_.#]+/g, "")
    .trim();
  if (!q) return [];
  let m;
  let pool = [];
  let num = "";
  if ((m = q.match(/^(?:com|comercial|commercial)-?(\d*)$/))) {
    num = m[1];
    pool = site.lots.filter((l) => l.kind === "commercial");
  } else if ((m = q.match(/^([a-l])-?(\d*)$/))) {
    num = m[2];
    pool = site.lots.filter((l) => l.block.toLowerCase() === m[1]);
  } else if ((m = q.match(/^(\d+)$/))) {
    num = m[1];
    pool = site.lots.filter((l) => l.number === String(Number(num)));
  } else {
    return [];
  }
  const n = num ? String(Number(num)) : "";
  const hits = pool.filter((l) => !n || l.number.startsWith(n));
  hits.sort((a, b) => {
    const ea = a.number === n ? 0 : 1, eb = b.number === n ? 0 : 1;
    if (ea !== eb) return ea - eb;
    if (a.kind !== b.kind) return a.kind === "residential" ? -1 : 1;
    return Number(a.number) - Number(b.number) || a.block.localeCompare(b.block);
  });
  return hits.slice(0, limit);
}

// ---------------------------------------------------------------------------

const $ = (sel, root = document) => root.querySelector(sel);
const fmt1 = (v) => v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const round10 = (d) => Math.max(10, Math.round(d / 10) * 10);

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

const ICONS = {
  cube: "M12 2.8 20 7.4v9.2l-8 4.6-8-4.6V7.4L12 2.8Zm0 0v0M4 7.4l8 4.6 8-4.6M12 12v9.2",
  chat: "M20 11.5a8 8 0 0 1-11.8 7L4 20l1.5-4.1A8 8 0 1 1 20 11.5Z",
  share: "M12 3v12M7.5 7.5 12 3l4.5 4.5M5 13v6.5h14V13",
  leaf: "M5 19c8 0 14-5 14-15C9 4 5 9 5 15v4Zm0 0 7-7",
  close: "M6 6l12 12M18 6 6 18",
};
function icon(name) {
  const NS = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  s.setAttribute("class", "icon");
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", ICONS[name]);
  s.appendChild(p);
  return s;
}

// --- Actions (Task 6 implements lead + share) ---

/**
 * Opens the 3D lot view. Pushes "#lote-x-n-3d" so browser Back returns to the map with
 * the card open. Without WebGL the card says so and keeps working.
 */
export function open3D(lot) {
  if (!lot || lot.kind !== "residential") return;
  if (state.no3d || !webglAvailable()) { markNo3D(); return; }
  const hash = `${lotHash(lot)}-3d`;
  if (location.hash !== hash) {
    try { history.pushState({ v3d: true }, "", hash); } catch { location.hash = hash; return; }
  }
  enter3D(lot);
}

function enter3D(lot) {
  if (!state.view3d) {
    state.view3d = createView3D({
      site: state.site,
      onRequestClose: close3D,
      onUnsupported: markNo3D,
      onInterest,
      interestControl,
    });
  }
  Promise.resolve(state.view3d.enter(lot)).catch((err) => { console.error(err); toast(t("no3d"), 5200); });
}

function close3D() {
  if (history.state && history.state.v3d) { history.back(); return; } // hashchange closes it
  if (state.view3d) state.view3d.exit(); // returns focus to "Ver en 3D"
  if (state.lot) setHash(lotHash(state.lot));
}

function markNo3D() {
  state.no3d = true;
  if (state.view3d) state.view3d.exit();
  if (state.lot) {
    if (parseHash(location.hash).view) setHash(lotHash(state.lot));
    renderCard(state.lot);
  }
  toast(t("no3d"), 5200);
}

/**
 * "Me interesa". With CONFIG.whatsapp set, the button is a plain wa.me link and this is
 * not called. Without it, a small dialog shows the ready message to copy and send; it
 * never claims anything was sent.
 */
export function onInterest(lot, designId = null) {
  if (!lot) return;
  openCopyDialog("lead", leadText(lot, designId, getLang()));
}

/** "Compartir": copies the lot's deep link (the map card, not the 3D view). */
export async function onShare(lot) {
  if (!lot) return;
  const url = shareUrl(lot);
  if (await copyText(url)) toast(t("linkCopied"));
  else openCopyDialog("share", url, { failed: true });
}

export function shareUrl(lot) {
  return location.origin + location.pathname + lotHash(lot);
}

/** Clipboard write; call it straight from the click so the user activation still holds. */
async function copyText(text) {
  try {
    if (!navigator.clipboard || !navigator.clipboard.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Attributes for a "Me interesa" control: a link to wa.me when the number is configured,
 * otherwise a button handled by onInterest.
 */
export function interestControl(lot, designId, cls) {
  const href = leadUrl(lot, designId, getLang());
  const kids = [icon("chat"), h("span", {}, t("btnInterest"))];
  return href
    ? h("a", { class: cls, href, target: "_blank", rel: "noopener", "data-action": "interest" }, ...kids)
    : h("button", { type: "button", class: cls, "data-action": "interest", "aria-haspopup": "dialog" }, ...kids);
}

let dialog = null;
function copyDialog() {
  if (dialog) return dialog;
  const title = h("h2", { class: "sheet__title", id: "sheet-title" });
  const lead = h("p", { class: "sheet__lead", id: "sheet-lead" });
  const text = h("textarea", { class: "sheet__text", readonly: true, rows: "3", spellcheck: "false", "aria-labelledby": "sheet-title", "aria-describedby": "sheet-lead" });
  const status = h("p", { class: "sheet__status", role: "status" });
  const copy = h("button", { type: "button", class: "btn btn--primary sheet__copy", autofocus: true }, h("span", {}));
  const close = h("button", { type: "button", class: "btn btn--ghost sheet__close" }, h("span", {}));
  const x = h("button", { type: "button", class: "icon-btn sheet__x" }, icon("close"));
  const el = h("dialog", { class: "sheet", "aria-labelledby": "sheet-title" },
    x, title, lead, text, status, h("div", { class: "sheet__actions" }, copy, close));
  document.body.append(el);
  const selectAll = () => {
    text.focus({ preventScroll: true });
    text.setSelectionRange(0, text.value.length);
  };
  copy.addEventListener("click", async () => {
    const ok = await copyText(text.value);
    status.textContent = ok ? t(el.dataset.mode === "share" ? "linkCopied" : "leadCopied") : t("copyManual");
    status.classList.toggle("is-ok", ok);
    if (!ok) selectAll();
  });
  close.addEventListener("click", () => el.close());
  x.addEventListener("click", () => el.close());
  // a tap on the backdrop closes it
  el.addEventListener("click", (e) => { if (e.target === el) el.close(); });
  dialog = { el, title, lead, text, status, copy, close, x, selectAll };
  return dialog;
}

function labelDialog() {
  if (!dialog) return;
  const { el, title, lead, copy, close, x } = dialog;
  const share = el.dataset.mode === "share";
  title.textContent = t(share ? "shareTitle" : "leadTitle");
  lead.textContent = t(share ? "shareLead" : "leadLead");
  copy.firstChild.textContent = t(share ? "copyLink" : "copyLead");
  close.firstChild.textContent = t("close");
  x.setAttribute("aria-label", t("close"));
}

function openCopyDialog(mode, value, { failed = false } = {}) {
  const d = copyDialog();
  d.el.dataset.mode = mode;
  labelDialog();
  d.text.rows = mode === "share" ? 2 : 3;
  d.text.value = value;
  d.status.textContent = failed ? t("copyManual") : "";
  d.status.classList.remove("is-ok");
  if (!d.el.open) d.el.showModal();
  if (failed) d.selectAll();
}

// ---------------------------------------------------------------------------

let toastTimer = 0;
export function toast(msg, ms = 2600) {
  const el = $("#toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("is-on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("is-on"), ms);
}

const state = { site: null, map: null, lot: null, entrance: null, view3d: null, no3d: false };

function lotFacts(lot) {
  const site = state.site;
  const dims = lotDims(lot, streetShapes(site, lot.frontage.street));
  let green = null, gd = Infinity;
  for (const g of site.green) {
    const d = distToPolygon(lot.centroid, g.polygon);
    if (d < gd) { gd = d; green = g; }
  }
  return {
    frontage: dims.frontage,
    depth: dims.depth,
    entrance: state.entrance ? round10(dist(lot.centroid, state.entrance)) : null,
    green, greenDist: round10(gd),
  };
}

function greenName(g) {
  const n = (g.name.match(/(\d+)\s*$/) || [])[1] || "";
  return t(g.kind === "ecologica" ? "greenEcologica" : "greenRecreativa", { n });
}

export function renderCard(lot) {
  const body = $("#card-body");
  const f = lotFacts(lot);
  const commercial = lot.kind === "commercial";
  const title = commercial ? t("commercialTitle", { n: lot.number }) : t("lotTitle", { n: lot.number });
  const sub = commercial ? t("commercialZone") : t("blockName", { b: lot.block });

  const fact = (dt, dd, extra) => h("div", { class: "fact" }, h("dt", {}, dt), h("dd", {}, dd, extra || null));

  const parts = [
    h("div", { class: "card__head" },
      h("div", { class: "card__id" },
        h("h2", { id: "card-title", class: "card__title" }, title),
        h("p", { class: "card__sub" }, h("span", {}, sub), h("span", { class: "pill" }, t("statusAvailable")))),
      h("p", { class: "card__area" },
        h("span", { class: "card__area-num" }, fmtArea(lot.area_m2, getLang())),
        h("span", { class: "card__area-unit" }, "m²"),
        h("span", { class: "card__area-caption" }, t("areaCaption")))),
    h("dl", { class: "facts" },
      f.frontage > 0
        ? (f.depth !== null
          ? fact(t("dimsLabel"), t("dimsValue", { w: fmt1(f.frontage), d: fmt1(f.depth) }))
          : fact(t("frontLabel"), t("frontValue", { w: fmt1(f.frontage) })))
        : null,
      fact(t("streetLabel"), lot.frontage.street),
      f.entrance !== null ? fact(t("entranceLabel"), t("metres", { d: f.entrance })) : null,
      f.green ? fact(t("greenLabel"), t("metres", { d: f.greenDist }), h("small", {}, greenName(f.green))) : null),
    lot.flags && lot.flags.protection_zone_adjacent
      ? h("p", { class: "note" }, icon("leaf"), h("span", {}, t("protectionNote")))
      : null,
    h("p", { class: "fine" }, t("approxNote")),
    !commercial && state.no3d ? h("p", { class: "note note--no3d", role: "status" }, t("no3d")) : null,
    h("div", { class: `actions${commercial || state.no3d ? " actions--commercial" : ""}` },
      commercial || state.no3d ? null : h("button", { type: "button", class: "btn btn--primary", "data-action": "3d" }, icon("cube"), h("span", {}, t("btn3d"))),
      interestControl(lot, null, `btn ${commercial || state.no3d ? "btn--primary" : "btn--ink"}`),
      h("button", { type: "button", class: "btn btn--ghost", "data-action": "share" }, icon("share"), h("span", {}, t("btnShare")))),
  ];
  body.replaceChildren(...parts.filter(Boolean));
}

function isWide() {
  return window.matchMedia(`(min-width: ${CONFIG.wideMin}px)`).matches;
}

function updateInsets() {
  const map = state.map;
  if (!map) return;
  const card = $("#card");
  const open = !card.hidden;
  const H = window.innerHeight;
  if (isWide()) {
    const panel = $("#panel").getBoundingClientRect();
    const right = open ? window.innerWidth - card.getBoundingClientRect().left : 0;
    map.setInsets({ top: 16, left: panel.right + 8, right: right + 8, bottom: 56 });
  } else {
    const top = $("#panel").getBoundingClientRect().bottom + 6;
    const bottom = open ? H - card.getBoundingClientRect().top : H - $("#legend").getBoundingClientRect().top + 6;
    map.setInsets({ top, left: 0, right: 0, bottom });
  }
}

function setHash(hash) {
  const url = hash || location.pathname + location.search;
  if ((hash || "") === location.hash) return;
  try {
    history.replaceState(null, "", url);
  } catch {
    if (hash) location.hash = hash;
  }
}

function openLot(lot, { zoom = false, keepHash = false } = {}) {
  // From the zoomed-out overview, a tap also brings the lot close enough to read.
  if (state.map.scale < 1.45) zoom = true;
  state.lot = lot;
  state.map.select(lot.id);
  renderCard(lot);
  const card = $("#card");
  const wasHidden = card.hidden;
  card.hidden = false;
  document.body.classList.add("card-open");
  if (!keepHash) setHash(lotHash(lot));
  requestAnimationFrame(() => {
    updateInsets();
    if (zoom) state.map.focus(lot.id);
    else state.map.reveal(lot.id);
    if (wasHidden) card.classList.add("is-entering");
    requestAnimationFrame(() => card.classList.remove("is-entering"));
  });
}

function closeCard() {
  state.lot = null;
  state.map.select(null);
  $("#card").hidden = true;
  document.body.classList.remove("card-open");
  setHash("");
  requestAnimationFrame(updateInsets);
}

function handleHash() {
  const p = parseHash(location.hash);
  const in3D = state.view3d && state.view3d.isOpen;
  if (p.type !== "lot") {
    if (in3D) state.view3d.exit();
    if (state.lot) closeCard();
    return;
  }
  const lot = findLot(state.site, p.id);
  if (!lot) {
    if (in3D) state.view3d.exit();
    if (state.lot) closeCard();
    toast(t("notFound"), 3600);
    setHash("");
    state.map.fitAll();
    return;
  }
  const want3D = p.view === "3d" && lot.kind === "residential";
  if (!want3D && in3D) state.view3d.exit();
  if (!state.lot || state.lot.id !== lot.id || !want3D) openLot(lot, { zoom: true, keepHash: want3D });
  if (want3D) {
    if (state.no3d || !webglAvailable()) markNo3D();
    else enter3D(lot);
  }
}

// --- search ---------------------------------------------------------------

function resultLabel(lot) {
  return lot.kind === "commercial"
    ? t("resultCommercial", { n: lot.number })
    : t("resultLot", { n: lot.number, b: lot.block });
}

function renderResults(q) {
  const list = $("#results");
  const input = $("#q");
  const hits = searchLots(state.site, q);
  list.replaceChildren();
  if (!q.trim()) {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    return hits;
  }
  if (!hits.length) {
    list.append(h("li", { class: "results__none" }, t("searchNone", { q: q.trim() })));
  } else {
    for (const lot of hits) {
      list.append(h("li", {},
        h("button", { type: "button", class: "result", "data-id": lot.id },
          h("span", { class: "result__code" }, lot.kind === "commercial" ? `L-${lot.number}` : `${lot.block}-${lot.number}`),
          h("span", { class: "result__label" }, resultLabel(lot)),
          h("span", { class: "result__area" }, `${fmtArea(lot.area_m2, getLang())} m²`))));
    }
  }
  list.hidden = false;
  input.setAttribute("aria-expanded", "true");
  return hits;
}

function pickResult(lot) {
  const input = $("#q");
  input.value = "";
  renderResults("");
  input.blur();
  openLot(lot, { zoom: true });
}

function wireSearch() {
  const form = $("#search");
  const input = $("#q");
  const list = $("#results");
  input.addEventListener("input", () => renderResults(input.value));
  input.addEventListener("focus", () => { if (input.value) renderResults(input.value); });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const hits = searchLots(state.site, input.value);
    if (hits.length) pickResult(hits[0]);
    else renderResults(input.value);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { input.value = ""; renderResults(""); }
    if (e.key === "ArrowDown") { const b = list.querySelector("button"); if (b) { e.preventDefault(); b.focus(); } }
  });
  list.addEventListener("keydown", (e) => {
    const items = [...list.querySelectorAll("button")];
    const i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown" && i < items.length - 1) { e.preventDefault(); items[i + 1].focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); (i > 0 ? items[i - 1] : input).focus(); }
    if (e.key === "Escape") { input.focus(); input.value = ""; renderResults(""); }
  });
  list.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-id]");
    if (!b) return;
    const lot = findLot(state.site, b.getAttribute("data-id"));
    if (lot) pickResult(lot);
  });
  document.addEventListener("pointerdown", (e) => {
    if (!form.contains(e.target)) { list.hidden = true; input.setAttribute("aria-expanded", "false"); }
  });
}

// --- language ---------------------------------------------------------------

function applyLang() {
  document.documentElement.lang = getLang();
  for (const n of document.querySelectorAll("[data-i18n]")) n.textContent = t(n.getAttribute("data-i18n"));
  for (const n of document.querySelectorAll("[data-i18n-aria]")) n.setAttribute("aria-label", t(n.getAttribute("data-i18n-aria")));
  for (const n of document.querySelectorAll("[data-i18n-ph]")) n.setAttribute("placeholder", t(n.getAttribute("data-i18n-ph")));
  for (const b of document.querySelectorAll("[data-lang]")) b.setAttribute("aria-pressed", String(b.getAttribute("data-lang") === getLang()));
  if (state.site) {
    const lots = state.site.lots;
    $("#stats").textContent = t("stats", {
      lots: lots.filter((l) => l.kind === "residential").length,
      com: lots.filter((l) => l.kind === "commercial").length,
      ha: fmt1(state.site.meta.area_m2 / 10000),
    });
  }
  if (state.map) state.map.relabel();
  if (state.lot) renderCard(state.lot);
  if (state.view3d) state.view3d.relabel();
  labelDialog();
  const q = $("#q");
  if (q && q.value) renderResults(q.value);
}

function initLang() {
  let stored = null;
  try { stored = localStorage.getItem(CONFIG.storageKey); } catch { /* storage unavailable */ }
  setLang(stored || CONFIG.defaultLang);
  for (const b of document.querySelectorAll("[data-lang]")) {
    b.addEventListener("click", () => {
      setLang(b.getAttribute("data-lang"));
      try { localStorage.setItem(CONFIG.storageKey, getLang()); } catch { /* ignore */ }
      applyLang();
    });
  }
  applyLang();
}

// --- scale bar ----------------------------------------------------------------

function updateScale(k) {
  const bar = $("#scalebar");
  if (!bar) return;
  const target = 96 / k; // metres in ~96 px
  const nice = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((n) => n >= target * 0.62) || 1000;
  bar.style.setProperty("--w", `${Math.round(nice * k)}px`);
  $("#scalebar-label").textContent = `${nice} m`;
}

// --- boot ---------------------------------------------------------------------

async function boot() {
  initLang();
  const svg = $("#map");
  let site;
  try {
    const res = await fetch(CONFIG.siteData);
    if (!res.ok) throw new Error(String(res.status));
    site = await res.json();
  } catch {
    $("#loading").textContent = t("loadError");
    return;
  }
  state.site = site;
  applyLang();

  const map = createMap(svg, site, {
    label: (k, v) => t(k, v),
    onSelect: (lot) => {
      if (state.lot && state.lot.id === lot.id) return;
      openLot(lot);
    },
    onView: ({ k }) => updateScale(k),
  });
  state.map = map;
  state.entrance = map.entrance;
  document.body.classList.add("is-ready");
  $("#loading").hidden = true;
  svg.classList.add("is-intro");
  setTimeout(() => svg.classList.remove("is-intro"), 2200);

  const north = $("#north");
  if (north) north.style.setProperty("--rot", `${-(site.meta.north_deg || 0)}deg`);

  updateInsets();
  map.fitAll(false);

  $("#zoom-in").addEventListener("click", () => map.zoomBy(1.6));
  $("#zoom-out").addEventListener("click", () => map.zoomBy(1 / 1.6));
  $("#zoom-reset").addEventListener("click", () => map.fitAll());
  $("#card-close").addEventListener("click", closeCard);
  $("#card").addEventListener("click", (e) => {
    const b = e.target.closest("[data-action]");
    if (!b || !state.lot || b.tagName === "A") return; // wa.me links just open
    const a = b.getAttribute("data-action");
    if (a === "3d") open3D(state.lot);
    else if (a === "interest") onInterest(state.lot);
    else if (a === "share") onShare(state.lot);
  });
  document.addEventListener("keydown", (e) => {
    if (state.view3d && state.view3d.isOpen) return;
    if (dialog && dialog.el.open) return; // Escape closes the dialog, not the card
    if (e.key === "Escape" && state.lot && !$("#search").contains(document.activeElement)) closeCard();
  });

  let lastWide = isWide();
  window.addEventListener("resize", () => {
    updateInsets();
    if (isWide() !== lastWide) { lastWide = isWide(); if (!state.lot) map.fitAll(false); }
  });
  window.addEventListener("hashchange", handleHash);
  wireSearch();
  handleHash();
}

if (typeof document !== "undefined" && document.querySelector("[data-app]")) {
  boot();
}
