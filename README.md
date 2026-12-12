# Villas de Polanco — Lotes

An interactive sales tool for the Villas de Polanco subdivision (Hacienda San Ramón,
El Coyolito, Intipucá, La Unión, El Salvador). Buyers tap any lot on the map, see its
real size and street frontage, and open it in 3D with one of three illustrative house
designs (Brisa 85 m², Ceiba 140 m², Pacífico 210 m²). Spanish first, with English.

The house designs are illustrative reference concepts, not an offer.

## What's in here

| Folder | What it is |
|---|---|
| `viewer/` | The web app: plain HTML, CSS and JavaScript modules, with Three.js loaded from jsDelivr. No build step. |
| `viewer/data/site.json` | Every lot, street, park and protection zone in metres, extracted from the official plan |
| `pipeline/` | Python (standard library only) that reads `source/plan.pdf` and writes `site.json` |
| `source/plan.pdf` | The signed lot-distribution plan (Nov 2026, scale 1:1650) |
| `docs/` | Design document and build plan |

## Run it locally

```powershell
python -m http.server 8765 --directory viewer
```

Then open http://localhost:8765. The tests are at http://localhost:8765/tests/index.html
and http://localhost:8765/tests/scene.check.html.

## Rebuild the lot data from the PDF

```powershell
python -I pipeline/build_site.py
python -I -m unittest discover -s pipeline/tests -t .
```

## Connect WhatsApp

Set the sales number (country code, no `+` or spaces) in `viewer/js/config.js`:

```js
whatsapp: "503XXXXXXXX",
```

With a number set, "Me interesa" opens WhatsApp with the lot and design already written.
Without one, it shows the message for the buyer to copy.

## Publish

`viewer/` is a static site. Any static host can serve it unchanged, for example GitHub
Pages, Netlify or Cloudflare Pages. GitHub Pages on a private repository needs a paid
GitHub plan.

## Live site

https://gabe-26.github.io/villas-de-polanco-lotes/ (GitHub Pages, served from the
`gh-pages` branch, which holds only the `viewer/` folder).

To publish changes after committing them on `main`:

```powershell
git subtree push --prefix viewer origin gh-pages
```

## Credits

Photographic textures and the sky HDRI are from [Poly Haven](https://polyhaven.com)
(CC0, public domain): clay_roof_tiles_02, white_plaster_02, brown_planks_05,
terracotta_floor_tiles, floor_tiles_06, concrete_pavement, asphalt_02, leafy_grass,
concrete_floor_01 and qwantani_afternoon_puresky. The "Foto realista" photo mode uses
[three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer) (MIT).
Add `?lite` to the URL to force the lighter look, `?hq` to force the realistic one.
Interior textures (wood_floor, long_white_tiles, poly_wool_herringbone, rough_linen, knitted_fleece, oak_veneer_01, natural_walnut_veneer) are also from Poly Haven (CC0).
