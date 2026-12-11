"""Minimal vector-PDF reader: per-layer polylines and text with positions.

Stdlib only. Parses `N 0 obj ... endobj` with regexes (no xref), concatenates
the first page's content streams, and interprets just enough of the content
stream language to extract paths and text per optional-content layer.
"""
import math
import re
import zlib
from dataclasses import dataclass, field

CURVE_SEGMENTS = 8
GLYPH_OFFSET = 29  # 2-byte CID codes from AutoCAD: char = chr(code + 29)


@dataclass
class Text:
    str: str
    x: float
    y: float
    angle_deg: float
    size: float


@dataclass
class Layer:
    name: str
    paths: list = field(default_factory=list)
    texts: list = field(default_factory=list)


@dataclass
class Page:
    size: tuple
    layers: dict


def decode_hex(h):
    h = re.sub(r"\s+", "", h)
    return "".join(chr(int(h[i:i + 4], 16) + GLYPH_OFFSET)
                   for i in range(0, len(h) - 3, 4))


# ---------------------------------------------------------------- objects

def _objects(data):
    return {int(m.group(1)): m.group(2)
            for m in re.finditer(rb"(?<!\d)(\d+)\s+0\s+obj(.*?)endobj", data, re.S)}


def _stream(body):
    m = re.search(rb"stream\r?\n", body)
    raw = body[m.end():]
    raw = raw[:raw.rfind(b"endstream")]
    if b"FlateDecode" in body[:m.start()]:
        return zlib.decompressobj().decompress(raw)
    return raw


def _find_page(objs):
    for num in sorted(objs):
        if re.search(rb"/Type\s*/Page(?![a-zA-Z])", objs[num].split(b"stream")[0]):
            return num
    raise ValueError("no page object")


def _layer_names(objs, page):
    props = re.search(rb"/Properties\s*<<(.*?)>>", page, re.S)
    out = {}
    if props:
        for name, num in re.findall(rb"/(\w+)\s+(\d+)\s+0\s+R", props.group(1)):
            body = objs.get(int(num), b"")
            m = re.search(rb"/Name\s*\(((?:\\.|[^\\)])*)\)", body)
            out[name.decode()] = m.group(1).decode("latin1") if m else ""
    return out


# -------------------------------------------------------------- tokenizer

_TOKEN = re.compile(
    rb"<([0-9A-Fa-f\s]*)>"            # 1 hex string
    rb"|\(((?:\\.|[^\\()])*)\)"       # 2 literal string (no nesting)
    rb"|(\[|\])"                      # 3 array brackets
    rb"|/([^\s/<>\[\]()]+)"           # 4 name
    rb"|([-+]?(?:\d+\.?\d*|\.\d+))"   # 5 number
    rb"|([A-Za-z'\"*]+)"              # 6 operator
    rb"|<<|>>", re.S)


def _tokens(data):
    for m in _TOKEN.finditer(data):
        g = m.lastindex
        if g == 5:
            yield ("n", float(m.group(5)))
        elif g == 6:
            yield ("op", m.group(6).decode())
        elif g == 4:
            yield ("name", m.group(4).decode("latin1"))
        elif g == 1:
            yield ("hex", m.group(1).decode())
        elif g == 3:
            yield ("arr", m.group(3).decode())
        elif g == 2:
            yield ("str", m.group(2))


def _mul(m, n):
    """Row-vector convention: result = m x n (apply m first, then n)."""
    a, b, c, d, e, f = m
    A, B, C, D, E, F = n
    return (a * A + b * C, a * B + b * D,
            c * A + d * C, c * B + d * D,
            e * A + f * C + E, e * B + f * D + F)


def _apply(m, x, y):
    return (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])


_IDENT = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
_PAINT = {"S", "s", "f", "F", "f*", "B", "B*", "b", "b*"}
_CLOSE_ON_PAINT = {"s", "b", "b*"}


def _interpret(content, layer_names, page):
    layers = page.layers

    def layer_for(name):
        if name not in layers:
            layers[name] = Layer(name)
        return layers[name]

    ctm = _IDENT
    gstack = []
    # marked-content stack: layer name for OC sections, None otherwise
    mstack = []
    cur_layer = ""

    paths = []      # finished subpaths of the current path (user space)
    sub = []        # current subpath
    start = None
    cur = None

    font_size = 0.0
    tm = _IDENT
    tlm = _IDENT
    operands = []

    def end_sub():
        nonlocal sub
        if len(sub) >= 2:
            paths.append(sub)
        sub = []

    def flush(paint, close):
        nonlocal paths, sub, start, cur
        if close and sub and start is not None:
            sub.append(start)
        end_sub()
        if paint:
            lay = layer_for(cur_layer)
            for p in paths:
                lay.paths.append([_apply(ctm, x, y) for x, y in p])
        paths = []
        sub = []
        start = cur = None

    def move(x, y):
        nonlocal sub, start, cur
        end_sub()
        sub = [(x, y)]
        start = cur = (x, y)

    def line(x, y):
        nonlocal sub, cur, start
        if not sub:
            sub = [cur or (x, y)]
            start = start or sub[0]
        sub.append((x, y))
        cur = (x, y)

    def curve(p1, p2, p3):
        nonlocal cur
        p0 = cur or p1
        if not sub:
            line(*p0)
        for i in range(1, CURVE_SEGMENTS + 1):
            t = i / CURVE_SEGMENTS
            u = 1 - t
            x = u**3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t**3 * p3[0]
            y = u**3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t**3 * p3[1]
            sub.append((x, y))
        cur = p3

    def show(text):
        m = _mul(tm, ctm)
        x, y = m[4], m[5]
        angle = math.degrees(math.atan2(m[1], m[0]))
        size = font_size * math.hypot(m[2], m[3])
        layer_for(cur_layer).texts.append(Text(text, x, y, angle, size))

    for kind, val in _tokens(content):
        if kind == "arr":
            if val == "]":
                operands.append(("arr", None))
            continue
        if kind != "op":
            if kind == "n":
                operands.append(val)
            elif kind == "name":
                operands.append(("name", val))
            elif kind == "hex":
                operands.append(("hex", val))
            else:
                operands.append(("str", val))
            continue
        op = val
        nums = [v for v in operands if isinstance(v, float)]
        if op == "q":
            gstack.append(ctm)
        elif op == "Q":
            if gstack:
                ctm = gstack.pop()
        elif op == "cm" and len(nums) >= 6:
            ctm = _mul(tuple(nums[-6:]), ctm)
        elif op == "m" and len(nums) >= 2:
            move(nums[-2], nums[-1])
        elif op == "l" and len(nums) >= 2:
            line(nums[-2], nums[-1])
        elif op == "c" and len(nums) >= 6:
            curve((nums[-6], nums[-5]), (nums[-4], nums[-3]), (nums[-2], nums[-1]))
        elif op == "v" and len(nums) >= 4 and cur:
            curve(cur, (nums[-4], nums[-3]), (nums[-2], nums[-1]))
        elif op == "y" and len(nums) >= 4:
            curve((nums[-4], nums[-3]), (nums[-2], nums[-1]), (nums[-2], nums[-1]))
        elif op == "h":
            if sub and start is not None:
                sub.append(start)
                cur = start
        elif op == "re" and len(nums) >= 4:
            x, y, w, h = nums[-4:]
            move(x, y)
            sub += [(x + w, y), (x + w, y + h), (x, y + h), (x, y)]
            cur = start
        elif op in _PAINT:
            flush(True, op in _CLOSE_ON_PAINT)
        elif op == "n":
            flush(False, False)
        elif op == "BDC":
            name = None
            if len(operands) >= 2 and operands[-2] == ("name", "OC") and operands[-1][0] == "name":
                name = layer_names.get(operands[-1][1], "")
            mstack.append(name)
            cur_layer = next((n for n in reversed(mstack) if n is not None), "")
        elif op == "BMC":
            mstack.append(None)
            cur_layer = next((n for n in reversed(mstack) if n is not None), "")
        elif op == "EMC":
            if mstack:
                mstack.pop()
            cur_layer = next((n for n in reversed(mstack) if n is not None), "")
        elif op == "Tf" and nums:
            font_size = nums[-1]
        elif op == "BT":
            tm = tlm = _IDENT
        elif op == "Tm" and len(nums) >= 6:
            tm = tlm = tuple(nums[-6:])
        elif op in ("Td", "TD") and len(nums) >= 2:
            tlm = _mul((1, 0, 0, 1, nums[-2], nums[-1]), tlm)
            tm = tlm
        elif op == "Tj" and operands and operands[-1][0] == "hex":
            show(decode_hex(operands[-1][1]))
        elif op == "TJ":
            s = "".join(decode_hex(v[1]) for v in operands
                        if isinstance(v, tuple) and v[0] == "hex")
            if s:
                show(s)
        operands = []


def read_page(path):
    with open(path, "rb") as fh:
        data = fh.read()
    objs = _objects(data)
    num = _find_page(objs)
    page_obj = objs[num]
    contents = re.search(rb"/Contents\s*(\[(.*?)\]|(\d+)\s+0\s+R)", page_obj, re.S)
    if contents.group(2) is not None:
        ids = [int(x) for x in re.findall(rb"(\d+)\s+0\s+R", contents.group(2))]
    else:
        ids = [int(contents.group(3))]
    content = b"\n".join(_stream(objs[i]) for i in ids)
    mb = re.search(rb"/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]", page_obj)
    x0, y0, x1, y1 = (float(v) for v in mb.groups())
    page = Page(size=(x1 - x0, y1 - y0), layers={})
    _interpret(content, _layer_names(objs, page_obj), page)
    return page
