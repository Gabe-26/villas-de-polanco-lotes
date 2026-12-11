# Villas de Polanco Lot Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A phone-first web page where a buyer taps any lot of Villas de Polanco on a map, sees it in 3D with one of three illustrative houses, and sends a WhatsApp lead naming the lot.

**Architecture:** A build-time Python (stdlib-only) pipeline reads the vector PDF and writes `viewer/data/site.json` (lots, streets, green areas, zones in true metres). A static viewer (plain ES modules + Three.js from jsdelivr) draws the SVG map from that JSON and builds the 3D lot scene and the procedural houses on demand.

**Tech Stack:** Python 3.14 stdlib (`zlib`, `re`, `json`, `unittest`); HTML/CSS/ES modules; Three.js 0.170.0 via import map from `cdn.jsdelivr.net/npm/`; Python `http.server` to preview; built-in browser to test.

**Spec:** `docs/2026-12-10-villas-polanco-lot-viewer-design.md`

## Global Constraints

- Source PDF: `C:\Users\zgta\OneDrive\Escritorio\DOC-20261127-WA0021_261127_110037.pdf`, copied to `source/plan.pdf`.
- Python: run as `C:/Users/zgta/AppData/Local/Python/bin/python -I`; no third-party packages.
- External loads only from `cdn.jsdelivr.net/npm/` (Three.js `three@0.170.0`); no remote images; textures generated in code; all paths relative.
- Deep links are plain hashes only: `#lote-<block>-<n>` (e.g. `#lote-a-12`), `#comercial-l-<n>`.
- Spanish default, English toggle; every UI string lives in `viewer/js/i18n.js` in both languages.
- Disclaimer always visible in 3D: ES "Diseños ilustrativos — conceptos de referencia, no constituyen oferta." / EN "Illustrative designs — reference concepts, not an offer."
- All residential lots `status: "available"`.
- Areas are shown rounded to whole m²; label "Área según plano de distribución" / "Area per subdivision plan".
- WhatsApp number is `CONFIG.whatsapp` in `viewer/js/config.js`, empty by default; when empty, "Me interesa" copies the message and shows it.
- Lead text (ES): `Hola, me interesa el Lote {n} del Polígono {block} en Villas de Polanco (diseño {design}).`
- Designs: Brisa ~85 m², 2 bed/1 bath/1 parking, one storey, gable clay-tile roof, front porch. Ceiba ~140 m², 3 bed/2 bath/2 parking, one storey L-shape, hip tile roof, corredor, carport. Pacífico ~210 m², 4 bed/3.5 bath/2 parking, two storeys, flat roofs, large glazing, back terrace + pool.
- Setbacks: front 5.0 m, sides 1.5 m, rear 3.0 m.
- Sun: latitude 13.2° N; true north from the survey coordinates.
- Performance: pixel ratio ≤ 2; shadow map 2048 desktop / 1024 when `matchMedia('(max-width: 700px)')`; WebGL created only when the 3D view first opens.
- Not published until the owner confirms authorisation to use the project name.

## Review Focus

1. **Odd-shaped edge lots** (triangles near the perimeter, lots cut by creek strips): a buyer expects every design either to sit fully inside the lot or to be marked "No recomendado para este lote", never clipping through a boundary. → Task 4 test `fit rejects tiny triangle` + Task 3 data test for lots with `protection_zone_adjacent`.
2. **No WebGL / weak phone:** the map and card must keep working, and "Ver en 3D" shows a friendly message instead of a blank screen. → Task 5 browser check with WebGL forced off.
3. **Bad or old deep link** (`#lote-z-99`): opens the map with a short "Lote no encontrado" notice. → Task 4 test `parseHash unknown id`.
4. **Re-entering 3D and switching designs many times:** no growing memory or slowdown; geometries and materials disposed on switch. → Task 5 check: renderer.info.memory.geometries stable after 20 switches.
5. **Language toggled mid-flow:** card, 3D labels and lead text switch together and the choice persists in localStorage (try/catch). → Task 4 test `i18n parity` + Task 6 manual check.

---

## File Structure

```
source/plan.pdf
pipeline/pdfgeom.py        # PDF → layers of polylines + texts in PDF page units
pipeline/georef.py         # page units → metres (survey affine), true-north angle
pipeline/faces.py          # planar graph from segments, face tracing, polygon area
pipeline/build_site.py     # assemble lots/streets/zones → viewer/data/site.json
pipeline/overrides.json    # hand corrections keyed by lot id
pipeline/tests/test_*.py   # unittest per module + data validation
viewer/index.html          # shell, styles, markup, import map
viewer/js/config.js        # CONFIG (whatsapp, project facts)
viewer/js/i18n.js          # STRINGS {es, en}, t(key, vars), setLang/getLang
viewer/js/geo.js           # pure geometry + sun + hash routing helpers
viewer/js/map.js           # SVG map, pan/zoom, selection, search
viewer/js/houses.js        # DESIGNS spec + buildHouse(design, THREE) + fitDesign
viewer/js/scene.js         # Three.js lot scene, camera, sun, views
viewer/js/app.js           # state, card, routing, lead/share wiring
viewer/tests/index.html    # browser test runner (tiny assert harness)
viewer/tests/*.test.js     # tests for geo, houses fit, i18n
viewer/data/site.json      # generated
```

---

### Task 1: PDF geometry reader

**Files:** Create `pipeline/pdfgeom.py`, `pipeline/tests/test_pdfgeom.py`; copy PDF to `source/plan.pdf`; `git init` the project folder.

**Interfaces:**
- Produces: `read_page(path) -> Page`, `Page.layers: dict[str, Layer]`, `Layer.paths: list[list[tuple[float,float]]]` (polylines after CTM, curves flattened to 8 segments), `Layer.texts: list[Text]`, `Text(str: str, x: float, y: float, angle_deg: float, size: float)`, `Page.size = (4608.0, 2304.0)`.

- [ ] Step 1: Tests: `test_layers_present` (names include `"0"`, `"NUM LOTES 3"`, `"PERIMETRO GENERAL"`, `"QUEBRADA_APROXIMADA"`, `"COTAS LOTES"`); `test_lot_labels` (`len(layers["NUM LOTES 3"].texts) == 423`, and some text equals `"1"` and some `"21"`); `test_decode` (`decode_hex("0014") == "1"`, `decode_hex("0024") == "A"`); `test_points_on_page` (all path points within page size ± 1).
- [ ] Step 2: Run `python -I -m unittest discover -s pipeline/tests` → FAIL (module missing).
- [ ] Step 3: Implement. Concatenate the page's `/Contents` streams (FlateDecode via `zlib`); tokenise; track `q/Q/cm` CTM stack and `/OC /ocN BDC … EMC` layer stack (layer names from the OCG `/Name`); handle `m l c v y h re S s f F B n`; text: `BT … Tm … Tj ET` with hex glyphs decoded as `chr(code + 29)`; position = CTM × Tm origin.
- [ ] Step 4: Run tests → PASS.
- [ ] Step 5: Commit `feat(pipeline): read PDF vector layers and text`.

### Task 2: Georeferencing to metres

**Files:** Create `pipeline/georef.py`, `pipeline/tests/test_georef.py`.

**Interfaces:**
- Consumes: `Page` (Task 1).
- Produces: `Georef.from_page(page) -> Georef`; `Georef.to_m(x, y) -> (E, N)` (local metres, origin = site centroid, +x east, +y north); `Georef.north_angle_deg` (rotation applied, for the record); `Georef.metres_per_unit`.

- [ ] Step 1: Tests: `test_scale` — distance between perimeter vertices 1 and 2 (from `PERIMETRO GENERAL`) is 483.22 m ± 0.5 %; `test_perimeter_area` — shoelace area of the perimeter polygon is 363,438.57 m² ± 0.5 %; `test_side_30_1` — 192.77 m ± 0.5 %.
- [ ] Step 2: Run → FAIL.
- [ ] Step 3: Implement. Find the four corner leader points (survey labels X=608993.49 Y=2322741.49; X=609754.21 Y=2322202.24; X=609833.59 Y=2321718.97; X=609138.09 Y=2321583.69 — the two printed with a dropped digit are restored as shown); fit a similarity transform (scale, rotation, translation) by least squares; cross-check scale against 1:1650 (1 pt = 0.5821 m at 1:1650 → reject if off by > 2 %).
- [ ] Step 4: Run → PASS.
- [ ] Step 5: Commit `feat(pipeline): georeference plan to metres`.

### Task 3: Lots, features and site.json

**Files:** Create `pipeline/faces.py`, `pipeline/build_site.py`, `pipeline/overrides.json` (`{}` initially), `pipeline/tests/test_faces.py`, `pipeline/tests/test_site.py`; output `viewer/data/site.json`.

**Interfaces:**
- Consumes: `read_page`, `Georef`.
- Produces `site.json`:
```json
{"meta":{"name":"Villas de Polanco","area_m2":363438.57,"north_deg":0,"lat":13.2,"bbox":[minx,miny,maxx,maxy]},
 "perimeter":[[x,y]...],
 "lots":[{"id":"a-12","block":"A","number":"12","kind":"residential","status":"available",
          "area_m2":600,"polygon":[[x,y]...],"centroid":[x,y],
          "frontage":{"street":"Calle Maryland","a":[x,y],"b":[x,y]},
          "neighbours":["a-11","a-13"],"flags":{"protection_zone_adjacent":false}}],
 "streets":[{"name":"Boulevard Polanco","polygon":[[x,y]...],"centerline":[[x,y]...],"width":25}],
 "green":[{"name":"Área Verde Recreativa 1","kind":"recreativa","area_m2":18042.29,"polygon":[...]}],
 "social":[{"name":"Equipamiento Social","area_m2":2601.09,"polygon":[...]}],
 "zones":[{"kind":"proteccion","polygon":[...]}],
 "creeks":[[[x,y]...]],
 "highway":{"name":"Carretera Litoral CA-2E","polygon":[...],"labels":[{"text":"Hacia La Unión","at":[x,y]},{"text":"Hacia San Miguel","at":[x,y]}]},
 "labels":[{"text":"POLÍGONO A","at":[x,y]}]}
```
Commercial lots use `id "l-7"`, `block "L"`, `kind "commercial"`.

- [ ] Step 1: Tests in `test_faces.py`: `test_square_face` (four segments forming a 10×10 square plus a T-junction segment → face containing (2,2) has area 100 after splitting); `test_shared_edge` (two adjacent squares → two faces of 100). Tests in `test_site.py` (load the generated JSON): `test_every_label_one_lot` (ids unique; count of residential + commercial lots == labels − non-lot labels); `test_standard_lots` (median residential area within 1 % of 600); `test_green_recreativa_1` (18,042.29 ± 1 %); `test_social` (2,601.09 ± 1 %); `test_commercial` (ids `l-1`…`l-28` all present); `test_frontage` (≥ 98 % of residential lots have a frontage street from the allowed names: Calle Maryland, Calle New York, Calle Georges Washington, Calle New Orleans, Calle Florida, Calle Delaware, Calle Virginia, Boulevard Polanco, Calle Marginal, Calle Zona Comercial); `test_protection_flag` (every lot whose polygon touches a `proteccion` zone has the flag true, and at least one lot is flagged).
- [ ] Step 2: Run → FAIL.
- [ ] Step 3: Implement `faces.py`: `split_segments(segs, tol=0.05) -> list[seg]` (grid-bucketed intersection splitting, snap endpoints within tol), `trace_face(graph, point) -> polygon|None` (ray-cast right to the nearest edge, then walk the face by taking the most-clockwise next edge at each node), `area(poly)`, `point_in_poly`. Boundary set = layer `0` lines + `PERIMETRO GENERAL` + protection-zone outlines, all in metres; skip hatching/tree symbols by dropping polylines shorter than 0.8 m and closed loops < 4 m². Assign each lot label to a block by the nearest `POLÍGONO X` label within the same street-bounded band (the block letter is the band's label); commercial labels `L-n` come from the commercial layer texts. Frontage = polygon edge nearest a street polygon; street name = nearest street-name text along that street. Apply `overrides.json` last. Print a validation summary.
- [ ] Step 4: Run pipeline then tests → PASS; fix failures through overrides or code, never by loosening tolerances.
- [ ] Step 5: Commit `feat(pipeline): extract lots and site features to site.json`.

### Task 4: Viewer core — map, card, routing, i18n, design fit

**Files:** Create `viewer/index.html`, `viewer/js/{config,i18n,geo,map,houses,app}.js` (houses.js: specs and `fitDesign` only in this task), `viewer/tests/index.html`, `viewer/tests/{geo,houses,i18n}.test.js`; `.claude/launch.json` with config `viewer` running `python -m http.server 8765 --directory viewer`.

**Interfaces:**
- `geo.js`: `polygonArea(pts)`, `centroid(pts)`, `frontageFrame(lot) -> {origin:[x,y], along:[ux,uy], inward:[vx,vy], width, depth}` (local frame with x along the street, y into the lot), `largestRectInFrame(lot, frame) -> {x0,y0,x1,y1}`, `sunPosition(latDeg, hour, dayOfYear=355) -> {az, el}`, `parseHash(h) -> {type:"lot"|"none", id}`, `lotHash(lot) -> "#lote-a-12" | "#comercial-l-7"`.
- `houses.js`: `DESIGNS: [{id:"brisa"|"ceiba"|"pacifico", name, area_m2, beds, baths, parking, storeys, footprint:{w,d}}]`, `fitDesign(lot, design) -> {ok:boolean, frame, offset:[x,y]}` honouring setbacks 5/1.5/3.
- `i18n.js`: `STRINGS = {es:{…}, en:{…}}`, `t(key, vars)`, `setLang(l)`, `getLang()`.
- `map.js`: `createMap(svgEl, site, {onSelect(lot)}) -> {select(id), fitAll(), focus(id)}`.
- `app.js`: entry; wires map, card (`renderCard(lot)`), search, hash routing, language toggle, lead (`leadUrl(lot, designId)`), share.

- [ ] Step 1: Browser tests: `polygonArea` of 20×30 rectangle = 600; `frontageFrame` of an axis rectangle with frontage on y=0 gives width 20, depth 30; `fitDesign` ok for all three designs on a 20×30 lot; `fit rejects tiny triangle` (triangle with legs 8 m → all three `ok:false`); `parseHash("#lote-a-12")` → `{type:"lot", id:"a-12"}`; `parseHash unknown id` (`#lote-z-99` → app shows notice; unit: `parseHash` returns id, `app.findLot` returns null); `sunPosition(13.2, 12)` elevation > 50°; `i18n parity` (same key set in es and en, no empty strings).
- [ ] Step 2: Start preview, open `/tests/index.html` → failures listed.
- [ ] Step 3: Implement the modules. Map: SVG `viewBox` from `meta.bbox`, y flipped; layers in order highway → perimeter → green → zones → streets (names along centerline via `textPath`) → lots (one `<path>` each, `data-id`) → labels → north arrow + scale bar; pan/zoom via pointer events with pinch (two pointers) and wheel; tap selects (ignore taps after a drag > 6 px). Card: bottom sheet below 700 px width, side panel above; shows lot, block, area, frontage size and street, walking distance (straight-line, rounded to 10 m) to the main entrance roundabout and to the nearest green area, and a neutral note when `protection_zone_adjacent` ("Colinda con zona de protección natural"). Visual language per design doc §7 (coastal greens, warm sand, terracotta accent); follow the frontend-design skill for type and finish.
- [ ] Step 4: Test page all green; manual: tap 5 lots, search "A-12", open `#lote-a-12` directly, toggle language.
- [ ] Step 5: Commit `feat(viewer): map, lot card, routing, i18n, design fit`.

### Task 5: 3D lot scene and procedural houses

**Files:** Create `viewer/js/scene.js`; extend `viewer/js/houses.js` with builders; modify `app.js` to open/close 3D.

**Interfaces:**
- `houses.js`: `buildHouse(THREE, designId, {cutaway:boolean}) -> THREE.Group` (origin at front-left of footprint, +x along street, +z into lot, metres), each group tagged `userData.roofParts` / `userData.upperParts` for cutaway, `userData.rooms: [{name_key, at:[x,z]}]`.
- `scene.js`: `createScene(container, site) -> {open(lot, designId), setDesign(id), setHour(h), setView("orbit"|"street"|"aerial"), setCutaway(bool), close(), dispose(), supported:boolean}`.

- [ ] Step 1: Checks (browser, scripted in `viewer/tests/scene.check.html`): `createScene` with WebGL forced off returns `supported:false` and the app shows the friendly message; after `open` + 20 `setDesign` calls, `renderer.info.memory.geometries` returns to within ±5 of its value after the first open; every house's bounding box, placed via `fitDesign`, lies inside the lot polygon for 30 random residential lots where `ok` is true.
- [ ] Step 2: Run → FAIL.
- [ ] Step 3: Implement. Scene: lot polygon as extruded grass (0.15 m) with kerb lines; frontage street from site streets clipped to ~60 m radius around the lot, with sidewalks; neighbouring lots (within 45 m) with simple white massing houses (box + hip roof) of varied sizes; palms on the boulevard median if within radius; ground plane fading into fog; hemisphere + directional sun from `sunPosition`, soft PCF shadows; ACES tone mapping, sRGB output. Canvas-generated textures: grass noise, clay tile rows, plaster, wood, water. Houses built from boxes/extruded shapes with window and door insets, porches, columns, railing, carport, pool with water material; Pacífico upper floor flagged for cutaway. Camera: fly from overhead to orbit over 1.6 s (ease-in-out), off under `prefers-reduced-motion`; OrbitControls limited (no under-ground). Room labels as HTML overlays projected each frame in cutaway mode. Dispose geometries/materials/textures on design switch and close.
- [ ] Step 4: Checks pass; visually verify each design in the built-in browser at mobile preset and desktop; screenshot each.
- [ ] Step 5: Commit `feat(viewer): 3D lot scene with three illustrative houses`.

### Task 6: Lead, share, polish, review

**Files:** Modify `viewer/js/app.js`, `viewer/index.html`, `viewer/js/i18n.js`.

- [ ] Step 1: Tests: `leadUrl` with `CONFIG.whatsapp = "50370000000"` → `https://wa.me/50370000000?text=` + URI-encoded ES text for lot A-12, design Ceiba; with empty number → `null` (app falls back to copy + show).
- [ ] Step 2: Run → FAIL. Step 3: implement; design switcher cards, info stats (built area, beds, baths, parking, coverage % = footprint / lot area, garden left = lot area − footprint), disclaimer line, share copies `location.href` with hash, `claude:search` meta, title "Villas de Polanco — Lotes".
- [ ] Step 4: Run all tests; run the impeccable finish review against the design doc; fix material findings; check phone (375×812) and desktop; check no console errors.
- [ ] Step 5: Commit `feat(viewer): lead capture, sharing and finish`.
- [ ] Step 6: Ask the owner to confirm authorisation; only then publish `viewer/` with `publish_files` (title "Villas de Polanco — Lotes", icon "map").
