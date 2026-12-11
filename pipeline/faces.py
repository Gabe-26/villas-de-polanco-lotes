"""Planar face reconstruction from a soup of line segments. Stdlib only.

split_segments() nodes the segments (splits at crossings and T-junctions,
snaps endpoints that are within `tol` of each other), build_graph() turns them
into a planar graph, and trace_face() returns the boundary of the face that
contains a given point (ray cast to the right, then walk the face boundary
keeping it on the left).
"""
import math


# ------------------------------------------------------------ polygons

def signed_area(poly):
    s = 0.0
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        s += x1 * y2 - x2 * y1
    return s / 2.0


def area(poly):
    return abs(signed_area(poly))


def centroid(poly):
    a = cx = cy = 0.0
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        c = x1 * y2 - x2 * y1
        a += c
        cx += (x1 + x2) * c
        cy += (y1 + y2) * c
    if abs(a) < 1e-12:
        return (sum(p[0] for p in poly) / n, sum(p[1] for p in poly) / n)
    return (cx / (3 * a), cy / (3 * a))


def point_in_poly(pt, poly):
    x, y = pt
    inside = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        if (y1 > y) != (y2 > y):
            xi = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
            if xi > x:
                inside = not inside
    return inside


def seg_point_dist(p, a, b):
    """-> (distance, t) of point p to segment a-b; t = projection parameter."""
    ax, ay = a
    dx, dy = b[0] - ax, b[1] - ay
    L2 = dx * dx + dy * dy
    if L2 == 0:
        return math.dist(p, a), 0.0
    t = ((p[0] - ax) * dx + (p[1] - ay) * dy) / L2
    tc = min(1.0, max(0.0, t))
    return math.hypot(p[0] - (ax + tc * dx), p[1] - (ay + tc * dy)), t


def clean(poly, tol=1e-6, collinear_tol=0.01):
    """Remove repeated points, spikes (A, B, A) left by dangling edges, and
    vertices that deviate less than `collinear_tol` from the line through
    their neighbours."""
    pts = list(poly)
    changed = True
    while changed and len(pts) >= 3:
        changed = False
        out = []
        for p in pts:
            if out and math.dist(out[-1], p) <= tol:
                changed = True
                continue
            out.append(p)
        while len(out) > 1 and math.dist(out[0], out[-1]) <= tol:
            out.pop()
            changed = True
        n = len(out)
        if n < 3:
            return out
        keep = []
        for i in range(n):
            a, b, c = out[i - 1], out[i], out[(i + 1) % n]
            if math.dist(a, c) <= tol:          # spike tip
                changed = True
                continue
            d, t = seg_point_dist(b, a, c)
            if d <= collinear_tol and 0.0 < t < 1.0:
                changed = True
                continue
            keep.append(b)
        # repeat until stable: removing a spike tip exposes its base (A, A)
        pts = keep
    return pts


# ------------------------------------------------------------ noding

class _Grid:
    def __init__(self, cell):
        self.cell = cell
        self.cells = {}

    def key(self, x, y):
        return (math.floor(x / self.cell), math.floor(y / self.cell))

    def add_seg(self, i, a, b, pad):
        c = self.cell
        x0, x1 = min(a[0], b[0]) - pad, max(a[0], b[0]) + pad
        y0, y1 = min(a[1], b[1]) - pad, max(a[1], b[1]) + pad
        kx0, ky0 = math.floor(x0 / c), math.floor(y0 / c)
        kx1, ky1 = math.floor(x1 / c), math.floor(y1 / c)
        if (kx1 - kx0 + 1) * (ky1 - ky0 + 1) <= 16:
            keys = {(i_, j_) for i_ in range(kx0, kx1 + 1) for j_ in range(ky0, ky1 + 1)}
        else:
            # walk along the segment, taking the 3x3 neighbourhood of each step
            L = math.dist(a, b)
            n = max(1, int(L / (c / 2)) + 1)
            keys = set()
            for s in range(n + 1):
                t = s / n
                kx, ky = self.key(a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))
                for di in (-1, 0, 1):
                    for dj in (-1, 0, 1):
                        keys.add((kx + di, ky + dj))
        for k in keys:
            self.cells.setdefault(k, []).append(i)


def _snap_points(points, tol):
    """Cluster points closer than tol; -> dict point -> representative."""
    cell = max(tol, 1e-9)
    grid = {}
    parent = list(range(len(points)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i, (x, y) in enumerate(points):
        kx, ky = math.floor(x / cell), math.floor(y / cell)
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for j in grid.get((kx + di, ky + dj), ()):
                    if math.dist(points[i], points[j]) <= tol:
                        ri, rj = find(i), find(j)
                        if ri != rj:
                            parent[max(ri, rj)] = min(ri, rj)
        grid.setdefault((kx, ky), []).append(i)
    groups = {}
    for i in range(len(points)):
        groups.setdefault(find(i), []).append(i)
    rep = {}
    for members in groups.values():
        if len(members) == 1:
            p = points[members[0]]
            rep[p] = p
            continue
        mx = sum(points[m][0] for m in members) / len(members)
        my = sum(points[m][1] for m in members) / len(members)
        for m in members:
            rep[points[m]] = (mx, my)
    return rep


def split_segments(segs, tol=0.05, cell=None):
    """Node a list of segments: split every segment where another one crosses
    it or ends on it (within tol), snap endpoints within tol together and drop
    zero-length and duplicate pieces."""
    segs = [(tuple(map(float, a)), tuple(map(float, b))) for a, b in segs
            if math.dist(a, b) > 0]
    if not segs:
        return []
    if cell is None:
        lens = sorted(math.dist(a, b) for a, b in segs)
        cell = max(lens[len(lens) // 2] * 2, tol * 4)
    grid = _Grid(cell)
    for i, (a, b) in enumerate(segs):
        grid.add_seg(i, a, b, tol)

    cuts = [[] for _ in segs]   # (t, point)
    seen = set()
    for members in grid.cells.values():
        m = len(members)
        for ii in range(m):
            i = members[ii]
            a, b = segs[i]
            for jj in range(ii + 1, m):
                j = members[jj]
                key = (i, j) if i < j else (j, i)
                if key in seen:
                    continue
                seen.add(key)
                c, d = segs[j]
                if (max(a[0], b[0]) + tol < min(c[0], d[0]) or
                        max(c[0], d[0]) + tol < min(a[0], b[0]) or
                        max(a[1], b[1]) + tol < min(c[1], d[1]) or
                        max(c[1], d[1]) + tol < min(a[1], b[1])):
                    continue
                _intersect(i, a, b, j, c, d, tol, cuts)

    pieces = []
    points = []
    for i, (a, b) in enumerate(segs):
        ts = sorted(cuts[i])
        chain = [a] + [p for t, p in ts if 0.0 < t < 1.0] + [b]
        for p, q in zip(chain, chain[1:]):
            pieces.append((p, q))
        points.extend(chain)
    rep = _snap_points(list(dict.fromkeys(points)), tol)
    out = {}
    for p, q in pieces:
        p, q = rep[p], rep[q]
        if p == q:
            continue
        k = (p, q) if p < q else (q, p)
        out[k] = k
    return list(out.values())


def _intersect(i, a, b, j, c, d, tol, cuts):
    # endpoints lying on the other segment (T-junctions, overlaps)
    for p in (c, d):
        dist, t = seg_point_dist(p, a, b)
        if dist <= tol and 0.0 < t < 1.0:
            cuts[i].append((t, p))
    for p in (a, b):
        dist, t = seg_point_dist(p, c, d)
        if dist <= tol and 0.0 < t < 1.0:
            cuts[j].append((t, p))
    # proper crossing
    rx, ry = b[0] - a[0], b[1] - a[1]
    sx, sy = d[0] - c[0], d[1] - c[1]
    den = rx * sy - ry * sx
    if den == 0:
        return
    qx, qy = c[0] - a[0], c[1] - a[1]
    t = (qx * sy - qy * sx) / den
    u = (qx * ry - qy * rx) / den
    if 0.0 < t < 1.0 and 0.0 < u < 1.0:
        p = (a[0] + t * rx, a[1] + t * ry)
        cuts[i].append((t, p))
        cuts[j].append((u, p))


# ------------------------------------------------------------ graph / faces

class Graph:
    def __init__(self, segs, band=2.0):
        self.adj = {}
        for p, q in segs:
            self.adj.setdefault(p, []).append(q)
            self.adj.setdefault(q, []).append(p)
        for p, nb in self.adj.items():
            nb.sort(key=lambda q: math.atan2(q[1] - p[1], q[0] - p[0]))
        self.index = {}   # neighbour -> position, per node
        for p, nb in self.adj.items():
            self.index[p] = {q: k for k, q in enumerate(nb)}
        self.segs = segs
        self.band = band
        self.bands = {}
        for k, (p, q) in enumerate(segs):
            if p[1] == q[1]:
                continue
            b0 = math.floor(min(p[1], q[1]) / band)
            b1 = math.floor(max(p[1], q[1]) / band)
            for b in range(b0, b1 + 1):
                self.bands.setdefault(b, []).append(k)

    def next_edge(self, u, v):
        """Half-edge following u->v with the face on the left: the first
        neighbour of v clockwise from u."""
        k = self.index[v][u]
        return self.adj[v][k - 1]

    def walk(self, u, v, limit=200000):
        start = (u, v)
        poly = [u]
        for _ in range(limit):
            w = self.next_edge(u, v)
            u, v = v, w
            if (u, v) == start:
                return poly
            poly.append(u)
        return None

    def ray_hits(self, pt):
        """Edges crossed by the ray from pt towards +x, nearest first, each
        oriented upwards (so pt lies on the left of the half-edge)."""
        x, y = pt
        hits = []
        for k in self.bands.get(math.floor(y / self.band), ()):
            p, q = self.segs[k]
            if p[1] > q[1]:
                p, q = q, p
            if not (p[1] <= y < q[1]):
                continue
            xi = p[0] + (y - p[1]) * (q[0] - p[0]) / (q[1] - p[1])
            if xi > x:
                hits.append((xi, p, q))
        hits.sort()
        return hits


def build_graph(segs, band=2.0):
    return Graph(segs, band)


def trace_face(graph, point, max_hits=50):
    """Boundary (counter-clockwise, outer ring only) of the bounded face that
    contains `point`, or None if the point is in the unbounded face."""
    tried = set()
    for _, p, q in graph.ray_hits(point)[:max_hits]:
        if (p, q) in tried:
            continue
        poly = graph.walk(p, q)
        if poly is None:
            continue
        tried.update(zip(poly, poly[1:] + poly[:1]))
        if signed_area(poly) > 0 and point_in_poly(point, poly):
            return poly
    return None
