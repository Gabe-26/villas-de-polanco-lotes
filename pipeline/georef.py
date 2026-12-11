"""Georeference the plan: PDF page units -> local metres, +y = true north.

Primary source is the "PERIMETRO DEL PROYECTO" table printed on the sheet
(30 sides, bearing + distance). The 30 perimeter vertices are located on the
page, then scale and rotation are fitted against the table. The four survey
coordinate labels (layer CVL_PERF) are only a cross-check and a seed.

Stdlib only.
"""
import itertools
import math
import re
from dataclasses import dataclass

NOMINAL_M_PER_PT = 0.5821  # 1 pt at 1:1650
TABLE_AREA_M2 = 363438.57

# (from, to, azimuth_deg clockwise from north, distance_m); side 30 closes to 1.
_RAW = """1-2 N87 52 28 E 483.22; 2-3 S72 01 05 E 289.74; 3-4 S72 01 05 E 2.35;
4-5 S31 54 38 W 10.97; 5-6 S41 31 53 W 7.07; 6-7 S46 04 45 W 29.66;
7-8 S37 01 34 W 6.38; 8-9 S43 53 35 W 28.62; 9-10 S44 04 54 W 31.15;
10-11 S43 11 29 W 23.10; 11-12 S43 08 01 W 33.11; 12-13 S43 35 12 W 31.05;
13-14 S43 42 03 W 27.82; 14-15 S44 22 41 E 14.20; 15-16 S45 44 49 E 34.77;
16-17 S49 52 04 E 26.94; 17-18 S40 40 27 E 63.56; 18-19 S32 40 35 E 257.09;
19-20 N79 57 58 W 312.45; 20-21 S80 02 14 W 133.08; 21-22 S68 42 57 W 116.71;
22-23 S50 12 44 W 148.88; 23-24 S49 08 50 W 44.40; 24-25 N13 05 01 W 56.40;
25-26 N11 17 45 W 184.31; 26-27 N11 54 17 W 66.32; 27-28 N12 51 41 W 69.88;
28-29 N10 49 32 W 85.40; 29-30 N12 15 45 W 50.74; 30-1 N11 52 46 W 192.77"""


def _parse_table():
    rows = []
    for m in re.finditer(r"(\d+)-(\d+) ([NS])(\d+) (\d+) (\d+) ([EW]) ([\d.]+)", _RAW):
        a, b, ns, d, mi, s, ew, dist = m.groups()
        ang = int(d) + int(mi) / 60 + int(s) / 3600
        az = {("N", "E"): ang, ("S", "E"): 180 - ang,
              ("S", "W"): 180 + ang, ("N", "W"): 360 - ang}[(ns, ew)]
        rows.append((int(a), int(b), az, float(dist)))
    assert len(rows) == 30
    return rows


TABLE = _parse_table()

# Survey labels (layer CVL_PERF) in sheet order, with the perimeter vertex each
# leader points at. Two Y values are printed with a dropped digit on the sheet.
SURVEY_VERTICES = (1, 4, 19, 24)


def _walk():
    """Table polygon as local (E, N) walk coordinates, vertex 1 at origin."""
    pts = [(0.0, 0.0)]
    for _, _, az, dist in TABLE[:-1]:
        r = math.radians(az)
        pts.append((pts[-1][0] + dist * math.sin(r), pts[-1][1] + dist * math.cos(r)))
    return pts


def _similarity(src, dst):
    """Least-squares similarity src->dst; returns (scale, theta, tx, ty) with
    dst = s*R(theta)*src + t (theta counter-clockwise)."""
    n = len(src)
    sx = sum(p[0] for p in src) / n
    sy = sum(p[1] for p in src) / n
    dx = sum(p[0] for p in dst) / n
    dy = sum(p[1] for p in dst) / n
    a = b = d = 0.0
    for (x, y), (u, v) in zip(src, dst):
        x -= sx; y -= sy; u -= dx; v -= dy
        a += x * u + y * v
        b += x * v - y * u
        d += x * x + y * y
    theta = math.atan2(b, a)
    s = math.hypot(a, b) / d
    c, si = math.cos(theta), math.sin(theta)
    tx = dx - s * (c * sx - si * sy)
    ty = dy - s * (si * sx + c * sy)
    return s, theta, tx, ty


def _apply(t, p):
    s, th, tx, ty = t
    c, si = math.cos(th), math.sin(th)
    return (s * (c * p[0] - si * p[1]) + tx, s * (si * p[0] + c * p[1]) + ty)


def _invert(t):
    s, th, tx, ty = t
    c, si = math.cos(-th), math.sin(-th)
    ix, iy = -tx / s, -ty / s
    return (1 / s, -th, c * ix - si * iy, si * ix + c * iy)


def _survey_labels(page):
    """-> list of ((E, N), (tip_x, tip_y)) for the four CVL_PERF labels."""
    layer = page.layers["CVL_PERF"]
    arrows = [p for p in layer.paths if len(p) == 5]  # arrowhead triangles
    leaders = []  # (apex, elbow, text end): apex = arrowhead point farthest out
    for p in layer.paths:
        if len(p) != 3 or not arrows:
            continue
        ar = min(arrows, key=lambda a: math.dist(a[0], p[0]))
        if math.dist(ar[0], p[0]) > 30:
            continue
        leaders.append([max(ar, key=lambda q: math.dist(q, p[0])), p[1], p[2]])
    xs = [t for t in layer.texts if t.str.strip().startswith("X=")]
    ys = [t for t in layer.texts if t.str.strip().startswith("Y=")]
    if len(leaders) < 4 or len(xs) != 4 or len(ys) != 4:
        raise ValueError("expected 4 survey labels in CVL_PERF")
    out = []
    used = set()
    for xt in xs:
        yt = min(ys, key=lambda t: abs(t.y - (xt.y - 33)) + abs(t.x - xt.x))
        width = len(xt.str.strip()) * xt.size * 0.55
        best = None
        for i, ld in enumerate(leaders):
            if i in used:
                continue
            ex, ey = ld[-1]
            gap = max(xt.x - ex, ex - (xt.x + width), 0.0)
            score = gap + abs(ey - xt.y - 9)
            if best is None or score < best[0]:
                best = (score, i)
        used.add(best[1])
        e = float(xt.str.strip()[2:])
        n_txt = yt.str.strip()[2:]
        out.append((e, n_txt, leaders[best[1]][0]))
    # Order left-to-right/top-down is not needed; caller matches by vertex.
    return out


def _northing_candidates(n_txt, ref, span=3000.0):
    """A well-formed northing -> [value]. One printed with a dropped digit ->
    every single-digit insertion that gives 7 digits within span of ref."""
    if len(n_txt.split(".")[0]) >= 7:
        return [float(n_txt)]
    out = set()
    for pos in range(len(n_txt) + 1):
        for dgt in "0123456789":
            c = n_txt[:pos] + dgt + n_txt[pos:]
            if len(c.split(".")[0]) == 7 and abs(float(c) - ref) <= span:
                out.add(float(c))
    return sorted(out)


@dataclass
class Georef:
    north_angle_deg: float      # clockwise rotation applied to page space
    metres_per_unit: float
    origin_page: tuple          # page point mapped to (0, 0)
    page_vertices: list         # perimeter vertices 1..30, page units
    perimeter_m: list           # same, local metres
    survey_points: int = 0
    survey_scale: float = float("nan")
    survey_rotation_deg: float = float("nan")
    survey_rms_m: float = float("nan")
    side_error_max_pct: float = float("nan")
    side_error_mean_pct: float = float("nan")
    survey_northings: tuple = ()
    survey_outlier_vertex: int = 0
    survey_outlier_m: float = float("nan")

    def to_m(self, x, y):
        """Page units -> (E, N) local metres, +y = true north."""
        th = math.radians(self.north_angle_deg)
        dx = x - self.origin_page[0]
        dy = y - self.origin_page[1]
        s = self.metres_per_unit
        return (s * (dx * math.cos(th) + dy * math.sin(th)),
                s * (-dx * math.sin(th) + dy * math.cos(th)))

    @classmethod
    def from_page(cls, page):
        walk = _walk()

        # 1. seed: arrowhead apexes of the four survey leaders (page space)
        #    <-> table walk at the labelled vertices. No survey numbers used.
        labels = _survey_labels(page)
        tips = [t for _, _, t in labels]
        seed_pairs = _match_tips(tips, walk)
        seed = _similarity([walk[v - 1] for v, _ in seed_pairs],
                           [t for _, t in seed_pairs])  # walk -> page
        pred = [_apply(seed, w) for w in walk]

        # 2. snap the predicted vertices to real page vertices
        cand = [q for lay in ("linder", "PERIMETRO GENERAL", "0")
                if lay in page.layers
                for path in page.layers[lay].paths for q in path]
        pv = []
        for i, p in enumerate(pred, start=1):
            d, q = min((math.dist(c, p), c) for c in cand)
            if d > 2.0:
                raise ValueError("perimeter vertex %d not found on page" % i)
            pv.append(q)

        # 3. fit rotation + scale to the table using the page sides
        sc = ss = 0.0
        tot_t = tot_p = 0.0
        for i, (_, _, az, dist) in enumerate(TABLE):
            (x1, y1), (x2, y2) = pv[i], pv[(i + 1) % 30]
            lp = math.hypot(x2 - x1, y2 - y1)
            ap = math.atan2(x2 - x1, y2 - y1)
            delta = math.radians(az) - ap
            sc += lp * math.cos(delta)
            ss += lp * math.sin(delta)
            tot_t += dist
            tot_p += lp
        delta = math.atan2(ss, sc)
        scale = tot_t / tot_p

        # 4. origin = area centroid of the perimeter
        g = cls(math.degrees(delta), scale, (0.0, 0.0), pv, [])
        raw = [g.to_m(x, y) for x, y in pv]
        cx, cy = _centroid(raw)
        th = math.radians(g.north_angle_deg)
        px = (cx * math.cos(th) - cy * math.sin(th)) / scale
        py = (cx * math.sin(th) + cy * math.cos(th)) / scale
        g.origin_page = (px, py)
        g.perimeter_m = [g.to_m(x, y) for x, y in pv]

        # 5. diagnostics
        errs = []
        for i, (_, _, _, dist) in enumerate(TABLE):
            a, b = g.perimeter_m[i], g.perimeter_m[(i + 1) % 30]
            if dist > 20:
                errs.append(abs(math.dist(a, b) - dist) / dist * 100)
        g.side_error_max_pct = max(errs)
        g.side_error_mean_pct = sum(errs) / len(errs)
        g._survey_check(labels, seed_pairs, walk)
        return g

    def _survey_check(self, labels, seed_pairs, walk):
        """Cross-check against the survey labels: compare survey (E, N) with
        the table walk at the labelled vertices (grid vs true north: expect
        scale ~1, rotation < 1 deg). Fits every 3-of-4 subset and keeps the
        best one; the excluded label is reported as the outlier."""
        n_ok = [float(n) for _, n, _ in labels if len(n.split(".")[0]) >= 7]
        ref = sum(n_ok) / len(n_ok)
        es, ns_c, wk, vs = [], [], [], []
        for v, tip in seed_pairs:
            for e0, n0, t in labels:
                if tuple(t) == tuple(tip):
                    es.append(e0)
                    ns_c.append(_northing_candidates(n0, ref))
                    wk.append(walk[v - 1])
                    vs.append(v)
        # Dropped digits are restored jointly: the insertion combination (and
        # the one label left out) that agrees best with the table geometry.
        best = None
        for combo in itertools.product(*ns_c):
            sv = list(zip(es, combo))
            for drop in range(len(sv)):
                idx = [i for i in range(len(sv)) if i != drop]
                t = _similarity([wk[i] for i in idx], [sv[i] for i in idx])
                res = [math.dist(_apply(t, wk[i]), sv[i]) for i in idx]
                rms = math.sqrt(sum(r * r for r in res) / len(res))
                if best is None or rms < best[0]:
                    best = (rms, drop, t, sv)
        rms, drop, t, sv = best
        self.survey_points = len(sv) - 1
        self.survey_northings = [n for _, n in sv]
        self.survey_scale = t[0]
        self.survey_rotation_deg = math.degrees(t[1])
        self.survey_rms_m = rms
        self.survey_outlier_vertex = vs[drop]
        self.survey_outlier_m = math.dist(_apply(t, wk[drop]), sv[drop])


def _match_tips(tips, walk):
    """Assign each leader tip to one of SURVEY_VERTICES: the assignment whose
    pairwise chord lengths best agree (up to the nominal scale) with the
    table polygon."""
    best = None
    for perm in itertools.permutations(SURVEY_VERTICES):
        err = 0.0
        for i in range(4):
            for j in range(i + 1, 4):
                pg = math.dist(tips[i], tips[j]) * NOMINAL_M_PER_PT
                tb = math.dist(walk[perm[i] - 1], walk[perm[j] - 1])
                err += abs(pg - tb)
        if best is None or err < best[0]:
            best = (err, perm)
    return [(v, tips[i]) for i, v in enumerate(best[1])]


def _centroid(pts):
    a = cx = cy = 0.0
    for i, (x1, y1) in enumerate(pts):
        x2, y2 = pts[(i + 1) % len(pts)]
        c = x1 * y2 - x2 * y1
        a += c
        cx += (x1 + x2) * c
        cy += (y1 + y2) * c
    return cx / (3 * a), cy / (3 * a)
