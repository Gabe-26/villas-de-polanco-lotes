import unittest

from pipeline.faces import (area, build_graph, point_in_poly, split_segments,
                            trace_face)


def _square(x0, y0, s):
    a, b, c, d = (x0, y0), (x0 + s, y0), (x0 + s, y0 + s), (x0, y0 + s)
    return [(a, b), (b, c), (c, d), (d, a)]


class TestFaces(unittest.TestCase):
    def test_square_face(self):
        segs = _square(0, 0, 10)
        # T-junction: a segment that starts in the middle of the right edge
        segs.append(((10, 5), (15, 5)))
        # overshoot: the bottom edge drawn past the corner
        segs[0] = ((0, 0), (12, 0))
        split = split_segments(segs)
        # the right edge is split at the T-junction, the bottom at the corner
        self.assertIn(((10, 0), (10, 5)), [tuple(sorted(s)) for s in split])
        face = trace_face(build_graph(split), (2, 2))
        self.assertIsNotNone(face)
        self.assertAlmostEqual(area(face), 100.0, places=6)
        self.assertTrue(point_in_poly((2, 2), face))

    def test_shared_edge(self):
        segs = _square(0, 0, 10) + _square(10, 0, 10)
        g = build_graph(split_segments(segs))
        left = trace_face(g, (5, 5))
        right = trace_face(g, (15, 5))
        self.assertAlmostEqual(area(left), 100.0, places=6)
        self.assertAlmostEqual(area(right), 100.0, places=6)
        self.assertFalse(point_in_poly((15, 5), left))
        self.assertTrue(point_in_poly((15, 5), right))

    def test_crossing_and_snap(self):
        # a plus sign through a square: four faces of 25; endpoints that miss
        # the corner by less than the tolerance are snapped together
        segs = _square(0, 0, 10)
        segs[1] = ((10.01, 0.02), (10, 10))
        segs += [((-1, 5), (11, 5)), ((5, -1), (5, 11))]
        g = build_graph(split_segments(segs, tol=0.05))
        for p in [(2, 2), (8, 2), (2, 8), (8, 8)]:
            self.assertAlmostEqual(area(trace_face(g, p)), 25.0, delta=0.05)

    def test_island_inside_face_is_skipped(self):
        # a small closed loop inside the square must not be returned for a
        # point outside the loop: the ray passes it and finds the square
        segs = _square(0, 0, 10) + _square(4, 1, 2)
        g = build_graph(split_segments(segs))
        face = trace_face(g, (2, 2))
        self.assertAlmostEqual(area(face), 100.0, places=6)
        self.assertAlmostEqual(area(trace_face(g, (5, 2))), 4.0, places=6)

    def test_outside_returns_none(self):
        g = build_graph(split_segments(_square(0, 0, 10)))
        self.assertIsNone(trace_face(g, (20, 5)))
        self.assertIsNone(trace_face(g, (-5, 5)))


if __name__ == "__main__":
    unittest.main()
