"""Build viewer/data/site.json from the plan PDF.

Official command (from the repository root):

    C:/Users/zgta/AppData/Local/Python/bin/python -I pipeline/build_site.py [--svg out.svg]

It writes viewer/data/site.json and prints the validation summary; --svg also
writes a debug drawing of the extracted lots. (`python -I -m
pipeline.build_site` cannot work: -I keeps the current directory off
sys.path. Run as a script, this module puts the repository root on sys.path
itself.)

Lot ids: residential "<block>-<n>" (e.g. "a-12", "l-3"); commercial lots
L-1..L-28 are "com-<n>" (block "L", kind "commercial").

Streets: every polygon and centre line is clipped to the site perimeter. A
street end with a cul-de-sac turnaround circle on the drawing carries
"culdesacs": [{"center": [x, y], "r": R, "polygon": [...]}], the polygon
being the flattened circle clipped to the perimeter. Calle Marginal runs
outside the perimeter: only its 1.5 m in-site sidewalk strip remains.

Lots are reconstructed as planar faces (pipeline.faces) of the boundary line
work: layer "0" (lot and street lines, minus the 45-degree hatching), layer
"PERIMETRO GENERAL" (commercial lot divisions), layer "QUEBRADA_APROXIMADA"
(protection-strip edges, drawn dashed: the dashes are bridged) and the
georeferenced perimeter. Each lot label in layer "NUM LOTES 3" picks the face
that contains it. Blocks come from the "POLIGONO X" labels of the same street
band; street names from the street-name texts on each centre line (layer
"linder" dash-dot lines). pipeline/overrides.json is applied last.

All coordinates are local metres (E, N), origin at the perimeter centroid,
+y = true north (see pipeline.georef).
"""
import json
import math
import os
import re
import sys
from collections import defaultdict

if __package__ in (None, ""):
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from pipeline import faces  # noqa: E402
from pipeline.faces import (area, build_graph, centroid, clean, point_in_poly,
                            seg_point_dist, split_segments, trace_face)
from pipeline.georef import Georef
from pipeline.pdfgeom import read_page

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "source", "plan.pdf")
OUT = os.path.join(ROOT, "viewer", "data", "site.json")
OVERRIDES = os.path.join(ROOT, "pipeline", "overrides.json")

SITE_NAME = "Villas de Polanco"
SITE_AREA_M2 = 363438.57          # perimeter table, "SUPERFICIE"
LAT = 13.2
SNAP_TOL = 0.10                   # m; corner gaps on the sheet are up to ~8 cm

# Street geometry (bearing S 78°22'12.28" W for every east-west street,
# S 11°37'47.72" E for the boulevard).
EW_ANGLE = 90.0 - (78 + 22 / 60 + 12.28 / 3600)        # deg from east
BLVD_ANGLE = EW_ANGLE + 90.0
EW_WIDTH = 11.0          # section A-A: DV = 11.00
BLVD_WIDTH = 25.0        # section B-B: 25.00
CZC_WIDTH = 19.0         # 60 m block = 2 x 20.50 lots + street
MARGINAL_WIDTH = 7.0     # perimeter to the "zona de retiro" strip (outside)
MARGINAL_VERTICES = range(19, 25)   # perimeter vertices 19..24 front the highway
MARGINAL_SIDEWALK = 1.5  # lot fronts sit 1.5 m inside the perimeter on the highway
END_ZONE = 12.0          # street ends: bulb / hammerhead region beyond the centre line
END_WIDEN = 3.5          # hammerhead notches are 3 m deep, bulbs ~2 m wider
CULDESAC_R = 8.0         # turnaround right-of-way radius (curb R 6.50 + 1.50)
BULB_RADIUS = 12.0       # lot edges this close to a centre-line end face its bulb
EXTEND_MAX = 3.5         # m; a strip edge may stop this short of the line it meets

STREET_NAMES = {
    "CALLE MARYLAND": "Calle Maryland",
    "CALLE NEW YORK": "Calle New York",
    "CALLE GEORGES WASHINGTON": "Calle Georges Washington",
    "CALLE NEW ORLEANS": "Calle New Orleans",
    "CALLE FLORIDA": "Calle Florida",
    "CALLE DELAWARE": "Calle Delaware",
    "CALLE VIRGINIA": "Calle Virginia",
    "BOULEVARD POLANCO": "Boulevard Polanco",
    "CALLE MARGINAL": "Calle Marginal",
    "CALLE ZONA COMERCIAL": "Calle Zona Comercial",
}
EW_STREETS = {"Calle Maryland", "Calle New York", "Calle Georges Washington",
              "Calle New Orleans", "Calle Florida", "Calle Delaware", "Calle Virginia"}
# frontage preference when a lot touches several streets
RES_PRIORITY = ["ew", "Boulevard Polanco", "Calle Zona Comercial", "Calle Marginal"]
COM_PRIORITY = ["Calle Zona Comercial", "Calle Marginal", "ew", "Boulevard Polanco"]

GREEN = [  # (area text on the sheet, name, kind, official m2)
    ("18,042.29 m2", "Área Verde Recreativa 1", "recreativa", 18042.29),
    ("2,234.89 m2", "Área Verde Recreativa 2", "recreativa", 2234.89),
    ("1,200.10 m2", "Área Verde Recreativa 3", "recreativa", 1200.10),
    ("1,965.79 m2", "Área Verde Ecológica 1", "ecologica", 1965.79),
    ("1,808.14 m2", "Área Verde Ecológica 2", "ecologica", 1808.14),
    ("564.99 m2", "Área Verde Ecológica 3", "ecologica", 564.99),
]
SOCIAL = [("2,601.09 m2", "Equipamiento Social", 2601.09)]

LOT_RE = re.compile(r"^\d+$")
COM_RE = re.compile(r"^L-(\d+)$")


# ------------------------------------------------------------------ helpers

def text_center(t):
    """Approximate centre of a text run (page units): origin is the baseline
    start; glyphs are ~0.6 x size wide and ~0.7 x size tall."""
    w = len(t.str.strip()) * t.size * 0.6
    h = t.size * 0.7
    a = math.radians(t.angle_deg)
    return (t.x + math.cos(a) * w / 2 - math.sin(a) * h / 2,
            t.y + math.sin(a) * w / 2 + math.cos(a) * h / 2)


def frame(angle_deg):
    a = math.radians(angle_deg)
    u = (math.cos(a), math.sin(a))
    return u, (-u[1], u[0])


def dot(p, v):
    return p[0] * v[0] + p[1] * v[1]


def angle_of(a, b):
    return math.degrees(math.atan2(b[1] - a[1], b[0] - a[0])) % 180.0


def angle_diff(a, b):
    d = abs(a - b) % 180.0
    return min(d, 180.0 - d)


def r2(v):
    return round(v + 0.0, 2)


def rpt(p):
    return [r2(p[0]), r2(p[1])]


def rpoly(poly):
    out = []
    for p in poly:
        q = rpt(p)
        if not out or q != out[-1]:
            out.append(q)
    if len(out) > 1 and out[0] == out[-1]:
        out.pop()
    return out


def offset_polyline(line, d):
    """Offset an open polyline by d (left positive), mitred joins."""
    out = []
    n = len(line)
    for i in range(n):
        if i == 0:
            a, b = line[0], line[1]
        elif i == n - 1:
            a, b = line[-2], line[-1]
        else:
            a, b = line[i - 1], line[i + 1]
        if 0 < i < n - 1:
            # mitre: average of the two segment normals, scaled
            n1 = _normal(line[i - 1], line[i])
            n2 = _normal(line[i], line[i + 1])
            m = (n1[0] + n2[0], n1[1] + n2[1])
            ml = math.hypot(*m)
            m = (m[0] / ml, m[1] / ml)
            k = d / max(0.2, dot(m, n1))
            out.append((line[i][0] + m[0] * k, line[i][1] + m[1] * k))
        else:
            nn = _normal(a, b)
            out.append((line[i][0] + nn[0] * d, line[i][1] + nn[1] * d))
    return out


def _normal(a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    L = math.hypot(dx, dy)
    return (-dy / L, dx / L)


def buffer_polyline(line, w):
    left = offset_polyline(line, w / 2)
    right = offset_polyline(line, -w / 2)
    poly = left + right[::-1]
    if faces.signed_area(poly) < 0:
        poly.reverse()
    return poly


# ------------------------------------------------------------------ geometry

class Site:
    def __init__(self, page, geo, overrides):
        self.page = page
        self.geo = geo
        self.ov = overrides
        self.per = list(geo.perimeter_m)
        self.per_edges = [(self.per[i], self.per[(i + 1) % len(self.per)])
                          for i in range(len(self.per))]
        self.warnings = []

    def m(self, p):
        return self.geo.to_m(*p)

    def near_site(self, p, margin=1.0):
        if point_in_poly(p, self.per):
            return True
        return min(seg_point_dist(p, a, b)[0] for a, b in self.per_edges) < margin

    def texts(self, layer="NUM LOTES 3"):
        for t in self.page.layers[layer].texts:
            yield t.str.strip(), self.m(text_center(t)), t

    # -------------------------------------------------------- boundaries
    def boundaries(self):
        segs = list(self.per_edges)
        hatch = []
        for lay in ("0", "PERIMETRO GENERAL"):
            for path in self.page.layers[lay].paths:
                pts = [self.m(p) for p in path]
                if lay == "0" and len(pts) == 2:
                    ang = angle_of(*pts)
                    if 40.0 <= ang <= 50.0:       # protection-strip hatching
                        if self.near_site(pts[0], 0):
                            hatch.append(pts)
                        continue
                for a, b in zip(pts, pts[1:]):
                    if self.near_site(a) or self.near_site(b):
                        segs.append((a, b))
        qpaths = [[self.m(p) for p in path]
                  for path in self.page.layers["QUEBRADA_APROXIMADA"].paths]
        qpaths = [q for q in qpaths if any(self.near_site(p) for p in q)]
        bridges, loose = bridge_dashes(qpaths)
        for q in qpaths:
            segs.extend(zip(q, q[1:]))
        segs.extend(bridges)
        # dash ends that stop just short of the perimeter or a lot line
        extensions = extend_ends(loose, segs, EXTEND_MAX)
        segs.extend(extensions)
        bridges = bridges + extensions
        self.qpaths = qpaths
        self.hatch = hatch
        self.bridges = bridges
        self.segs = split_segments(segs, tol=SNAP_TOL)
        self.graph = build_graph(self.segs)
        # graph nodes lying on the protection-strip / creek line work
        qsegs = [e for q in qpaths for e in zip(q, q[1:])] + bridges
        cell = 5.0
        buckets = defaultdict(list)
        for a, b in qsegs:
            for i in range(math.floor(min(a[0], b[0]) / cell), math.floor(max(a[0], b[0]) / cell) + 1):
                for j in range(math.floor(min(a[1], b[1]) / cell), math.floor(max(a[1], b[1]) / cell) + 1):
                    buckets[(i, j)].append((a, b))
        self.creek_nodes = set()
        for node in self.graph.adj:
            key = (math.floor(node[0] / cell), math.floor(node[1] / cell))
            if any(seg_point_dist(node, a, b)[0] <= SNAP_TOL for a, b in buckets.get(key, ())):
                self.creek_nodes.add(node)

    def face_at(self, p):
        return trace_face(self.graph, p)

    # -------------------------------------------------------- streets
    def streets(self):
        """-> list of street dicts with geometry for frontage tests."""
        u, n = frame(EW_ANGLE)
        lines = defaultdict(list)          # rounded offset -> [(s0, s1, L, off)]
        blvd = []
        for path in self.page.layers["linder"].paths:
            pts = [self.m(p) for p in path]
            for a, b in zip(pts, pts[1:]):
                L = math.dist(a, b)
                if L < 0.5:
                    continue
                ang = angle_of(a, b)
                if angle_diff(ang, EW_ANGLE) < 0.3:
                    off = dot(a, n)
                    s0, s1 = sorted((dot(a, u), dot(b, u)))
                    lines[round(off)].append((s0, s1, L, off))
                elif angle_diff(ang, BLVD_ANGLE) < 0.3:
                    blvd.append((a, b, L))
        ew = []
        for k, v in sorted(lines.items()):
            tot = sum(x[2] for x in v)
            if tot < 100:
                continue
            off = sum(x[3] * x[2] for x in v) / tot
            ew.append({"off": off, "s0": min(x[0] for x in v),
                       "s1": max(x[1] for x in v), "len": tot})
        # boulevard: two carriageway centre lines; the street axis is midway
        ub, nb = frame(BLVD_ANGLE)
        groups = defaultdict(list)
        for a, b, L in blvd:
            groups[round(dot(a, nb))].append((a, b, L))
        main = sorted(groups.values(), key=lambda g: -sum(x[2] for x in g))[:2]
        offs = [sum(dot(a, nb) * L for a, b, L in g) / sum(L for _, _, L in g)
                for g in main]
        boff = sum(offs) / len(offs)
        bs = [dot(p, ub) for g in main for a, b, _ in g for p in (a, b)]
        self.blvd = {"off": boff, "s0": min(bs), "s1": max(bs)}

        # names: street-name texts -> nearest centre line
        labels = [(STREET_NAMES.get(s), p) for s, p, t in self.texts()
                  if s in STREET_NAMES and self.near_site(p, 20)]
        for extra in self.ov.get("street_labels", []):
            labels.append((extra["name"], tuple(extra["at"])))
        for st in ew:
            st["names"] = set()
        boulevard_hits = 0
        for name, p in labels:
            if name == "Boulevard Polanco":
                if abs(dot(p, nb) - boff) < BLVD_WIDTH / 2:
                    boulevard_hits += 1
                continue
            if name == "Calle Marginal":
                continue
            v, s = dot(p, n), dot(p, u)
            best = min(ew, key=lambda st: abs(st["off"] - v))
            if abs(best["off"] - v) < 6.0 and best["s0"] - 5 <= s <= best["s1"] + 5:
                best["names"].add(name)
            else:
                self.warnings.append("street label %s not on a centre line" % name)
        out = []
        for st in ew:
            if len(st["names"]) != 1:
                self.warnings.append("centre line at v=%.1f has names %s"
                                     % (st["off"], sorted(st["names"])))
                st["name"] = None
            else:
                st["name"] = next(iter(st["names"]))
            st["width"] = CZC_WIDTH if st["name"] == "Calle Zona Comercial" else EW_WIDTH
            st["kind"] = "ew" if st["name"] != "Calle Zona Comercial" else "czc"
            a = (u[0] * st["s0"] + n[0] * st["off"], u[1] * st["s0"] + n[1] * st["off"])
            b = (u[0] * st["s1"] + n[0] * st["off"], u[1] * st["s1"] + n[1] * st["off"])
            st["centerline"] = [a, b]
            out.append(st)
        self.ew = sorted(out, key=lambda st: st["off"])
        a = (ub[0] * self.blvd["s0"] + nb[0] * boff, ub[1] * self.blvd["s0"] + nb[1] * boff)
        b = (ub[0] * self.blvd["s1"] + nb[0] * boff, ub[1] * self.blvd["s1"] + nb[1] * boff)
        self.blvd["centerline"] = [a, b]
        if not boulevard_hits:
            self.warnings.append("no BOULEVARD POLANCO label on the boulevard")
        # calle marginal: 3.5 m outside perimeter vertices 19..24
        line = [self.per[i - 1] for i in MARGINAL_VERTICES]
        # outside = right of a counter-clockwise ring, left of a clockwise one
        sign = -1 if faces.signed_area(self.per) > 0 else 1
        mid = (MARGINAL_WIDTH - MARGINAL_SIDEWALK) / 2
        self.marginal = offset_polyline(line, sign * mid)
        self.marginal_edges = list(zip(line, line[1:]))

    def culdesacs(self):
        """Turnaround circles: arcs in layer 0 of the right-of-way radius
        (8.00 m: curb radius 6.50 + 1.50 sidewalk) centred on a street's
        centre line just beyond one of its ends. -> {street name: [centre]}"""
        u, n = frame(EW_ANGLE)
        arcs = []
        for path in self.page.layers["0"].paths:
            if len(path) < 5:
                continue
            pts = [self.m(p) for p in path]
            c = _circle3(pts[0], pts[len(pts) // 2], pts[-1])
            if c and abs(c[1] - CULDESAC_R) < 0.15 and all(
                    abs(math.dist(c[0], q) - c[1]) < 0.15 for q in pts):
                arcs.append(c[0])
        out = defaultdict(list)
        for st in self.ew:
            if st["name"] is None:
                continue
            for end in st["centerline"]:
                near = [c for c in arcs if math.dist(c, end) < 12
                        and abs(dot(c, n) - st["off"]) < 1.0]
                if near:
                    cx = sum(c[0] for c in near) / len(near)
                    cy = sum(c[1] for c in near) / len(near)
                    out[st["name"]].append((cx, cy))
        return out

    def street_records(self):
        """Street geometry clipped to the site perimeter."""
        per = self.per
        bulbs = self.culdesacs()
        recs = []

        def rec(name, poly, line, width):
            r = {"name": name, "polygon": clip_to_convex(per, poly),
                 "centerline": clip_line(line, per), "width": width}
            if bulbs.get(name):
                r["culdesacs"] = [
                    {"center": c, "r": CULDESAC_R,
                     "polygon": clip_to_convex(per, circle_poly(c, CULDESAC_R))}
                    for c in bulbs[name]]
            recs.append(r)

        for st in self.ew:
            if st["name"] is None:
                continue
            rec(st["name"], buffer_polyline(st["centerline"], st["width"]),
                st["centerline"], st["width"])
        rec("Boulevard Polanco", buffer_polyline(self.blvd["centerline"], BLVD_WIDTH),
            self.blvd["centerline"], BLVD_WIDTH)
        # Calle Marginal: the roadway is outside the perimeter; the site holds
        # its 1.5 m sidewalk between the commercial lot fronts and the perimeter
        line = [p for p, _ in self.marginal_edges] + [self.marginal_edges[-1][1]]
        sign = 1 if faces.signed_area(per) > 0 else -1          # inward
        i0, i1 = MARGINAL_VERTICES[0] - 1, MARGINAL_VERTICES[-1] - 1
        before = (per[i0 - 1], per[i0])                        # side 18-19
        after = (per[i1], per[(i1 + 1) % len(per)])             # side 24-25

        def inset(d):
            # offset, with both ends slid along the neighbouring perimeter sides
            q = offset_polyline(line, sign * d)
            q[0] = _line_cross(q[0], q[1], *before)
            q[-1] = _line_cross(q[-2], q[-1], *after)
            return q

        poly = line + inset(MARGINAL_SIDEWALK)[::-1]
        if faces.signed_area(poly) < 0:
            poly.reverse()
        recs.append({"name": "Calle Marginal", "polygon": poly,
                     "centerline": inset(MARGINAL_SIDEWALK / 2),
                     "width": MARGINAL_SIDEWALK})
        return recs

    def frontage(self, poly, kind):
        """-> (street name, a, b) for the lot edge(s) on the preferred street."""
        u, n = frame(EW_ANGLE)
        ub, nb = frame(BLVD_ANGLE)
        hits = defaultdict(list)       # street name -> [(a, b)]
        for i in range(len(poly)):
            a, b = poly[i], poly[(i + 1) % len(poly)]
            if math.dist(a, b) < 1.0:
                continue
            ang = angle_of(a, b)
            mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            if angle_diff(ang, EW_ANGLE) < 3.0:
                v, s = dot(mid, n), dot(mid, u)
                for st in self.ew:
                    if st["name"] is None:
                        continue
                    dv = abs(v - st["off"]) - st["width"] / 2
                    near_end = s < st["s0"] + END_ZONE or s > st["s1"] - END_ZONE
                    # cul-de-sac bulbs and hammerheads widen the street at its
                    # ends; the dash-dot centre line stops short of the end
                    if ((abs(dv) < 0.5 or (near_end and -0.5 < dv < END_WIDEN))
                            and st["s0"] - END_ZONE <= s <= st["s1"] + END_ZONE):
                        hits[st["name"]].append((a, b))
            if angle_diff(ang, BLVD_ANGLE) < 3.0:
                v, s = dot(mid, nb), dot(mid, ub)
                if (abs(abs(v - self.blvd["off"]) - BLVD_WIDTH / 2) < 0.5
                        and self.blvd["s0"] - 1 <= s <= self.blvd["s1"] + 1):
                    hits["Boulevard Polanco"].append((a, b))
            for pa, pb in self.marginal_edges:
                # commercial lots stop at the 1.5 m sidewalk inside the perimeter
                if (angle_diff(ang, angle_of(pa, pb)) < 3.0
                        and seg_point_dist(a, pa, pb)[0] < MARGINAL_SIDEWALK + 0.5
                        and seg_point_dist(b, pa, pb)[0] < MARGINAL_SIDEWALK + 0.5):
                    hits["Calle Marginal"].append((a, b))
        if not hits:
            # lot whose only street edge is the arc of a cul-de-sac bulb:
            # the edges near the end of a centre line (the bulb centre)
            for st in self.ew:
                if st["name"] is None:
                    continue
                for end in st["centerline"]:
                    for i in range(len(poly)):
                        a, b = poly[i], poly[(i + 1) % len(poly)]
                        mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
                        if math.dist(mid, end) < BULB_RADIUS:
                            hits[st["name"]].append((a, b))
        if not hits:
            return None, None, None
        prio = RES_PRIORITY if kind == "residential" else COM_PRIORITY

        def rank(name):
            cat = "ew" if name in EW_STREETS else name
            length = sum(math.dist(a, b) for a, b in hits[name])
            return (prio.index(cat), -length)

        name = min(hits, key=rank)
        segs = hits[name]
        # merge the edges into one frontage line along the street
        d = max(segs, key=lambda e: math.dist(*e))
        d = (d[1][0] - d[0][0], d[1][1] - d[0][1])
        pts = sorted((p for e in segs for p in e), key=lambda p: dot(p, d))
        return name, pts[0], pts[-1]


def _circle3(a, b, c):
    """Circle through three points -> (centre, radius) or None."""
    ax, ay = a
    bx, by = b
    cx, cy = c
    d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
    if abs(d) < 1e-9:
        return None
    ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay)
          + (cx * cx + cy * cy) * (ay - by)) / d
    uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx)
          + (cx * cx + cy * cy) * (bx - ax)) / d
    return (ux, uy), math.dist((ux, uy), a)


def circle_poly(c, r, n=32):
    return [(c[0] + r * math.cos(2 * math.pi * i / n), c[1] + r * math.sin(2 * math.pi * i / n))
            for i in range(n)]


def clip_to_convex(subject, clip):
    """Sutherland-Hodgman: the part of `subject` (any simple polygon, here
    the site perimeter) inside the convex polygon `clip`. Every output vertex
    is a subject vertex or lies on a subject edge."""
    if faces.signed_area(clip) < 0:
        clip = clip[::-1]
    out = list(subject)
    for i in range(len(clip)):
        a, b = clip[i], clip[(i + 1) % len(clip)]
        inside = lambda p: (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0
        src, out = out, []
        for j in range(len(src)):
            p, q = src[j - 1], src[j]
            if inside(q):
                if not inside(p):
                    out.append(_line_cross(p, q, a, b))
                out.append(q)
            elif inside(p):
                out.append(_line_cross(p, q, a, b))
        if not out:
            return []
    if faces.signed_area(out) < 0:
        out.reverse()
    return out


def _line_cross(p, q, a, b):
    """Point where segment p-q crosses the infinite line a-b."""
    dx, dy = q[0] - p[0], q[1] - p[1]
    ex, ey = b[0] - a[0], b[1] - a[1]
    den = dx * ey - dy * ex
    t = ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / den
    return (p[0] + t * dx, p[1] + t * dy)


def clip_line(line, poly):
    """Longest piece of the segment line[0]-line[-1] that lies inside poly."""
    a, b = line[0], line[-1]
    ts = [0.0, 1.0]
    for i in range(len(poly)):
        c, d = poly[i], poly[(i + 1) % len(poly)]
        rx, ry = b[0] - a[0], b[1] - a[1]
        sx, sy = d[0] - c[0], d[1] - c[1]
        den = rx * sy - ry * sx
        if den == 0:
            continue
        t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den
        u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den
        if 0 < t < 1 and 0 <= u <= 1:
            ts.append(t)
    ts.sort()
    at = lambda t: (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
    best = None
    for t0, t1 in zip(ts, ts[1:]):
        if t1 - t0 > 1e-9 and point_in_poly(at((t0 + t1) / 2), poly):
            if best is None or t1 - t0 > best[1] - best[0]:
                best = (t0, t1)
    return [at(best[0]), at(best[1])] if best else []


def bridge_dashes(paths, max_gap=15.0, max_angle=15.0):
    """The protection-strip edges are drawn with a dashed linetype: join each
    free dash end to the next dash that continues it (roughly collinear),
    nearest first. -> list of bridge segments."""
    ends = []
    for k, q in enumerate(paths):
        if len(q) < 2:
            continue
        for e, prev in ((q[0], q[1]), (q[-1], q[-2])):
            dx, dy = e[0] - prev[0], e[1] - prev[1]
            L = math.hypot(dx, dy)
            if L > 0:
                ends.append((k, e, (dx / L, dy / L)))
    free = []
    for i, x in enumerate(ends):
        if not any(j != i and math.dist(x[1], y[1]) < SNAP_TOL for j, y in enumerate(ends)):
            free.append(x)
    cmin = math.cos(math.radians(max_angle))
    cand = []
    for i, (k1, e1, d1) in enumerate(free):
        for j in range(i + 1, len(free)):
            k2, e2, d2 = free[j]
            if k1 == k2:
                continue
            v = (e2[0] - e1[0], e2[1] - e1[1])
            D = math.hypot(*v)
            if D > max_gap or D < 1e-9:
                continue
            if dot(v, d1) / D > cmin and -dot(v, d2) / D > cmin:
                cand.append((D, i, j))
    cand.sort()
    used = set()
    bridges = []
    for D, i, j in cand:
        if i in used or j in used:
            continue
        used.update((i, j))
        bridges.append((free[i][1], free[j][1]))
    loose = [(e, d) for i, (k, e, d) in enumerate(free) if i not in used]
    return bridges, loose


def extend_ends(ends, segs, max_len):
    """Extend each free line end (point, outward direction) forward until it
    meets another segment, if that happens within max_len."""
    cell = 5.0
    grid = defaultdict(list)
    for a, b in segs:
        for i in range(math.floor(min(a[0], b[0]) / cell), math.floor(max(a[0], b[0]) / cell) + 1):
            for j in range(math.floor(min(a[1], b[1]) / cell), math.floor(max(a[1], b[1]) / cell) + 1):
                grid[(i, j)].append((a, b))
    out = []
    for e, d in ends:
        far = (e[0] + d[0] * max_len, e[1] + d[1] * max_len)
        best = None
        for i in range(math.floor(min(e[0], far[0]) / cell), math.floor(max(e[0], far[0]) / cell) + 1):
            for j in range(math.floor(min(e[1], far[1]) / cell), math.floor(max(e[1], far[1]) / cell) + 1):
                for a, b in grid.get((i, j), ()):
                    t = _ray_hit(e, d, a, b)
                    if t is not None and SNAP_TOL < t <= max_len and (best is None or t < best):
                        best = t
        if best is not None:
            out.append((e, (e[0] + d[0] * best, e[1] + d[1] * best)))
    return out


def _ray_hit(o, d, a, b):
    """Distance along ray o + t*d (|d| = 1) to segment a-b, or None."""
    sx, sy = b[0] - a[0], b[1] - a[1]
    den = d[0] * sy - d[1] * sx
    if abs(den) < 1e-12:
        return None
    qx, qy = a[0] - o[0], a[1] - o[1]
    t = (qx * sy - qy * sx) / den
    u = (qx * d[1] - qy * d[0]) / den
    if 0.0 <= u <= 1.0 and t > 0:
        return t
    return None


# ------------------------------------------------------------------ build

def build(page=None, geo=None, overrides=None):
    if page is None:
        page = read_page(SRC)
    if geo is None:
        geo = Georef.from_page(page)
    if overrides is None:
        overrides = load_overrides()
    site = Site(page, geo, overrides)
    site.boundaries()
    site.streets()
    u, n = frame(EW_ANGLE)
    ub, nb = frame(BLVD_ANGLE)
    report = {"unresolved": [], "warnings": site.warnings}

    def band_of(p):
        """(side of the boulevard, number of east-west streets south of p).
        ub points north along the boulevard, so nb = ub rotated +90 deg
        points west."""
        side = "W" if dot(p, nb) - site.blvd["off"] > 0 else "E"
        v = dot(p, n)
        return side, sum(1 for st in site.ew if st["kind"] == "ew" and st["off"] < v)

    # blocks: POLIGONO labels per band
    blocks = {}
    labels_out = []
    for s, p, t in site.texts():
        mm = re.match(r"^POLIGONO ([A-L])$", s)
        if mm:
            key = band_of(p)
            if key in blocks:
                site.warnings.append("two POLIGONO labels in band %s" % (key,))
            blocks[key] = mm.group(1)
            labels_out.append({"text": "POLÍGONO " + mm.group(1), "at": rpt(p)})
        elif s == "ZONA COMERCIAL":
            labels_out.append({"text": "ZONA COMERCIAL", "at": rpt(p)})

    # lots
    lots = []
    seen_faces = {}
    for s, p, t in site.texts():
        com = COM_RE.match(s)
        if not (LOT_RE.match(s) or com):
            continue
        face = site.face_at(p)
        if face is None:
            report["unresolved"].append("%s at %s: no face" % (s, rpt(p)))
            continue
        if com:
            block, number, kind = "L", com.group(1), "commercial"
            lid = "com-" + number
        else:
            key = band_of(p)
            block = blocks.get(key)
            number, kind = s, "residential"
            if block is None:
                report["unresolved"].append("lot %s at %s: no block (band %s)" % (s, rpt(p), key))
                continue
            lid = block.lower() + "-" + number
        fkey = frozenset(face)
        if fkey in seen_faces:
            report["unresolved"].append("%s shares a face with %s" % (lid, seen_faces[fkey]))
        seen_faces[fkey] = lid
        lots.append({"id": lid, "block": block, "number": number, "kind": kind,
                     "label_at": p, "raw": face})

    # green, social
    green, social = [], []
    text_pos = {s: p for s, p, t in site.texts()}
    for txt, name, kind, official in GREEN:
        face = site.face_at(text_pos[txt]) if txt in text_pos else None
        if face is None:
            report["unresolved"].append("green %s: no face" % name)
            continue
        green.append({"name": name, "kind": kind, "area_m2": official, "raw": face,
                      "polygon": clean(face, collinear_tol=0.02)})
    for txt, name, official in SOCIAL:
        face = site.face_at(text_pos[txt]) if txt in text_pos else None
        if face is None:
            report["unresolved"].append("social %s: no face" % name)
            continue
        social.append({"name": name, "area_m2": official, "raw": face,
                       "polygon": clean(face, collinear_tol=0.02)})

    # protection zones: faces holding the strip hatching. A face qualifies if
    # it borders the creek / strip line work, is not a lot or green area, and
    # no street centre line runs through it (hatch ends poke into some
    # cul-de-sac bulbs; the cross-hatched caseta sits on the boulevard).
    taken = {frozenset(l["raw"]) for l in lots}
    taken |= {frozenset(g["raw"]) for g in green + social}
    street_pts = []
    for st in site.ew + [site.blvd]:
        a, b = st["centerline"]
        k = max(1, int(math.dist(a, b)))
        street_pts += [(a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k)
                       for i in range(k + 1)]
    zone_faces = []
    rejected = []
    for h in site.hatch:
        mid = ((h[0][0] + h[1][0]) / 2, (h[0][1] + h[1][1]) / 2)
        if any(point_in_poly(mid, z) for z in zone_faces + rejected):
            continue
        f = site.face_at(mid)
        if f is None:
            continue
        k = frozenset(f)
        if (area(f) > 30000 or k in taken or not (k & site.creek_nodes)
                or any(point_in_poly(p, f) for p in street_pts)):
            rejected.append(f)
            continue
        zone_faces.append(f)
    zones = [{"kind": "proteccion", "polygon": clean(f, collinear_tol=0.02)}
             for f in zone_faces]
    for s, p, t in site.texts():
        if s == "ZONA DE PROTECCION" and not any(point_in_poly(p, z) for z in zone_faces):
            report["warnings"].append("ZONA DE PROTECCION label at %s is in no zone%s" % (
                rpt(p), "" if point_in_poly(p, site.per) else " (outside the site)"))

    # lot attributes
    edge_owner = defaultdict(set)
    for lot in lots:
        r = lot["raw"]
        for i in range(len(r)):
            a, b = r[i], r[(i + 1) % len(r)]
            edge_owner[(a, b) if a < b else (b, a)].add(lot["id"])
    neighbours = defaultdict(set)
    for owners in edge_owner.values():
        for a in owners:
            neighbours[a] |= owners - {a}
    zone_polys = [z["polygon"] for z in zones]
    for lot in lots:
        poly = clean(lot["raw"], collinear_tol=0.02)
        lot["polygon"] = poly
        lot["area_m2"] = area(poly)
        lot["centroid"] = centroid(poly)
        name, a, b = site.frontage(poly, lot["kind"])
        lot["frontage"] = {"street": name, "a": a, "b": b}
        lot["neighbours"] = sorted(neighbours[lot["id"]], key=_id_key)
        lot["flags"] = {"protection_zone_adjacent": any(touches(poly, z) for z in zone_polys)}

    creeks = creek_lines(site.qpaths)
    highway = highway_record(site)

    data = {
        "meta": {"name": SITE_NAME, "area_m2": SITE_AREA_M2, "north_deg": 0, "lat": LAT,
                 "bbox": [min(p[0] for p in site.per), min(p[1] for p in site.per),
                          max(p[0] for p in site.per), max(p[1] for p in site.per)]},
        "perimeter": site.per,
        "lots": lots,
        "streets": site.street_records(),
        "green": green,
        "social": social,
        "zones": zones,
        "creeks": creeks,
        "highway": highway,
        "labels": labels_out,
    }
    apply_overrides(data, overrides, report)
    return finalize(data), report, site


def _id_key(lid):
    pre, num = lid.rsplit("-", 1)
    return (pre, int(num))


def touches(poly, zone, tol=0.25):
    """True if the two polygons share boundary (within tol) or overlap."""
    zx0 = min(p[0] for p in zone) - tol
    zx1 = max(p[0] for p in zone) + tol
    zy0 = min(p[1] for p in zone) - tol
    zy1 = max(p[1] for p in zone) + tol
    if not any(zx0 <= p[0] <= zx1 and zy0 <= p[1] <= zy1 for p in poly):
        return False
    for p in poly:
        if zx0 <= p[0] <= zx1 and zy0 <= p[1] <= zy1:
            for i in range(len(zone)):
                if seg_point_dist(p, zone[i], zone[(i + 1) % len(zone)])[0] <= tol:
                    return True
    for p in zone:
        for i in range(len(poly)):
            if seg_point_dist(p, poly[i], poly[(i + 1) % len(poly)])[0] <= tol:
                return True
    return False


def creek_lines(qpaths, pair_dist=1.5):
    """Creek = QUEBRADA polylines that run alongside a partner line (the
    creek is drawn as a narrow double line); strip edges have no partner."""
    out = []
    for i, q in enumerate(qpaths):
        L = sum(math.dist(a, b) for a, b in zip(q, q[1:]))
        if L < 5:
            continue
        mids = [((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) for a, b in zip(q, q[1:])]
        ok = 0
        for mp in mids:
            for j, r in enumerate(qpaths):
                if j == i:
                    continue
                if any(seg_point_dist(mp, a, b)[0] < pair_dist for a, b in zip(r, r[1:])):
                    ok += 1
                    break
        if ok >= len(mids) / 2:
            out.append(q)
    return out


def highway_record(site):
    paths = []
    for path in site.page.layers["0"].paths:
        pts = [site.m(p) for p in path]
        L = sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))
        if (L > 500 and sum(point_in_poly(p, site.per) for p in pts) < 0.2 * len(pts)
                and all(min(seg_point_dist(p, a, b)[0] for a, b in site.per_edges) < 150
                        for p in pts)):
            paths.append(pts)
    poly = []
    if len(paths) == 2:
        a, b = paths
        if math.dist(a[-1], b[0]) > math.dist(a[-1], b[-1]):
            b = b[::-1]
        poly = a + b
        if faces.signed_area(poly) < 0:
            poly.reverse()
    else:
        site.warnings.append("highway edges: found %d long paths" % len(paths))
    labels = []
    for s, p, t in site.texts():
        if s == "HACIA LA UNION":
            labels.append({"text": "Hacia La Unión", "at": p})
        elif s == "HACIA SAN MIGUEL":
            labels.append({"text": "Hacia San Miguel", "at": p})
    return {"name": "Carretera Litoral CA-2E", "polygon": poly, "labels": labels}


# ------------------------------------------------------------------ output

def load_overrides(path=OVERRIDES):
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def apply_overrides(data, ov, report):
    """overrides.json:
      "street_labels": [{"name", "at": [x, y]}]   used while naming streets
      "lots": {"<id>": {field: value, ...}}        patched onto lot records;
               a "polygon" here replaces the traced one (area/centroid redone)
      "add_lots": [lot record]                     lots that could not be traced
    """
    by_id = {l["id"]: l for l in data["lots"]}
    for lid, patch in ov.get("lots", {}).items():
        lot = by_id.get(lid)
        if lot is None:
            report["warnings"].append("override for unknown lot %s" % lid)
            continue
        for k, v in patch.items():
            if k == "note":
                continue
            if k == "polygon":
                poly = [tuple(p) for p in v]
                lot["polygon"] = poly
                lot["area_m2"] = area(poly)
                lot["centroid"] = centroid(poly)
            else:
                lot[k] = v
        report.setdefault("overridden", []).append(lid)
    for rec in ov.get("add_lots", []):
        poly = [tuple(p) for p in rec["polygon"]]
        rec = dict(rec, polygon=poly, area_m2=area(poly), centroid=centroid(poly))
        data["lots"].append(rec)
        report.setdefault("overridden", []).append(rec["id"])


def finalize(data):
    lots = []
    for l in sorted(data["lots"], key=lambda l: (l["kind"] != "residential", l["block"], int(l["number"]))):
        fr = l["frontage"]
        poly = rpoly(l["polygon"])
        lots.append({
            "id": l["id"], "block": l["block"], "number": l["number"], "kind": l["kind"],
            "status": l.get("status", "available"),
            "area_m2": r2(area(poly)),      # of the published (cm) polygon
            "polygon": poly,
            "centroid": rpt(l["centroid"]),
            "frontage": {"street": fr["street"],
                         "a": rpt(fr["a"]) if fr["a"] else None,
                         "b": rpt(fr["b"]) if fr["b"] else None},
            "neighbours": l["neighbours"],
            "flags": l["flags"],
        })
    out = dict(data)
    out["meta"] = dict(data["meta"], bbox=[r2(v) for v in data["meta"]["bbox"]])
    out["perimeter"] = rpoly(data["perimeter"])
    out["lots"] = lots
    out["streets"] = []
    for s in data["streets"]:
        st = {"name": s["name"], "polygon": rpoly(s["polygon"]),
              "centerline": [rpt(p) for p in s["centerline"]], "width": s["width"]}
        if s.get("culdesacs"):
            st["culdesacs"] = [{"center": rpt(c["center"]), "r": c["r"],
                                "polygon": rpoly(c["polygon"])} for c in s["culdesacs"]]
        out["streets"].append(st)
    out["green"] = [{"name": g["name"], "kind": g["kind"], "area_m2": g["area_m2"],
                     "polygon": rpoly(g["polygon"])} for g in data["green"]]
    out["social"] = [{"name": s["name"], "area_m2": s["area_m2"],
                      "polygon": rpoly(s["polygon"])} for s in data["social"]]
    out["zones"] = [{"kind": z["kind"], "polygon": rpoly(z["polygon"])} for z in data["zones"]]
    out["creeks"] = [[rpt(p) for p in c] for c in data["creeks"]]
    hw = data["highway"]
    out["highway"] = {"name": hw["name"], "polygon": rpoly(hw["polygon"]),
                      "labels": [{"text": l["text"], "at": rpt(l["at"])} for l in hw["labels"]]}
    out["labels"] = data["labels"]
    return out


def summary(data, report, site=None):
    lines = []
    lots = data["lots"]
    res = [l for l in lots if l["kind"] == "residential"]
    com = [l for l in lots if l["kind"] == "commercial"]
    lines.append("lots: %d (residential %d, commercial %d)" % (len(lots), len(res), len(com)))
    per_block = defaultdict(list)
    for l in res:
        per_block[l["block"]].append(int(l["number"]))
    for b in sorted(per_block):
        nums = sorted(per_block[b])
        gaps = sorted(set(range(1, max(nums) + 1)) - set(nums))
        dup = sorted({x for x in nums if nums.count(x) > 1})
        lines.append("  block %s: %d lots (1..%d)%s%s" % (
            b, len(nums), max(nums), " missing %s" % gaps if gaps else "",
            " duplicate %s" % dup if dup else ""))
    areas = sorted(l["area_m2"] for l in res)
    if areas:
        med = areas[len(areas) // 2]
        std = sum(1 for a in areas if abs(a - 600) <= 6)
        lines.append("residential area: median %.2f, min %.2f, max %.2f, %d within 1%% of 600"
                     % (med, areas[0], areas[-1], std))
    fr = sum(1 for l in res if l["frontage"]["street"])
    lines.append("residential with frontage: %d / %d" % (fr, len(res)))
    lines.append("protection-adjacent lots: %d; zones: %d"
                 % (sum(1 for l in lots if l["flags"]["protection_zone_adjacent"]), len(data["zones"])))
    if site is not None:
        for g in site_green_info(site, data):
            lines.append(g)
    lines.append("streets: %s" % ", ".join(
        s["name"] + (" (%d cul-de-sac)" % len(s["culdesacs"]) if s.get("culdesacs") else "")
        for s in data["streets"]))
    for msg in report["unresolved"]:
        lines.append("UNRESOLVED " + msg)
    for msg in report["warnings"]:
        lines.append("WARNING " + msg)
    for lid in report.get("overridden", []):
        lines.append("override applied: " + lid)
    return "\n".join(lines)


def site_green_info(site, data):
    out = []
    for g in data["green"] + data["social"]:
        traced = area([tuple(p) for p in g["polygon"]])
        out.append("  %-26s traced %10.2f  official %10.2f  (%+.2f%%)"
                   % (g["name"], traced, g["area_m2"], (traced / g["area_m2"] - 1) * 100))
    return out


def debug_svg(data, path, scale=2.0):
    """Write an SVG of the extracted lots (with ids and areas), streets,
    green areas and protection zones, for visual comparison with the plan."""
    x0, y0, x1, y1 = data["meta"]["bbox"]
    pad = 20
    W, H = (x1 - x0 + 2 * pad) * scale, (y1 - y0 + 2 * pad) * scale

    def pts(poly):
        return " ".join("%.1f,%.1f" % ((x - x0 + pad) * scale, (y1 - y + pad) * scale)
                        for x, y in poly)

    def xy(p):
        return (p[0] - x0 + pad) * scale, (y1 - p[1] + pad) * scale

    out = ['<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" '
           'font-family="Arial" text-anchor="middle">' % (W, H),
           '<rect width="100%" height="100%" fill="white"/>']
    if data["highway"]["polygon"]:
        out.append('<polygon points="%s" fill="#ddd"/>' % pts(data["highway"]["polygon"]))
    for st in data["streets"]:
        out.append('<polygon points="%s" fill="#eee" stroke="#ccc"/>' % pts(st["polygon"]))
        for c in st.get("culdesacs", []):
            out.append('<polygon points="%s" fill="#eee" stroke="#ccc"/>' % pts(c["polygon"]))
    for g in data["green"]:
        out.append('<polygon points="%s" fill="#c8f0c8" stroke="#6a6"/>' % pts(g["polygon"]))
    for g in data["social"]:
        out.append('<polygon points="%s" fill="#c8d8f8" stroke="#66a"/>' % pts(g["polygon"]))
    for z in data["zones"]:
        out.append('<polygon points="%s" fill="#f8c0d0" stroke="#d04070" stroke-width="0.5"/>'
                   % pts(z["polygon"]))
    for c in data["creeks"]:
        out.append('<polyline points="%s" fill="none" stroke="#3060ff" stroke-width="0.7"/>' % pts(c))
    for l in data["lots"]:
        fill = ("#fff3d6" if l["kind"] == "commercial" else
                "#eee4ff" if l["flags"]["protection_zone_adjacent"] else "#fdfdf2")
        out.append('<polygon points="%s" fill="%s" stroke="#333" stroke-width="0.6"/>'
                   % (pts(l["polygon"]), fill))
        fr = l["frontage"]
        if fr["a"]:
            out.append('<polyline points="%s" stroke="#f80" stroke-width="1.5" fill="none"/>'
                       % pts([fr["a"], fr["b"]]))
    out.append('<polygon points="%s" fill="none" stroke="#000" stroke-width="1.5"/>'
               % pts(data["perimeter"]))
    for l in data["lots"]:
        x, y = xy(l["centroid"])
        out.append('<text x="%.1f" y="%.1f" font-size="7" fill="#00307a">%s</text>' % (x, y, l["id"]))
        out.append('<text x="%.1f" y="%.1f" font-size="6" fill="#805000">%.0f</text>'
                   % (x, y + 7, l["area_m2"]))
    for lb in data["labels"]:
        x, y = xy(lb["at"])
        out.append('<text x="%.1f" y="%.1f" font-size="9" fill="#a00">%s</text>' % (x, y, lb["text"]))
    out.append("</svg>")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(out))


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except AttributeError:
        pass
    data, report, site = build()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
    print("wrote %s (%d bytes)" % (os.path.relpath(OUT, ROOT), os.path.getsize(OUT)))
    print(summary(data, report, site))
    if "--svg" in argv:
        svg = argv[argv.index("--svg") + 1]
        debug_svg(data, svg)
        print("wrote", svg)
    return 0


if __name__ == "__main__":
    sys.exit(main())
