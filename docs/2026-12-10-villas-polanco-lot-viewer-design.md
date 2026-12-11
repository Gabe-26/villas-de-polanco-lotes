# Villas de Polanco — Interactive Lot & 3D House Viewer

*Design document · 2026-12-10*

## 1. Intent and the why

Villas de Polanco is a ~36.3 ha subdivision (363,438.57 m²) in Hacienda San Ramón, El Coyolito,
Intipucá, La Unión, El Salvador, fronting the Carretera Litoral CA-2E. The source is the
signed lot-distribution plan (`Plano de Distribución de Lotes`, Nov 2026, scale 1:1650).

The tool is a **sales tool**. A prospective buyer — most often on a phone, after receiving a
link by WhatsApp — should be able to:

1. see the whole development as a clear, attractive map,
2. tap a lot and learn what it is (number, block, size, where it sits),
3. see that lot in 3D with a house standing on it, in true proportion, with its street and
   neighbours around it,
4. switch between **three illustrative house designs**, and
5. reach the sales team in one tap, with the lot already named.

Success: a buyer leaves the tool imagining themselves living on a specific lot, and the
sales team receives a message that says which lot.

## 2. Goals, non-goals, anti-goals

**Goals**
- Every lot on the plan is selectable, with its real shape and area taken from the plan.
- All residential lots show as **available** (single status for now; the data model has a
  status field so sold/reserved can be added later without a rebuild).
- A 3D scene for any residential lot with three switchable house designs.
- Feels premium and runs smoothly on a mid-range Android phone.
- Spanish first, English toggle.
- Each lot has its own shareable link.
- Ends in a lead: "Me interesa este lote" → WhatsApp with a prefilled message.

**Non-goals (this version)**
- Prices, payment plans, reservations, or a live availability backend.
- The whole neighbourhood modelled in 3D as the main view (rejected — see §4).
- Real construction drawings, structural or cost specifications.
- Interior walk-throughs; furniture-level interiors.
- An admin panel.

**Anti-goals (would be a failure even if it works)**
- Slow first load or a janky 3D view on a phone — buyers leave.
- Anything that reads as a binding offer: designs are clearly labelled
  *"Diseños ilustrativos — conceptos de referencia"*; no prices are invented.
- Lot dimensions or areas that disagree with the official plan — one wrong number
  destroys trust.
- A cluttered, CAD-looking interface. The engineering detail lives in the data, not the UI.

## 3. Constraints

- **Delivery:** a web page hosted as a private Claude artifact (shareable by the owner
  from claude.ai), published from files: `index.html`, `app.js`, `lots.json`.
  The app is plain static files with no server code, so if buyers can't open a
  claude.ai link without signing in, the same files can go on any static host
  (e.g. GitHub Pages, Netlify) unchanged. Keep all paths relative.
  Libraries may load only from approved CDNs (cdnjs/jsdelivr/unpkg); remote images are
  blocked, so all textures are generated in code. No downloads, no `window.open`;
  external links are plain `<a href>`.
- **Deep links:** only a plain hash is allowed, e.g. `#lote-a-12`, `#comercial-l-7`.
- **Data source:** the PDF. It contains real vector geometry in named CAD layers
  (lot lines in layer `0`, lot numbers as real text in layer `NUM LOTES 3`, perimeter in
  `PERIMETRO GENERAL`, creeks in `QUEBRADA_APROXIMADA`), plus survey coordinates at four
  corners (e.g. X=608993.49 Y=2322741.49) that give true metres and true north.
- **Tooling available:** Python 3.14 standard library only (no numpy/PDF libs; package
  installs are blocked); Windows' built-in PDF renderer for reference images. No Node,
  no Blender.
- **Branding:** the page uses the project's real name. It must not be published until the
  user confirms they are authorised by the developer to present it (see §8).

## 4. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | **2D interactive map → 3D lot scene** | Map is a plan, not 3D; but fast on phones, every lot easy to tap, flows into a lead | **Chosen** |
| B | Whole development in 3D, tap lots in 3D | Impressive on desktop; heavy and fiddly on phones | Rejected; its best part is borrowed: neighbours appear as simple 3D houses around the chosen lot |
| C | Photoreal renders/videos | Beautiful, but not per-lot or interactive; no Blender here | Out of scope; can be marketing material later |

The user chose A with the borrowed neighbour context.

## 5. The experience

### 5.1 Map view (landing)
```
┌───────────────────────────────────────────────┐
│ Villas de Polanco            [ES|EN]          │
│ Intipucá, La Unión · 36 ha · ### lotes        │
│ ┌───────────────────────────────────────────┐ │
│ │   (clean drawn map: green available lots, │ │
│ │    parks, creeks, boulevard with palms,   │ │
│ │    commercial strip, Carretera Litoral)   │ │
│ │                          ⊕ zoom  ⟲ reset   │ │
│ └───────────────────────────────────────────┘ │
│ ● Disponible  ● Comercial  ● Áreas verdes     │
└───────────────────────────────────────────────┘
```
- Drawn as SVG from `lots.json` (not the scanned drawing): crisp at any zoom, colourable.
- Pinch/scroll zoom and drag pan; double-tap zooms in.
- Layers drawn: perimeter, lots (by status), streets and boulevard (with names), green
  areas (named, with m²), equipamiento social, protection zones/creeks, commercial zone,
  highway with "Hacia La Unión / Hacia San Miguel", north arrow, scale bar.
- A short search box: "Buscar lote (ej. A-12)".

### 5.2 Lot card (tap a lot)
Bottom sheet on phones, side panel on wide screens:
- **Lote 12 · Polígono A** — 600.00 m² · 20.00 × 30.00 m · frente a Calle Maryland
- Small facts: distance to the main entrance/boulevard, to the nearest park, whether it
  borders a protection zone (stated neutrally).
- Buttons: **Ver en 3D** (residential lots) · **Me interesa** · **Compartir**.
- Commercial lots (L-1…L-28): same card, labelled *Zona comercial*, area and frontage;
  no house designs; "Me interesa" CTA. (Builder may add a simple commercial massing in
  3D if cheap; not required.)

### 5.3 3D lot view
- Camera flies from above the map onto the lot, then settles into an orbit view.
- Scene: the lot's true polygon (grass, boundary curbs/fence line), the street it fronts
  with sidewalk and kerb, the neighbouring lots on both sides and across the street with
  simple white "massing" houses, boulevard palms if within view, distant low hills,
  sky with sun.
- **Sun slider** ("Mañana → Tarde"): sun positioned for latitude ~13.2° N, true north
  from the survey coordinates; shadows move. A strong selling detail for a hot climate
  (afternoon shade on the terrace).
- Controls: orbit, pinch zoom, "Vista de calle" (eye-level from the sidewalk),
  "Vista aérea", **"Ver distribución"** (roof and upper floor fade out, room labels
  appear).
- Design switcher: three cards along the bottom (name, m², bedrooms/baths). Switching
  animates the house in.
- Info per design: built area, bedrooms, bathrooms, parking, lot coverage %, garden area
  left on *this* lot.
- Persistent small line: *Diseños ilustrativos — conceptos de referencia, no
  constituyen oferta.*

### 5.4 The three illustrative designs
Modelled procedurally in code (walls, roofs, windows, doors, porches, pool, plants),
tropical-coastal character suited to the Salvadoran coast. Footprints sized for a
20 × 30 m lot with front setback ≈ 5 m and side setbacks ≈ 1.5 m (builder's call,
stated as illustrative).

| Name (working) | Character | Approx. built area | Rooms |
|---|---|---|---|
| **Brisa** | Compact one-storey, clay-tile gable roof, front porch | ~85 m² | 2 bed · 1 bath · 1 parking |
| **Ceiba** | Family one-storey L-shape, hip tile roof, wraparound *corredor*, carport | ~140 m² | 3 bed · 2 bath · 2 parking |
| **Pacífico** | Modern two-storey, flat roofs, large glazing, terrace and pool in back garden | ~210 m² | 4 bed · 3.5 bath · 2 parking |

Placement: the house faces the lot's street frontage, centred laterally, set back from
the front line. On irregular lots the design is fitted to the largest inscribed rectangle
aligned with the frontage; if a design genuinely does not fit, its card says
"No recomendado para este lote" rather than clipping through boundaries.

### 5.5 Lead and sharing
- **Me interesa** → `https://wa.me/<number>?text=…` with
  "Hola, me interesa el Lote 12 del Polígono A en Villas de Polanco (diseño Ceiba)."
  The number is a single config value. Until it is provided, the button copies the
  message and shows it, rather than pretending to send.
- **Compartir** copies the lot's deep link.

## 6. Data pipeline (build-time)

Source file: `C:\Users\zgta\OneDrive\Escritorio\DOC-20261127-WA0021_261127_110037.pdf`
(one page, 4608 × 2304 pt). Copy it into the project as `source/plan.pdf`; the
rendered `Villas_de_Polanco_plan.png` is a visual reference only.

Decisions from the builder check (my calls, noted for the owner):
- **Street names** are written along each street in the drawing (e.g. "CALLE VIRGINIA",
  "CALLE DELAWARE", "CALLE FLORIDA", "CALLE NEW ORLEANS", "CALLE GEORGES WASHINGTON",
  "CALLE NEW YORK", "CALLE MARYLAND", "BOULEVARD POLANCO", "CALLE MARGINAL"); take each
  lot's street from the nearest street label along its frontage. The same name is
  used on both sides of the boulevard, as in the plan. If a street's name can't be
  resolved with confidence, the card omits it rather than guessing.
- **Creek protection strips** (`ZONA DE PROTECCION`) are not part of any lot: their edges
  are lot boundaries when tracing faces, so a lot cut by a strip is shown with its
  net area and true shape. Such lots are flagged `protection_zone_adjacent`, and the
  house-fit rule (§5.4) decides which designs fit.
- **Lot areas** are computed from the traced polygons (no per-lot area table exists on
  the sheet) and shown rounded to whole m², with the line "Área según plano de
  distribución" in the details. Validation checks the polygons against the edge
  dimensions written on the lots (e.g. 20.00 / 30.00, 16.50, 26.50) rather than an
  area table.
- **Survey coordinates:** two Y values print with a dropped digit (232202.24,
  231718.97). Repair them with the 1:1650 scale check.

A Python (stdlib-only) script reads the PDF and writes `lots.json`:
1. Decompress the page content streams; keep geometry by CAD layer; apply transforms.
2. Convert PDF units to metres and to true orientation using the four survey
   coordinates (and check against the 1:1650 scale).
3. Lot labels: decode text in `NUM LOTES 3` (glyph code + 29 = ASCII); assign each to
   its *Polígono* (A–L) by the polygon labels/blocks, and commercial labels L-1…L-28.
4. Lot polygons: build the planar graph of boundary segments (layer `0`, plus street
   edges and perimeter), split at intersections, and trace the face that contains each
   label.
5. Also extract streets (with names), green areas, equipamiento social, protection zones,
   perimeter, highway.
6. **Validation (must pass):** standard lots ≈ 600 m² (20 × 30 m) within 1 %; green area
   polygons match the plan's tables (e.g. Recreativa 1 = 18,042.29 m²) within 1 %;
   perimeter area ≈ 363,438.57 m²; no lot number duplicated within a block; every label
   has exactly one polygon. Failures are listed and fixed by hand-correction entries
   in a small overrides file rather than silently dropped.

`lots.json` record: `{id, block, number, kind: "residential"|"commercial",
status: "available", area_m2, polygon:[[x,y],…], frontage:{street, edge}, neighbours:[ids],
flags:{protection_zone_adjacent}}`.

## 7. Technical choices (builder's calls, stated)
- Three.js (pinned UMD/ESM build from cdnjs or jsdelivr), no other heavy frameworks; plain
  JS and CSS.
- Map in SVG; 3D in a single WebGL canvas created only when the 3D view opens (fast
  first load).
- Rendering: ACES tone mapping, sky gradient, one directional sun with soft shadows
  (shadow map sized down on phones), hemisphere fill light; materials with generated
  canvas textures (grass, tile, plaster, wood). Target 60 fps desktop / ≥30 fps on a
  mid-range phone; pixel ratio capped at 2.
- Visual design: a calm, premium real-estate look grounded in the place (coastal
  greens, warm sand, terracotta), with careful typography; refined with the
  frontend-design/impeccable guidance, and checked by a finish review.
- Testing in the built-in browser at phone and desktop sizes; data validation script
  as the "tests" for the pipeline.

## 8. Open items for the owner
- **Authorisation and branding:** confirm the user is authorised by Villas de Polanco
  S.A. de C.V. (or is acting for it) to publish a page with the project's name. Until
  then it is built and previewed locally only.
- **WhatsApp number** for leads (can be added any time; tool works without it).
- Optional later: logo, real prices, sold/reserved status, real house plans.

## 9. Left to the builder
House geometry details, exact colours and fonts, camera paths, texture generation,
map styling, file layout, performance tuning, and the inscribed-rectangle fitting method.
