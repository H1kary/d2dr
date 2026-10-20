"""Downloads hero portraits from Valve's CDN and stores them as 160x90 WebP in public/heroes/.

Usage: python3 -I scripts/fetch-images.py   (reads keys from src/data/static/heroes.json)
"""
import io
import json
import pathlib
import sys
import time
import urllib.request

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "heroes"
CDN = "https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/heroes/{}.png"
SIZE = (160, 90)


def main() -> int:
    heroes = json.loads((ROOT / "src/data/static/heroes.json").read_text(encoding="utf-8"))
    OUT.mkdir(parents=True, exist_ok=True)
    missing = []
    for hero in heroes:
        target = OUT / f"{hero['key']}.webp"
        if target.exists():
            continue
        req = urllib.request.Request(CDN.format(hero["key"]), headers={"User-Agent": "d2dr"})
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                img = Image.open(io.BytesIO(resp.read())).convert("RGBA")
        except Exception as exc:  # noqa: BLE001 - report and continue with the rest
            missing.append(f"{hero['key']}: {exc}")
            continue
        img.resize(SIZE, Image.LANCZOS).save(target, "WEBP", quality=82, method=6)
        time.sleep(0.1)
    for line in missing:
        print("missing", line, file=sys.stderr)
    print(f"images: {len(list(OUT.glob('*.webp')))} / {len(heroes)}")
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
