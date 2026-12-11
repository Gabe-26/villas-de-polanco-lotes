import math
import os
import unittest

from pipeline.georef import Georef, TABLE
from pipeline.pdfgeom import read_page

PDF = os.path.join(os.path.dirname(__file__), "..", "..", "source", "plan.pdf")


def shoelace(pts):
    a = 0.0
    for i, (x1, y1) in enumerate(pts):
        x2, y2 = pts[(i + 1) % len(pts)]
        a += x1 * y2 - x2 * y1
    return abs(a) / 2


class TestGeoref(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.g = Georef.from_page(read_page(PDF))
        cls.v = cls.g.perimeter_m

    def side(self, i):
        a, b = self.v[i - 1], self.v[i % len(self.v)]
        return math.dist(a, b)

    def test_thirty_vertices(self):
        self.assertEqual(len(self.v), 30)

    def test_scale(self):
        self.assertAlmostEqual(self.side(1), 483.22, delta=483.22 * 0.005)

    def test_side_30_1(self):
        self.assertAlmostEqual(self.side(30), 192.77, delta=192.77 * 0.005)

    def test_perimeter_area(self):
        self.assertAlmostEqual(shoelace(self.v), 363438.57, delta=363438.57 * 0.005)

    def test_all_long_sides(self):
        for i, (_, _, _, dist) in enumerate(TABLE, start=1):
            if dist > 20:
                self.assertAlmostEqual(self.side(i), dist, delta=dist * 0.005, msg=i)

    def test_bearing_side_1_2(self):
        (x1, y1), (x2, y2) = self.v[0], self.v[1]
        az = math.degrees(math.atan2(x2 - x1, y2 - y1))
        want = 87 + 52 / 60 + 28 / 3600
        self.assertAlmostEqual(az, want, delta=0.3)

    def test_nominal_scale_1_1650(self):
        self.assertAlmostEqual(self.g.metres_per_unit, 0.5821, delta=0.5821 * 0.02)

    def test_north_roughly_up(self):
        self.assertLess(abs(self.g.north_angle_deg), 2.0)

    def test_origin_is_centroid(self):
        a = cx = cy = 0.0
        for i, (x1, y1) in enumerate(self.v):
            x2, y2 = self.v[(i + 1) % 30]
            c = x1 * y2 - x2 * y1
            a += c
            cx += (x1 + x2) * c
            cy += (y1 + y2) * c
        self.assertLess(math.hypot(cx / (3 * a), cy / (3 * a)), 0.01)

    def test_to_m_matches_perimeter(self):
        # vertex 1 in page units is the first perimeter vertex
        x, y = self.g.page_vertices[0]
        e, n = self.g.to_m(x, y)
        self.assertAlmostEqual(e, self.v[0][0], places=6)
        self.assertAlmostEqual(n, self.v[0][1], places=6)

    def test_survey_cross_check(self):
        # CVL_PERF survey labels vs table geometry (grid ~ true north).
        # Three labels agree with the table; the vertex-1 northing printed on
        # the sheet is ~467 m off from the other three (reported, not used).
        g = self.g
        self.assertEqual(g.survey_points, 3)
        self.assertLess(g.survey_rms_m, 1.0)
        self.assertAlmostEqual(g.survey_scale, 1.0, delta=0.002)
        self.assertLess(abs(g.survey_rotation_deg), 0.5)
        self.assertEqual(g.survey_outlier_vertex, 1)
        self.assertAlmostEqual(g.survey_outlier_m, 467, delta=5)


if __name__ == "__main__":
    unittest.main()
