// 3D lot scene: one WebGL canvas showing the chosen lot, its street and neighbours, and
// one of the three illustrative houses.
//
// COORDINATES. Site data is in metres with +x = east (E) and +y = true north (N)
// (site.meta.north_deg = 0). three.js world: x = E, y = up, z = −N. So north is −z, and a
// sun at azimuth a (degrees clockwise from true north) and elevation e shines from
//   dir = (sin a · cos e,  sin e,  −cos a · cos e).
// Houses are built in a lot-frame (x along the street, z into the lot; see
// houses-build.js) and placed with scene-env.frameMatrix.
//
// Rendering is on demand: the loop runs only while the camera moves or something animates.
// The people on the sidewalks and the traffic keep a light loop going (about 30 frames a
// second when idle) unless the system asks for reduced motion.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { realismTier, loadRealism } from "./realism.js";
import { foliageKit } from "./foliage.js";
import { DESIGNS, fitDesign, buildHouse, disposeHouse, materialKit, POOL_DEPTH } from "./houses.js";
import { sunPosition, frontageFrame, toLocal, toWorld, centroid } from "./geo.js";
import { makeTextures } from "./textures.js";
import { webglAvailable } from "./webgl.js";
import { roadMap } from "./drive.js";
import { createLife } from "./life.js";
import { createTraffic } from "./traffic.js";
import {
  ENV_MATS, buildEnvironment, buildGarden, makeSky, paintSky, skyPalette, frameMatrix, rectInside, disposeTree,
} from "./scene-env.js";

const DEG = Math.PI / 180;
const BASE_Y = 0.15; // top of the lot's lawn slab


const easeInOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const easeOut = (k) => 1 - Math.pow(1 - k, 3);

/**
 * createScene(container, site, opts) → {supported, open, setDesign, setHour, setView,
 * setCutaway, setInsets, relabel, close, dispose, debug}.
 * opts: webgl:false forces the unsupported path; animate:false skips camera flights;
 * label(key) translates room names; onChange() is called after design/view changes.
 */
export function createScene(container, site, opts = {}) {
  const noop = () => {};
  const stub = {
    supported: false, open: () => null, setDesign: noop, setHour: noop, setView: noop,
    setCutaway: noop, setFloor: noop, setInsets: noop, relabel: noop, close: noop, dispose: noop, debug: null,
  };
  if (opts.webgl === false || !webglAvailable()) return stub;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  } catch {
    return stub;
  }
  const mobile = window.matchMedia("(max-width: 700px)").matches;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const animate = opts.animate ?? !reduced;
  const label = opts.label || ((k) => k);
  const lat = site.meta.lat ?? 13.2;
  const north = site.meta.north_deg || 0;

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const canvas = renderer.domElement;
  canvas.className = "v3d-canvas";
  canvas.setAttribute("role", "img");
  container.append(canvas);
  // Context loss (GPU reset, too many contexts): stop drawing and tell the overlay; on
  // restore, rebuild the same lot, design, view and plan state.
  let lost = false;
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    lost = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (opts.onContextLost) opts.onContextLost();
  });
  canvas.addEventListener("webglcontextrestored", () => {
    lost = false;
    if (S.lot) {
      const keep = { lot: S.lot, design: S.design, view: S.view, cutaway: S.cutaway, floor: S.floor, pose: currentPose() };
      open(keep.lot, keep.design, { fly: false, cutaway: keep.cutaway, floor: keep.floor });
      S.view = keep.view;
      setPose(keep.pose);
      controls.update();
      kick();
    }
    if (opts.onContextRestored) opts.onContextRestored();
  });

  const labelLayer = document.createElement("div");
  labelLayer.className = "v3d-labels";
  labelLayer.setAttribute("aria-hidden", "true");
  container.append(labelLayer);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.3, 4000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.screenSpacePanning = false;
  controls.maxPolarAngle = Math.PI / 2 - 0.012;
  controls.minDistance = 3;
  controls.maxDistance = 260;
  controls.zoomToCursor = false;

  const hemi = new THREE.HemisphereLight(0xcfe0ec, 0xa8946c, 0.6);
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.castShadow = true;
  const sm = mobile ? 1024 : 2048;
  sun.shadow.mapSize.set(sm, sm);
  Object.assign(sun.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34, near: 1, far: 400 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.045;
  scene.add(hemi, sun, sun.target);
  scene.fog = new THREE.Fog(0xe2e6e1, 60, 680);

  // ---------------------------------------------------------------- realism tier
  // hq: photographic materials, HDR sky light, sky photo; plus ambient occlusion on
  // larger screens. lite: the procedural look (weak phones, or ?lite).
  let tier = opts.tier || realismTier(renderer);
  let real = null;
  const ready = tier === "hq"
    ? loadRealism(renderer, opts.onAssetProgress).then((r) => { real = r; }).catch((err) => { console.warn("realism assets", err); tier = "lite"; })
    : Promise.resolve();
  let composer = null, gtao = null;
  if (tier === "hq" && !mobile && !new URLSearchParams(location.search).has("noao")) {
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    gtao = new GTAOPass(scene, camera, 1, 1);
    gtao.blendIntensity = 0.85;
    gtao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.4, thickness: 1.2, scale: 1.0, samples: 12 });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    composer.addPass(gtao);
    composer.addPass(new OutputPass());
  }
  // ---------------------------------------------------------------- state
  const S = {
    lot: null, frame: null, fits: null, design: null, hour: opts.hour ?? 15.5,
    view: "orbit", cutaway: false, floor: 0, photo: false, insets: { top: 0, right: 0, bottom: 0, left: 0 },
    tex: null, kit: null, env: null, sky: null, envRT: null,
    holder: null, house: null, garden: null, labels: [],
    centre: [0, 0], houseCentre: [0, 0], sunDir: new THREE.Vector3(0, 1, 0),
  };
  const anims = new Set();
  // walk-through state (declared early: resize() reads it during setup)
  let walker = null, walkRaf = 0, walkLast = 0, walkDirty = false;
  const walkSaved = {};
  // the neighbourhood's own movement (people), drawn about 30 times a second when idle
  let lifeRaf = 0, lifeLast = 0, lifeAcc = 0;
  // drive mode state
  let driver = null, driveRaf = 0, driveLast = 0, driveDirty = false;
  const driveSaved = {};
  let raf = 0, alive = true, baseFov = 38;

  // ---------------------------------------------------------------- loop
  function kick() {
    if (!raf && alive && S.lot && !lost) raf = requestAnimationFrame(tick);
  }
  function tick(now) {
    raf = 0;
    let busy = false;
    for (const a of [...anims]) {
      if (a.t0 === undefined) a.t0 = now;
      const k = Math.min(1, (now - a.t0) / a.dur);
      a.fn(a.ease ? a.ease(k) : k);
      if (k >= 1) { anims.delete(a); if (a.done) a.done(); } else busy = true;
    }
    const moved = controls.enabled ? controls.update() : false;
    renderNow();
    if (busy || moved || anims.size) kick();
  }
  function renderNow() {
    if (S.photo) return; // a photo render owns the canvas
    if (S.env && S.env.town) S.env.town.update(camera); // near houses get full detail
    if (composer) composer.render();
    else renderer.render(scene, camera);
    updateLabels();
  }
  function run(dur, fn, { ease = easeInOut, done } = {}) {
    const a = { dur: Math.max(1, dur), fn, ease, done };
    anims.add(a);
    kick();
    return a;
  }

  controls.addEventListener("change", () => {
    // keep the target near the lot and above ground
    const t = controls.target;
    const c = new THREE.Vector2(S.centre[0], -S.centre[1]);
    const d = new THREE.Vector2(t.x, t.z).sub(c);
    if (d.length() > 45) { d.setLength(45); t.x = c.x + d.x; t.z = c.y + d.y; }
    t.y = Math.min(8, Math.max(0, t.y));
    kick();
  });
  controls.addEventListener("start", () => { for (const a of [...anims]) if (a.camera) anims.delete(a); kick(); });

  // ---------------------------------------------------------------- sizing
  function size() {
    const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight);
    return [w, h];
  }
  function visibleAspect() {
    const [Wd, Hd] = size();
    const { top: T, right: R, bottom: B, left: L } = S.insets;
    return Math.max(1, Wd - L - R) / Math.max(1, Hd - T - B);
  }
  /** Vertical field of view (degrees) of the visible band for a view. */
  function viewFov(view) {
    const portrait = visibleAspect() < 0.85;
    return view === "street" ? (portrait ? 64 : 54) : portrait ? 50 : 38;
  }
  function applyView(fov = null) {
    const [Wd, Hd] = size();
    const { top: T, right: R, bottom: B, left: L } = S.insets;
    const vh = Math.max(1, Hd - T - B);
    if (fov !== null) baseFov = fov;
    const cx = (L + Wd - R) / 2, cy = (T + Hd - B) / 2;
    const fullW = 2 * Math.max(cx, Wd - cx), fullH = 2 * Math.max(cy, Hd - cy);
    camera.aspect = fullW / fullH;
    // keep the visible band's vertical field of view at baseFov
    camera.fov = (2 * Math.atan(Math.tan((baseFov * DEG) / 2) * (fullH / vh))) / DEG;
    camera.setViewOffset(fullW, fullH, fullW / 2 - cx, fullH / 2 - cy, Wd, Hd);
    camera.updateProjectionMatrix();
  }
  function resize() {
    if (S.photo) return; // the tracer owns the canvas size until the photo ends
    const [w, h] = size();
    renderer.setSize(w, h);
    if (composer) composer.setSize(w, h);
    if (walker) { walkCamera(); walkDirty = true; return; }
    if (driver) { walkCamera(); driveDirty = true; return; }
    applyView(viewFov(S.view));
    if (S.lot) renderNow();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  // ---------------------------------------------------------------- sun & sky
  function applySun() {
    const { az, el } = sunPosition(lat, S.hour);
    const b = (az - north) * DEG, e = Math.max(el, 2.5) * DEG;
    S.sunDir.set(Math.sin(b) * Math.cos(e), Math.sin(e), -Math.cos(b) * Math.cos(e));
    const pal = skyPalette(THREE, el);
    sun.color.copy(pal.sun);
    sun.intensity = pal.sunI;
    hemi.color.copy(pal.hemiSky);
    hemi.groundColor.copy(pal.hemiGround);
    hemi.intensity = 0.32 + 0.2 * Math.min(1, Math.max(0, el / 45));
    if (real) {
      // turn the sky photo (and its light) so its sun stands where our sun is
      const phiSun = Math.atan2(S.sunDir.z, S.sunDir.x);
      const th = real.sunPhi - phiSun;
      scene.backgroundRotation.set(0, th, 0);
      scene.environmentRotation.set(0, th, 0);
      const k = Math.max(0, Math.min(1, (el - 2) / 40));
      scene.environmentIntensity = 0.35 + 0.45 * k;
      scene.backgroundIntensity = 0.55 + 0.45 * k;
      hemi.intensity = 0.05;
      sun.intensity = pal.sunI * 0.9;
    } else {
      scene.fog.color.copy(pal.horizon);
    }
    placeSun();
    if (S.sky && !real) paintSky(S.sky, pal, S.sunDir);
  }
  /** The shadow frustum (±34 m) follows the house (or the car while driving). */
  function placeSun() {
    const hc = S.shadowAt || S.houseCentre || S.centre;
    const c = new THREE.Vector3(hc[0], 0, -hc[1]);
    sun.target.position.copy(c);
    sun.position.copy(c).addScaledVector(S.sunDir, 160);
    sun.target.updateMatrixWorld();
  }

  function buildEnvMap() {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const groundMat = new THREE.MeshBasicMaterial({ color: 0x8c8660 });
    const ground = new THREE.Mesh(new THREE.CircleGeometry(1400, 24).rotateX(-Math.PI / 2), groundMat);
    ground.position.y = -1;
    const sky = S.sky;
    const skyParent = sky.parent;
    envScene.add(sky, ground);
    sky.position.set(0, 0, 0);
    const rt = pmrem.fromScene(envScene, 0.035, 0.1, 3000);
    envScene.remove(sky, ground);
    if (skyParent) skyParent.add(sky);
    ground.geometry.dispose(); groundMat.dispose(); pmrem.dispose();
    return rt;
  }

  // ---------------------------------------------------------------- camera poses
  function fitDistance(radius, fovDeg) {
    const v = fovDeg * DEG, hz = 2 * Math.atan(Math.tan(v / 2) * visibleAspect());
    return radius / Math.sin(Math.min(v, hz) / 2);
  }
  function streetTheta() {
    const [ix, iy] = S.frame.inward;
    return Math.atan2(-ix, iy); // three.js Spherical theta of the street-side direction
  }
  function pose(view) {
    const f = S.frame, hc = S.houseCentre;
    const fit = S.design && S.fits[S.design];
    const d = fit && fit.ok ? DESIGNS.find((x) => x.id === S.design) : null;
    if (view === "aerial") {
      const r = 0.5 * Math.max(f.width, Math.min(f.depth, 48)) + 12;
      const fov = viewFov("aerial");
      return { target: new THREE.Vector3(S.centre[0], 0, -S.centre[1]), radius: fitDistance(r, fov), phi: 0.16, theta: streetTheta(), fov };
    }
    if (view === "street") {
      const sw = S.env ? S.env.streetWidth : 11;
      const hx = fit && fit.ok ? fit.offset[0] + d.footprint.w / 2 : f.width / 2;
      const hy = fit && fit.ok ? fit.offset[1] : 6;
      const eye = toWorld(f, [hx - 4.5, -(sw - 0.8)]);
      const look = toWorld(f, [hx, hy + 2]);
      const target = new THREE.Vector3(look[0], 1.65, -look[1]);
      const off = new THREE.Vector3(eye[0], 1.65, -eye[1]).sub(target);
      const sph = new THREE.Spherical().setFromVector3(off);
      return { target, radius: sph.radius, phi: Math.min(sph.phi, controls.maxPolarAngle), theta: sph.theta, fov: viewFov("street") };
    }
    const size2 = d ? Math.hypot(d.footprint.w + 10, d.footprint.d + 12) : Math.hypot(Math.min(f.width, 30), Math.min(f.depth, 36));
    const r = Math.min(23, Math.max(11.5, size2 * 0.43));
    const fov = viewFov("orbit");
    return { target: new THREE.Vector3(hc[0], d ? 2.2 : 0.5, -hc[1]), radius: fitDistance(r, fov), phi: 63 * DEG, theta: streetTheta() + 0.58, fov };
  }
  function currentPose() {
    const off = camera.position.clone().sub(controls.target);
    const s = new THREE.Spherical().setFromVector3(off);
    return { target: controls.target.clone(), radius: s.radius, phi: s.phi, theta: s.theta, fov: baseFov };
  }
  function setPose(p) {
    if (p.fov && Math.abs(p.fov - baseFov) > 1e-3) applyView(p.fov);
    controls.target.copy(p.target);
    camera.position.setFromSpherical(new THREE.Spherical(p.radius, p.phi, p.theta)).add(p.target);
    camera.lookAt(p.target);
  }
  function flyTo(to, dur) {
    for (const a of [...anims]) if (a.camera) anims.delete(a);
    controls.enabled = true; // a cancelled flight never ran its done()
    if (!animate || dur <= 0) { setPose(to); controls.update(); kick(); return; }
    const from = currentPose();
    let dTheta = to.theta - from.theta;
    while (dTheta > Math.PI) dTheta -= 2 * Math.PI;
    while (dTheta < -Math.PI) dTheta += 2 * Math.PI;
    controls.enabled = false;
    const a = run(dur, (k) => {
      setPose({
        target: from.target.clone().lerp(to.target, k),
        radius: Math.exp(Math.log(from.radius) + (Math.log(to.radius) - Math.log(from.radius)) * k),
        phi: from.phi + (to.phi - from.phi) * k,
        theta: from.theta + dTheta * k,
        fov: to.fov ? from.fov + (to.fov - from.fov) * k : from.fov,
      });
    }, { done: () => { controls.enabled = true; controls.update(); kick(); } });
    a.camera = true;
  }

  // ---------------------------------------------------------------- house & garden
  function clearHouse() {
    if (S.holder) { disposeHouse(S.house); scene.remove(S.holder); S.holder = null; S.house = null; }
    if (S.garden) { S.garden.dispose(); S.garden = null; }
    S.labels = [];
    labelLayer.replaceChildren();
  }

  function rearSpace(fit, d) {
    const local = S.lot.polygon.map((p) => toLocal(S.frame, p));
    const [ox, oy] = fit.offset, { w, d: dd } = d.footprint;
    for (const depth of [POOL_DEPTH, 3.2]) {
      if (rectInside(local, ox - 0.8, oy + dd, ox + w + 0.8, oy + dd + depth + 0.15)) return depth;
    }
    return 0;
  }

  function place(id, { grow = true } = {}) {
    clearHouse();
    const fit = id && S.fits[id];
    if (!fit || !fit.ok) {
      S.design = null;
      S.houseCentre = S.centre;
      S.garden = buildGarden(THREE, S.kit, S.lot, S.frame, null);
      scene.add(S.garden.group);
      applySun();
      kick();
      return null;
    }
    const d = DESIGNS.find((x) => x.id === id);
    S.design = id;
    const rs = id === "pacifico" ? rearSpace(fit, d) : 0;
    const house = buildHouse(THREE, id, { kit: S.kit, cutaway: S.cutaway, floor: S.floor, rearSpace: rs });
    const holder = new THREE.Group();
    holder.name = "house-holder";
    holder.matrixAutoUpdate = false;
    holder.matrix.copy(frameMatrix(THREE, S.frame, fit.offset[0], fit.offset[1], BASE_Y));
    holder.add(house);
    scene.add(holder);
    holder.updateMatrixWorld(true);
    S.holder = holder; S.house = house;
    const c = toWorld(S.frame, [fit.offset[0] + d.footprint.w / 2, fit.offset[1] + d.footprint.d / 2]);
    S.houseCentre = c;
    const extraDepth = rs >= POOL_DEPTH ? POOL_DEPTH : rs >= 3.2 ? 2.4 : 0;
    S.garden = buildGarden(THREE, S.kit, S.lot, S.frame, {
      offset: fit.offset, w: d.footprint.w, d: d.footprint.d, site: house.userData.site, extraDepth,
    });
    scene.add(S.garden.group);
    // room labels for "Ver distribución", one set per floor
    const fy = house.userData.floorY;
    for (const r of house.userData.rooms) {
      const el = document.createElement("span");
      el.className = "v3d-label";
      el.textContent = label(r.name_key);
      el.dataset.key = r.name_key;
      el.dataset.floor = String(r.floor);
      labelLayer.append(el);
      S.labels.push({ el, floor: r.floor, at: new THREE.Vector3(r.at[0], fy[r.floor] ?? fy[0], r.at[1]) });
    }
    labelLayer.classList.toggle("is-on", S.cutaway);
    syncLayers(false);
    applySun();
    if (grow && animate) {
      house.scale.set(1, 0.02, 1);
      run(650, (k) => { house.scale.y = Math.max(0.02, k); }, { ease: easeOut });
    } else {
      kick();
    }
    return id;
  }

  const _v = new THREE.Vector3();
  function updateLabels() {
    if (!S.cutaway || !S.house || !S.labels.length) return;
    const [w, h] = size();
    S.house.updateMatrixWorld();
    const f = planFloor();
    for (const L of S.labels) {
      if (L.floor !== f) { L.el.style.visibility = "hidden"; continue; }
      _v.copy(L.at).applyMatrix4(S.house.matrixWorld).project(camera);
      const vis = _v.z < 1 && Math.abs(_v.x) < 1.1 && Math.abs(_v.y) < 1.1;
      L.el.style.visibility = vis ? "" : "hidden";
      if (vis) L.el.style.transform = `translate(${((_v.x + 1) / 2) * w}px, ${((1 - _v.y) / 2) * h}px) translate(-50%, -50%)`;
    }
  }

  // ---------------------------------------------------------------- cutaway
  /** Floor shown in plan view: 0 ground, 1 upper (only for two-storey designs). */
  function planFloor() {
    const n = S.house ? S.house.userData.floors : 1;
    return Math.min(S.floor, n - 1);
  }
  /** Roof shows outside plan view; the upper floor shows outside plan view or on its plan. */
  function syncLayers(anim = true) {
    if (!S.house) return;
    fadeLayer("roof", S.house.userData.roofParts, !S.cutaway, anim);
    fadeLayer("upper", S.house.userData.upperParts, !S.cutaway || planFloor() === 1, anim);
  }
  const fadeAnims = {};
  function fadeLayer(name, parts, show, anim) {
    if (fadeAnims[name]) { anims.delete(fadeAnims[name]); fadeAnims[name] = null; }
    if (!parts.length) return;
    const mats = [...new Set(parts.map((m) => m.material))];
    const settled = mats.every((m) => m.opacity === (show ? (m.userData.base ?? m.opacity) : 0)) && parts.every((p) => p.visible === show);
    if (settled) return;
    for (const m of mats) {
      if (m.userData.base === undefined) m.userData.base = m.opacity;
      m.transparent = true;
      m.needsUpdate = true;
    }
    if (show) for (const p of parts) p.visible = true;
    const from = mats.map((m) => m.opacity / (m.userData.base || 1));
    const to = show ? 1 : 0;
    const finish = () => {
      for (const m of mats) {
        m.opacity = m.userData.base * to;
        if (show) { m.transparent = m.userData.base < 1; m.depthWrite = m.userData.base >= 1 ? true : m.depthWrite; m.needsUpdate = true; }
      }
      if (!show) for (const p of parts) p.visible = false;
    };
    if (!animate || !anim) { finish(); kick(); return; }
    fadeAnims[name] = run(380, (k) => { mats.forEach((m, i) => { m.opacity = m.userData.base * (from[i] + (to - from[i]) * k); }); }, {
      ease: easeOut, done: () => { fadeAnims[name] = null; finish(); },
    });
  }

  // ---------------------------------------------------------------- public API
  function open(lot, designId, { fly = true, cutaway = false, floor = 0 } = {}) {
    close();
    S.lot = lot;
    S.frame = frontageFrame(lot);
    S.centre = lot.centroid || centroid(lot.polygon);
    S.houseCentre = S.centre;
    S.fits = Object.fromEntries(DESIGNS.map((d) => [d.id, fitDesign(lot, d)]));
    S.cutaway = cutaway;
    S.floor = floor;
    labelLayer.classList.toggle("is-on", cutaway);
    S.view = "orbit";
    S.tex = makeTextures(THREE, { anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()) });
    if (real) S.tex.pbr = real.tex;
    S.kit = materialKit(THREE, S.tex, ENV_MATS);
    S.kit.hq = !!real;
    if (real) {
      if (!S.foliage) S.foliage = foliageKit(THREE, Math.min(8, renderer.capabilities.getMaxAnisotropy()));
      S.kit.foliage = S.foliage;
    }
    // phones and low-memory devices: fewer detailed neighbours, and only the far blocks' cost
    S.env = buildEnvironment(THREE, S.kit, site, lot, { light: tier === "lite" || mobile });
    scene.add(S.env.group);
    // people on the sidewalks (and the streets' map the car drives on)
    S.env.roadMap = roadMap(S.env.roads, { highway: S.env.highway, lamps: S.env.lamps });
    S.life = createLife(THREE, S.env.roadMap, S.env.roads, { people: tier === "lite" || mobile ? 18 : 34, centre: S.centre });
    S.env.group.add(S.life.group);
    S.traffic = createTraffic(THREE, S.env.roadMap, S.env.roads, { cars: tier === "lite" || mobile ? 6 : 10, centre: S.centre });
    S.env.group.add(S.traffic.group);
    S.sky = makeSky(THREE, S.kit);
    if (real) {
      S.sky.visible = false;
      scene.background = real.background;
      scene.environment = real.envRT.texture;
      scene.fog.color.setRGB(...real.horizon, THREE.SRGBColorSpace);
      scene.fog.near = 140; scene.fog.far = 1300;
      renderer.toneMappingExposure = 1.12;
      applySun();
    } else {
      applySun();
      S.envRT = buildEnvMap();
      scene.environment = S.envRT.texture;
      scene.environmentIntensity = 0.42;
    }
    scene.add(S.sky);
    S.sky.position.set(S.centre[0], 0, -S.centre[1]);
    const chosen = S.fits[designId] && S.fits[designId].ok ? designId : (DESIGNS.find((d) => S.fits[d.id].ok) || {}).id || null;
    place(chosen, { grow: false });
    applyView(viewFov("orbit"));
    const end = pose("orbit");
    if (animate && fly) {
      setPose({ target: end.target.clone(), radius: 210, phi: 0.02, theta: 0, fov: end.fov });
      flyTo(end, 1600);
    } else {
      setPose(end);
      controls.update();
    }
    kick();
    lifeLoop();
    return chosen;
  }

  function setDesign(id) {
    if (!S.lot || id === S.design) return S.design;
    const fit = S.fits[id];
    if (!fit || !fit.ok) return S.design;
    const before = S.houseCentre;
    place(id);
    if (S.view === "orbit" && (Math.abs(before[0] - S.houseCentre[0]) > 0.5 || Math.abs(before[1] - S.houseCentre[1]) > 0.5)) {
      const p = currentPose();
      p.target = pose("orbit").target;
      flyTo(p, 500);
    }
    return S.design;
  }

  function setHour(h) {
    S.hour = Math.min(18, Math.max(6, Number(h)));
    if (!S.lot) return;
    applySun();
    kick();
  }

  function setView(v) {
    if (!S.lot || !["orbit", "street", "aerial"].includes(v)) return;
    S.view = v;
    controls.minDistance = v === "street" ? 1 : 3;
    flyTo(pose(v), 1100);
  }

  function setCutaway(on) {
    on = !!on;
    if (on === S.cutaway) return;
    S.cutaway = on;
    labelLayer.classList.toggle("is-on", on);
    syncLayers();
    if (on && S.lot) {
      // look down into the rooms
      const p = currentPose();
      const flying = [...anims].some((a) => a.camera);
      if (flying || p.phi > 50 * DEG || S.view === "street") {
        const o = pose("orbit");
        flyTo({ ...o, phi: 34 * DEG, radius: o.radius * 0.95 }, 900);
        S.view = "orbit";
      }
    }
    kick();
  }

  /** Plan floor for "Ver distribución": 0 = planta baja, 1 = planta alta. */
  function setFloor(f) {
    S.floor = f === 1 ? 1 : 0;
    if (!S.lot) return;
    syncLayers();
    kick();
  }

  function setInsets(ins) {
    S.insets = { top: 0, right: 0, bottom: 0, left: 0, ...ins };
    applyView();
    if (S.lot) renderNow();
  }

  // ---------------------------------------------------------------- walk-through
  // First person at eye height: walk the lot, climb the porch, open doors, go inside.
  function walkCamera() {
    const [w, h] = size();
    camera.clearViewOffset();
    camera.aspect = w / h;
    camera.fov = w / h < 0.85 ? 74 : 62;
    camera.near = 0.05;
    camera.updateProjectionMatrix();
  }
  const LIGHT_I = { ceiling: 5.5, pendant: 4.5, lamp: 1.6 };
  /** Move the indoor light pool to the fixtures nearest the walker (same floor first). */
  function placeLights(force = false) {
    const pool = walkSaved.pool;
    if (!walker || !pool || !pool.length) return false;
    const now = performance.now();
    if (!force && now - walkSaved.lightT < 250) return false;
    walkSaved.lightT = now;
    const p = walker.position;
    const near = walkSaved.fixtures
      .map((f) => ({ f, d: Math.hypot(f.w.x - p.x, f.w.z - p.z) + Math.abs(f.w.y - (p.y + 1.6)) * 3 }))
      .sort((a, b) => a.d - b.d).slice(0, pool.length);
    let changed = false;
    pool.forEach((L, i) => {
      const n = near[i];
      const I = n ? LIGHT_I[n.f.kind] || 4 : 0;
      if (n && !L.position.equals(n.f.w)) { L.position.copy(n.f.w); changed = true; }
      if (L.intensity !== I) { L.intensity = I; changed = true; }
    });
    return changed;
  }

  /** Runs every frame while walking; draws only when the view changed. */
  function walkLoop() {
    walkLast = performance.now();
    const step = (now) => {
      walkRaf = 0;
      if (!walker || S.photo) return;
      const dt = (now - walkLast) / 1000;
      walkLast = now;
      const lit = placeLights();
      if (walker.update(dt) || walkDirty || lit) {
        walkDirty = false;
        walker.applyCamera(camera);
        renderNow();
      }
      walkRaf = requestAnimationFrame(step);
    };
    walkRaf = requestAnimationFrame(step);
  }
  async function startWalk() {
    if (!S.lot || walker || S.photo) return false;
    const { createWalker } = await import("./walk.js");
    if (!S.lot || walker) return false;
    if (S.cutaway) { S.cutaway = false; labelLayer.classList.remove("is-on"); syncLayers(false); }
    for (const a of [...anims]) if (a.camera) anims.delete(a);
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    controls.enabled = false;
    // start on the path a few metres in front of the door (or the lot's frontage), facing in
    let p, q;
    if (S.house) {
      const [dx, dz] = S.house.userData.site.door;
      S.house.updateMatrixWorld(true);
      p = new THREE.Vector3(dx, 0, dz - 3.2).applyMatrix4(S.house.matrixWorld);
      q = new THREE.Vector3(dx, 0, dz + 3).applyMatrix4(S.house.matrixWorld);
    } else {
      const a = toWorld(S.frame, [S.frame.width / 2, 2.5]), b = toWorld(S.frame, [S.frame.width / 2, 12]);
      p = new THREE.Vector3(a[0], 0, -a[1]); q = new THREE.Vector3(b[0], 0, -b[1]);
    }
    walkSaved.pose = currentPose();
    // indoors the sun can't reach: a soft bounce from floors and walls (like daylight
    // reflected inside a room) keeps ceilings and corners from going black
    walkSaved.hemi = { i: hemi.intensity, c: hemi.color.clone(), g: hemi.groundColor.clone() };
    hemi.color.set(0xeef1f2); hemi.groundColor.set(0xd9cdb6); hemi.intensity = 0.75;
    walker = createWalker({
      roots: [S.env.group, S.garden && S.garden.group, S.holder].filter(Boolean),
      doors: S.house ? S.house.userData.doors : [],
      doorParent: S.house,
      start: new THREE.Vector3(p.x, 0.7, p.z),
      yaw: Math.atan2(-(q.x - p.x), -(q.z - p.z)),
      bounds: { x: S.centre[0], z: -S.centre[1], r: 70 },
    });
    // indoor lights: four point lights moved to the fixtures nearest the walker
    walkSaved.fixtures = S.house ? S.house.userData.lights.map((l) => ({
      kind: l.kind, w: new THREE.Vector3(l.x, l.y, l.z).applyMatrix4(S.house.matrixWorld),
    })) : [];
    walkSaved.pool = walkSaved.fixtures.length ? Array.from({ length: 4 }, () => {
      const L = new THREE.PointLight(0xffe0b8, 0, 7, 2);
      scene.add(L);
      return L;
    }) : [];
    walkSaved.lightT = 0;
    placeLights(true);
    walkCamera();
    walker.update(0.016);
    walker.applyCamera(camera);
    renderNow();
    walkLoop();
    return true;
  }
  function stopWalk() {
    if (!walker) return;
    if (walkRaf) cancelAnimationFrame(walkRaf);
    walkRaf = 0;
    walker.dispose();
    walker = null;
    for (const L of walkSaved.pool || []) { scene.remove(L); L.dispose(); }
    walkSaved.pool = null;
    if (walkSaved.hemi) { hemi.intensity = walkSaved.hemi.i; hemi.color.copy(walkSaved.hemi.c); hemi.groundColor.copy(walkSaved.hemi.g); walkSaved.hemi = null; }
    camera.near = 0.3;
    applyView(viewFov("orbit"));
    S.view = "orbit";
    if (S.lot) {
      setPose(walkSaved.pose || pose("orbit"));
      controls.enabled = true;
      controls.update();
      renderNow();
    }
  }
  function walkLook(dx, dy) { if (walker) { walker.look(dx, dy); walkDirty = true; } }
  function walkMove(x, y) { if (walker) walker.setMove(x, y); }
  function walkRun(on) { if (walker) walker.setRun(on); }
  /** Open or close the door in front; returns true when there was one. */
  function walkUse() {
    if (!walker) return false;
    const d = walker.doorAhead();
    if (d) walker.toggleDoor(d);
    return !!d;
  }
  /** {door: a door is within reach, open: it is open} for the HUD. */
  function walkState() {
    if (!walker) return { door: false, open: false };
    const d = walker.doorAhead();
    return { door: !!d, open: d ? walker.isOpen(d) : false };
  }

  // ---------------------------------------------------------------- life
  function lifeLoop() {
    if (lifeRaf || !animate) return;
    lifeLast = performance.now();
    const step = (now) => {
      lifeRaf = 0;
      if (!S.life || !S.lot || S.photo || lost || !alive) return;
      const dt = Math.min(0.1, (now - lifeLast) / 1000);
      lifeLast = now;
      if (S.traffic) S.traffic.update(dt, camera, driver, S.life.people);
      const cars = S.traffic ? S.traffic.cars.filter((c) => c.r) : [];
      if (driver) cars.push(driver.state);
      S.life.update(dt, camera, cars);
      if (walker) walkDirty = true;
      else if (driver) driveDirty = true;
      else {
        lifeAcc += dt;
        if (lifeAcc >= 1 / 30) { lifeAcc = 0; if (!raf) renderNow(); }
      }
      lifeRaf = requestAnimationFrame(step);
    };
    lifeRaf = requestAnimationFrame(step);
  }

  // ---------------------------------------------------------------- drive
  // His own car on the street in front of the lot, with a chase camera.
  const chase = { pos: new THREE.Vector3(), look: new THREE.Vector3(), tPos: new THREE.Vector3(), tLook: new THREE.Vector3(), fwd: new THREE.Vector3() };
  function chaseTarget() {
    const st = driver.state, f = driver.forward(chase.fwd);
    const back = 6.4 + Math.min(2.2, Math.abs(st.v) * 0.14);
    chase.tPos.set(st.x, st.z + 2.5, -st.y).addScaledVector(f, -back);
    chase.tLook.set(st.x, st.z + 1.1, -st.y).addScaledVector(f, 2.8);
  }
  function driveLoop() {
    driveLast = performance.now();
    const step = (now) => {
      driveRaf = 0;
      if (!driver || S.photo) return;
      const dt = Math.min(0.1, (now - driveLast) / 1000);
      driveLast = now;
      const moved = driver.update(dt);
      chaseTarget();
      const settle = chase.pos.distanceToSquared(chase.tPos) > 1e-4 || chase.look.distanceToSquared(chase.tLook) > 1e-4;
      if (moved || settle || driveDirty) {
        driveDirty = false;
        chase.pos.lerp(chase.tPos, 1 - Math.exp(-dt * 4));
        chase.look.lerp(chase.tLook, 1 - Math.exp(-dt * 8));
        camera.position.copy(chase.pos);
        camera.lookAt(chase.look);
        const st = driver.state, sa = S.shadowAt;
        if (!sa || Math.hypot(sa[0] - st.x, sa[1] - st.y) > 4) { S.shadowAt = [st.x, st.y]; placeSun(); }
        renderNow();
      }
      driveRaf = requestAnimationFrame(step);
    };
    driveRaf = requestAnimationFrame(step);
  }
  async function startDrive() {
    if (!S.lot || driver || walker || S.photo || !S.env || !S.env.roads) return false;
    const { roadMap, createCar } = await import("./drive.js");
    if (!S.lot || driver || walker || !S.env) return false;
    if (!S.env.roadMap) S.env.roadMap = roadMap(S.env.roads, { highway: S.env.highway, lamps: S.env.lamps });
    const start = S.env.roadMap.spawn(toWorld(S.frame, [S.frame.width / 2, -1]));
    if (!start) return false;
    if (S.cutaway) { S.cutaway = false; labelLayer.classList.remove("is-on"); syncLayers(false); }
    for (const a of [...anims]) if (a.camera) anims.delete(a);
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    controls.enabled = false;
    driveSaved.pose = currentPose();
    driver = createCar(THREE, S.kit, S.env.roadMap, start);
    // stops for people and for the neighbours' cars
    driver.obstacle = (x, y, h, from) => (S.life && S.life.blocks(x, y, h)) || (S.traffic && S.traffic.blocks(x, y, h, from));
    scene.add(driver.object);
    walkCamera();
    camera.near = 0.1;
    camera.updateProjectionMatrix();
    chaseTarget();
    chase.pos.copy(chase.tPos);
    chase.look.copy(chase.tLook);
    camera.position.copy(chase.pos);
    camera.lookAt(chase.look);
    S.shadowAt = [start.x, start.y];
    placeSun();
    renderNow();
    driveLoop();
    return true;
  }
  function stopDrive() {
    if (!driver) return;
    if (driveRaf) cancelAnimationFrame(driveRaf);
    driveRaf = 0;
    driver.dispose();
    driver = null;
    S.shadowAt = null;
    placeSun();
    camera.near = 0.3;
    applyView(viewFov("orbit"));
    S.view = "orbit";
    if (S.lot) {
      setPose(driveSaved.pose || pose("orbit"));
      controls.enabled = true;
      controls.update();
      renderNow();
    }
  }
  /** Pedals and wheel: {throttle −1..1, steer −1..1 (left +), brake}. */
  function driveInput(inp) { if (driver) Object.assign(driver.input, inp); }
  /** {kmh, reverse} for the HUD. */
  function driveState() {
    if (!driver) return { kmh: 0, reverse: false };
    return { kmh: driver.speedKmh, reverse: driver.state.v < -0.2 };
  }

  /**
   * "Foto realista": path-trace the current view full-frame (no panel offsets). Returns
   * {done: Promise<dataURL|null>, stop(), cancel()}; call endPhoto() afterwards.
   */
  function photo(o = {}) {
    if (!S.lot || !real || S.photo) return null;
    S.photo = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    for (const a of [...anims]) if (a.camera) anims.delete(a);
    controls.enabled = false;
    if (walker || driver) {
      if (walkRaf) cancelAnimationFrame(walkRaf); // the walk view is already full-frame
      walkRaf = 0;
      if (driveRaf) cancelAnimationFrame(driveRaf);
      driveRaf = 0;
    } else {
      const [w, h] = size();
      camera.clearViewOffset();
      camera.aspect = w / h;
      camera.fov = baseFov;
      camera.updateProjectionMatrix();
    }
    let job = null, stopReq = false, cancelReq = false;
    const done = import("./photo.js").then(({ tracePhoto }) => {
      if (cancelReq) return null;
      job = tracePhoto(renderer, scene, camera, { ...o, env: real.hdr });
      if (stopReq) job.stop();
      return job.done;
    });
    return {
      done,
      stop() { stopReq = true; if (job) job.stop(); },
      cancel() { cancelReq = true; if (job) job.cancel(); },
    };
  }

  function endPhoto() {
    if (!S.photo) return;
    S.photo = false;
    lifeLoop();
    if (walker) {
      walkDirty = true;
      walkLoop();
      return;
    }
    if (driver) {
      driveDirty = true;
      driveLoop();
      return;
    }
    controls.enabled = true;
    applyView();
    if (S.lot) renderNow();
  }

  function relabel() {
    for (const L of S.labels) L.el.textContent = label(L.el.dataset.key);
  }

  function close() {
    stopWalk();
    stopDrive();
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    anims.clear();
    controls.enabled = true;
    clearHouse();
    if (lifeRaf) cancelAnimationFrame(lifeRaf);
    lifeRaf = 0;
    if (S.traffic) { S.traffic.dispose(); S.traffic = null; }
    if (S.life) { S.life.dispose(); S.life = null; }
    if (S.env) { S.env.dispose(); S.env = null; }
    if (S.sky) { disposeTree(S.sky); S.sky = null; }
    if (S.envRT) { S.envRT.dispose(); S.envRT = null; }
    scene.environment = null;
    scene.background = null;
    if (S.kit) { S.kit.dispose(); S.kit = null; }
    if (S.tex) { S.tex.dispose(); S.tex = null; }
    S.lot = null;
    renderer.renderLists.dispose();
  }

  function dispose() {
    close();
    alive = false;
    if (real) { real.dispose(); real = null; }
    if (S.foliage) { S.foliage.dispose(); S.foliage = null; }
    if (composer) { composer.dispose(); gtao.dispose(); }
    ro.disconnect();
    controls.dispose();
    renderer.dispose();
    canvas.remove();
    labelLayer.remove();
  }

  return {
    supported: true,
    canvas,
    ready,
    get tier() { return tier; },
    open, setDesign, setHour, setView, setCutaway, setFloor, setInsets, relabel, close, dispose, photo, endPhoto,
    startWalk, stopWalk, walkLook, walkMove, walkRun, walkUse, walkState,
    get walking() { return !!walker; },
    startDrive, stopDrive, driveInput, driveState,
    get driving() { return !!driver; },
    get canPhoto() { return !!real; },
    get design() { return S.design; },
    get floors() { return S.house ? S.house.userData.floors : 1; },
    get view() { return S.view; },
    debug: {
      THREE, renderer, scene, camera, controls,
      get house() { return S.house; },
      get holder() { return S.holder; },
      /** Draw the scene alone (no post-processing passes) and report what it cost. */
      drawStats() {
        renderer.render(scene, camera);
        return { triangles: renderer.info.render.triangles, calls: renderer.info.render.calls };
      },
      /** Put the walker at house-local (x, y, z) facing house-local +z rotated by yawDeg. */
      walkTo(x, y, z, yawDeg = 0) {
        if (!walker || !S.house) return null;
        const p = new THREE.Vector3(x, y, z).applyMatrix4(S.house.matrixWorld);
        const q = new THREE.Vector3(x + Math.sin(yawDeg * DEG), y, z + Math.cos(yawDeg * DEG)).applyMatrix4(S.house.matrixWorld);
        walker.position.copy(p);
        walker.look(walker.heading - Math.atan2(-(q.x - p.x), -(q.z - p.z)), 0);
        return p;
      },
      /** Step the walk-through by hand (tests, background tabs): returns the feet position. */
      walkStep(dt = 1 / 60, n = 1) {
        if (!walker) return null;
        for (let i = 0; i < n; i++) walker.update(dt);
        placeLights(true);
        walker.applyCamera(camera);
        renderNow();
        return walker.position.clone();
      },
      get fits() { return S.fits; },
      get car() { return driver; },
      get life() { return S.life; },
      get traffic() { return S.traffic; },
      get roadMap() { return S.env ? S.env.roadMap : null; },
      /** Step the drive by hand (tests, background tabs): returns the car state. */
      driveStep(dt = 1 / 60, n = 1) {
        if (!driver) return null;
        for (let i = 0; i < n; i++) driver.update(dt);
        chaseTarget();
        camera.position.copy(chase.tPos);
        camera.lookAt(chase.tLook);
        renderNow();
        return { ...driver.state };
      },
      renderNow,
      /** Average frames per second while orbiting continuously for `ms`. */
      benchmark(ms = 3000) {
        return new Promise((resolve) => {
          let frames = 0; const t0 = performance.now();
          const step = (t) => {
            frames++;
            const off = camera.position.clone().sub(controls.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.01);
            camera.position.copy(controls.target).add(off);
            camera.lookAt(controls.target);
            renderNow();
            if (t - t0 < ms) requestAnimationFrame(step);
            else resolve({ fps: (frames * 1000) / (t - t0), triangles: renderer.info.render.triangles, calls: renderer.info.render.calls });
          };
          requestAnimationFrame(step);
        });
      },
    },
  };
}
