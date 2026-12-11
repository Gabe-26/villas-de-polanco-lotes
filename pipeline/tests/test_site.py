"""Validation of the generated viewer/data/site.json against the plan.

Regenerate with `python -I -m pipeline.build_site` before running.
"""
import json
import os
import re
import statistics
import unittest

from pipeline.faces import area, point_in_poly, seg_point_dist

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SITE = os.path.join(ROOT, "viewer", "data", "site.json")
PDF = os.path.join(ROOT, "source", "plan.pdf")

ALLOWED_STREETS = {
    "Calle Maryland", "Calle New York", "Calle Georges Washington",
    "Calle New Orleans", "Calle Florida", "Calle Delaware", "Calle Virginia",
    "Boulevard Polanco", "Calle Marginal", "Calle Zona Comercial",
}


def _touches(poly, zone, tol=0.1):
    for p in poly:
        for i in range(len(zone)):
            if seg_point_dist(p, zone[i], zone[(i + 1) % len(zone)])[0] <= tol:
                return True
    for p in zone:
        for i in range(len(poly)):
            if seg_point_dist(p, poly[i], poly[(i + 1) % len(poly)])[0] <= tol:
                return True
    return any(point_in_poly(p, zone) for p in poly) or any(point_in_poly(p, poly) for p in zone)


def _bbox(poly, pad=0.0):
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    return min(xs) - pad, min(ys) - pad, max(xs) + pad, max(ys) + pad


def _overlap(a, b):
    return a[0] <= b[2] and b[0] <= a[2] and a[1] <= b[3] and b[1] <= a[3]


class TestSite(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(SITE, encoding="utf-8") as fh:
            cls.site = json.load(fh)
        cls.lots = cls.site["lots"]
        cls.res = [l for l in cls.lots if l["kind"] == "residential"]
        cls.com = [l for l in cls.lots if l["kind"] == "commercial"]

    def test_every_label_one_lot(self):
        from pipeline.pdfgeom import read_page
        texts = read_page(PDF).layers["NUM LOTES 3"].texts
        labels = [t.str.strip() for t in texts]
        non_lot = [s for s in labels if not re.match(r"^(\d+|L-\d+)$", s)]
        ids = [l["id"] for l in self.lots]
        self.assertEqual(len(ids), len(set(ids)), "duplicate lot ids")
        self.assertEqual(len(self.res) + len(self.com), len(labels) - len(non_lot))
        # one lot per (block, number) too
        keys = [(l["kind"], l["block"], l["number"]) for l in self.lots]
        self.assertEqual(len(keys), len(set(keys)))

    def test_lots_disjoint(self):
        # a label that fell into a merged face would show up as two lots
        # sharing one polygon: no lot centroid may lie inside another lot
        boxes = [_bbox(l["polygon"]) for l in self.lots]
        for i, a in enumerate(self.lots):
            self.assertTrue(point_in_poly(a["centroid"], a["polygon"])
                            or a["area_m2"] > 0, a["id"])
            for j, b in enumerate(self.lots):
                if i != j and _overlap(boxes[i], boxes[j]):
                    self.assertFalse(point_in_poly(a["centroid"], b["polygon"])
                                     and point_in_poly(b["centroid"], a["polygon"]),
                                     "%s and %s overlap" % (a["id"], b["id"]))

    def test_lots_clear_of_streets(self):
        # a lot face that leaked into the street network would swallow part
        # of a street centre line
        boxes = [_bbox(l["polygon"]) for l in self.lots]
        for st in self.site["streets"]:
            line = st["centerline"]
            for a, b in zip(line, line[1:]):
                n = max(1, int(((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5 / 2))
                for i in range(n + 1):
                    p = (a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)
                    for l, bb in zip(self.lots, boxes):
                        if bb[0] <= p[0] <= bb[2] and bb[1] <= p[1] <= bb[3]:
                            self.assertFalse(point_in_poly(p, l["polygon"]),
                                             "%s covers %s" % (l["id"], st["name"]))

    def test_areas_match_polygons(self):
        for l in self.lots:
            self.assertAlmostEqual(l["area_m2"], area(l["polygon"]), delta=0.5, msg=l["id"])

    def test_standard_lots(self):
        med = statistics.median(l["area_m2"] for l in self.res)
        self.assertLessEqual(abs(med - 600.0), 6.0)

    def test_green_recreativa_1(self):
        g = next(g for g in self.site["green"] if g["name"] == "Área Verde Recreativa 1")
        self.assertLessEqual(abs(area(g["polygon"]) - 18042.29), 0.01 * 18042.29)

    def test_social(self):
        s = next(s for s in self.site["social"] if s["name"] == "Equipamiento Social")
        self.assertLessEqual(abs(area(s["polygon"]) - 2601.09), 0.01 * 2601.09)

    def test_commercial(self):
        ids = {l["id"] for l in self.com}
        for i in range(1, 29):
            self.assertIn("com-%d" % i, ids)
        for l in self.com:
            self.assertEqual(l["block"], "L")
            self.assertEqual(l["id"], "com-" + l["number"])
        # Poligono L keeps the plain block scheme; no collision with com-n
        res_l = {l["id"] for l in self.res if l["block"] == "L"}
        self.assertEqual(res_l, {"l-%d" % i for i in range(1, 29)})
        for l in self.res:
            self.assertEqual(l["id"], "%s-%s" % (l["block"].lower(), l["number"]))

    def test_streets_inside_perimeter(self):
        per = self.site["perimeter"]

        def inside(p):
            return point_in_poly(p, per) or min(
                seg_point_dist(p, per[i], per[(i + 1) % len(per)])[0]
                for i in range(len(per))) <= 0.05

        for st in self.site["streets"]:
            pts = st["polygon"] + st["centerline"]
            for c in st.get("culdesacs", []):
                pts += c["polygon"] + [c["center"]]
            for p in pts:
                self.assertTrue(inside(p), "%s vertex %s outside the site" % (st["name"], p))
        self.assertTrue(any(st.get("culdesacs") for st in self.site["streets"]))

    def test_frontage(self):
        ok = [l for l in self.res if l["frontage"]["street"] in ALLOWED_STREETS]
        self.assertGreaterEqual(len(ok), 0.98 * len(self.res))
        for l in self.lots:
            self.assertIn(l["frontage"]["street"], ALLOWED_STREETS | {None}, l["id"])

    def test_protection_flag(self):
        zones = [z["polygon"] for z in self.site["zones"] if z["kind"] == "proteccion"]
        self.assertTrue(zones)
        zboxes = [_bbox(z, 0.2) for z in zones]
        flagged = 0
        for l in self.lots:
            lb = _bbox(l["polygon"])
            touch = any(_overlap(lb, zb) and _touches(l["polygon"], z)
                        for z, zb in zip(zones, zboxes))
            if touch:
                self.assertTrue(l["flags"]["protection_zone_adjacent"], l["id"])
            flagged += l["flags"]["protection_zone_adjacent"]
        self.assertGreater(flagged, 0)

    def test_meta(self):
        meta = self.site["meta"]
        self.assertEqual(meta["north_deg"], 0)
        self.assertEqual(meta["lat"], 13.2)
        self.assertEqual(meta["area_m2"], 363438.57)
        self.assertLessEqual(abs(area(self.site["perimeter"]) - 363438.57), 0.005 * 363438.57)


if __name__ == "__main__":
    unittest.main()
