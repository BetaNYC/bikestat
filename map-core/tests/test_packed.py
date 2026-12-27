"""python3 -m unittest discover -s map-core/tests   (add --write to a direct run to make sample.bin again)"""
import pathlib
import sys
import unittest

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from packed import pack  # noqa: E402


def sample() -> bytes:
    return pack({"year": 2026, "names": ["Jamaica Estates–Holliswood", "Ñ"]}, [
        ("lat5", "i32", [4070000, 4070012, 4069990, -5], "differences"),
        ("small", "u8", [250, 3, 255], "differences"),
        ("month", "u8", [1, 12]),
        ("xy", "f64", [0.5, -73.98765]),
        ("none", "u16", []),
    ])


class Packed(unittest.TestCase):
    def test_same_bytes_as_the_sample_packed_js_reads(self):
        self.assertEqual(sample(), (HERE / "sample.bin").read_bytes())

    def test_a_number_that_does_not_fit_stops_the_build(self):
        for type_, n in (("u8", 256), ("u8", -1), ("u16", 65536), ("i16", 40000), ("u32", 2**32)):
            for how in ((), ("differences",)):
                with self.assertRaises(OverflowError, msg=f"{type_} {n}"):
                    pack({}, [("a", type_, [n], *how)])

    def test_a_number_too_big_for_f32_stops_the_build(self):
        with self.assertRaises(OverflowError):
            pack({}, [("a", "f32", [1.5, 1e40])])
        pack({}, [("a", "f64", [1e40]), ("b", "f32", [3e38])])

    def test_mistakes_are_named(self):
        for columns in ([("a", "f32", [1.0], "differences")], [("a", "u8", [1], "delta")], [("a", "u8", []), ("a", "u8", [])]):
            with self.assertRaises(ValueError):
                pack({}, columns)


if __name__ == "__main__":
    if "--write" in sys.argv:
        (HERE / "sample.bin").write_bytes(sample())
    else:
        unittest.main()
