import os
import unittest

from pipeline.pdfgeom import decode_hex, read_page

PDF = os.path.join(os.path.dirname(__file__), "..", "..", "source", "plan.pdf")


class TestPdfGeom(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.page = read_page(PDF)

    def test_layers_present(self):
        for name in ("0", "NUM LOTES 3", "PERIMETRO GENERAL",
                     "QUEBRADA_APROXIMADA", "COTAS LOTES"):
            self.assertIn(name, self.page.layers)

    def test_lot_labels(self):
        texts = [t.str for t in self.page.layers["NUM LOTES 3"].texts]
        self.assertEqual(len(texts), 423)
        self.assertIn("1", texts)
        self.assertIn("21", texts)

    def test_decode(self):
        self.assertEqual(decode_hex("0014"), "1")
        self.assertEqual(decode_hex("0024"), "A")

    def test_points_on_page(self):
        w, h = self.page.size
        for layer in self.page.layers.values():
            for path in layer.paths:
                for x, y in path:
                    self.assertTrue(-1 <= x <= w + 1 and -1 <= y <= h + 1, (x, y))


if __name__ == "__main__":
    unittest.main()
