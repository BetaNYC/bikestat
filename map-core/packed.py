"""Writes the small packed data files that packed.js reads (the layout is described there). Standard library only.

    from packed import pack
    open("2026.bin", "wb").write(pack({"year": 2026, "codes": codes}, [
        ("lat5", "i32", lats, "differences"),   # sorted or slowly changing whole numbers: smaller after gzip
        ("month", "u8", months),
    ]))

A number that does not fit its type stops the build. The same input always gives the same bytes.
The file is not gzipped: the web host does that (check that yours does, for .bin files).
"""
import json
import math
import sys
from array import array

TYPES = {"u8": "B", "i8": "b", "u16": "H", "i16": "h", "u32": "I", "i32": "i", "f32": "f", "f64": "d"}


def _pad(b: bytes) -> bytes:
    return b + b"\0" * (-len(b) % 8)


def pack(meta: dict, columns: list[tuple]) -> bytes:
    """columns: (name, type, numbers) or (name, type, numbers, "differences")."""
    notes, body = [], []
    for name, type_, numbers, *how in columns:
        if how not in ([], ["differences"]):
            raise ValueError(f"{name}: how to save it is 'differences' or nothing, not {how}")
        if name in [c[0] for c in notes]:
            raise ValueError(f"two columns are named {name}")
        numbers = list(numbers)
        a = array(TYPES[type_], numbers)  # OverflowError when a whole number does not fit
        if type_ == "f32" and any(math.isinf(v) and not math.isinf(n) for v, n in zip(a, numbers)):
            raise OverflowError(f"{name}: a number is too big for f32")
        if how:
            if type_[0] == "f":
                raise ValueError(f"{name}: only whole numbers can be saved as differences")
            bits = a.itemsize * 8
            diff = [(v - p) % 2**bits for v, p in zip(a, [0, *a[:-1]])]  # wraps round, so it always fits
            a = array(TYPES[type_].upper(), diff)
        if sys.byteorder == "big":
            a.byteswap()
        notes.append([name, type_, len(a), 1] if how else [name, type_, len(a)])
        body.append(_pad(a.tobytes()))
    text = json.dumps({"meta": meta, "columns": notes}, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    return _pad(b"BMC1" + len(text).to_bytes(4, "little") + text) + b"".join(body)
