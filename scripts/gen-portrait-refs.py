"""Builds the hero references for reading the top bar of the hero-selection screen.

  python3 -I scripts/gen-portrait-refs.py
      public/heroes/*.webp -> src/data/static/portrait_refs.json
      (per hero: 64x36 grayscale art, base64)

  python3 -I scripts/gen-portrait-refs.py strip <screenshot.png> <out.strip.gz>
      Cuts the top bar out of a game screenshot the same way the app's screen capture does
      (top 104/1080 of the screen, scaled to 1080 lines) and stores it as a test fixture:
      gzip of [u32 width][u32 height][RGBA...], little-endian.
      Player names are erased: the name row under each slot is filled with its background colour, and only a
      small block in the colour of its brightest pixels is kept (that is all the recognizer looks at there).
"""
import base64
import gzip
import json
import math
import pathlib
import struct
import sys

import numpy as np
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
HEROES = ROOT / "public" / "heroes"
OUT = ROOT / "src" / "data" / "static" / "portrait_refs.json"
REF_W, REF_H = 64, 36
# Keep in sync with STRIP_LINES in src-tauri/src/capture.rs and src/engine/topbar.ts.
STRIP_LINES = 104
# Name row and slot positions in lines, as in src/engine/topbar.ts.
NAME_Y0, NAME_Y1 = 82, 104
NAME_X0, NAME_X1 = -10, 118
NAME_TOP_PIXELS = 30
SLOT_X = [-741, -617, -493, -369, -245, 137, 261, 385, 509, 633]


def refs() -> int:
    heroes = json.loads((ROOT / "src/data/static/heroes.json").read_text(encoding="utf-8"))
    out = []
    for hero in heroes:
        img = Image.open(HEROES / f"{hero['key']}.webp").convert("RGB")
        small = img.resize((REF_W, REF_H), Image.BOX)
        gray = np.asarray(small.convert("L"), dtype=np.uint8)
        out.append({"id": hero["id"], "g": base64.b64encode(gray.tobytes()).decode("ascii")})
    OUT.write_text(json.dumps({"w": REF_W, "h": REF_H, "heroes": out}, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"portrait refs: {len(out)} -> {OUT.relative_to(ROOT)}")
    return 0


def strip(src: str, dst: str) -> int:
    img = np.asarray(Image.open(src).convert("RGBA"), dtype=np.float64)
    h, w = img.shape[:2]
    s = h / 1080
    out_w, out_h = round(w / s), STRIP_LINES
    out = np.zeros((out_h, out_w, 4), dtype=np.uint8)
    # Box filter with the same source ranges as capture.rs.
    xr = [(math.floor(o * s), max(math.floor(o * s) + 1, min(w, math.floor((o + 1) * s)))) for o in range(out_w)]
    for oy in range(out_h):
        y0 = math.floor(oy * s)
        y1 = max(y0 + 1, min(h, math.floor((oy + 1) * s)))
        row = img[y0:y1].mean(axis=0)
        for ox, (x0, x1) in enumerate(xr):
            out[oy, ox] = np.round(row[x0:min(x1, w)].mean(axis=0))
    for x in SLOT_X:
        a, b = round(out_w / 2 + x + NAME_X0), round(out_w / 2 + x + NAME_X1)
        region = out[NAME_Y0:NAME_Y1, a:b, :3].reshape(-1, 3).astype(np.int64)
        brightest = region[np.argsort(region.sum(axis=1), kind="stable")[-NAME_TOP_PIXELS:]].mean(axis=0)
        out[NAME_Y0:NAME_Y1, a:b, :3] = np.median(region, axis=0).round().astype(np.uint8)
        out[NAME_Y0:NAME_Y0 + 6, a + 61:a + 67, :3] = brightest.round().astype(np.uint8)
    pathlib.Path(dst).write_bytes(gzip.compress(struct.pack("<II", out_w, out_h) + out.tobytes(), 9))
    print(f"strip {out_w}x{out_h} -> {dst}")
    return 0


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "strip":
        sys.exit(strip(sys.argv[2], sys.argv[3]))
    sys.exit(refs())
