"""Champion portraits as one WebP sheet, so a view loads one image instead of a hundred.

Reads the champion list and version of src/data/ddragon.json, downloads each square from Riot's Data Dragon
(cached in .cache/portraits) and writes public/portraits.webp and src/data/portraits.json (the cell of each
champion). Run after a ddragon.json update: python scripts/portraits.py
"""

from __future__ import annotations

import json
import math
import urllib.request
from io import BytesIO
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SIZE = 88


def square(version: str, champion_id: str, cache: Path) -> Image.Image:
    path = cache / f"{version}-{champion_id}.png"
    if not path.exists():
        url = f"https://ddragon.leagueoflegends.com/cdn/{version}/img/champion/{champion_id}.png"
        with urllib.request.urlopen(url, timeout=30) as response:
            path.write_bytes(response.read())
    image = Image.open(BytesIO(path.read_bytes())).convert("RGB")
    # the game crops its own one-pixel frame; so do we
    inset = round(image.width * 0.035)
    return image.crop((inset, inset, image.width - inset, image.height - inset)).resize((SIZE, SIZE), Image.Resampling.LANCZOS)


def main() -> None:
    cache = ROOT / ".cache" / "portraits"
    cache.mkdir(parents=True, exist_ok=True)
    source = json.loads((ROOT / "src" / "data" / "ddragon.json").read_text(encoding="utf-8"))
    ids = dict(sorted(source["ids"].items()))
    columns = math.ceil(math.sqrt(len(ids)))
    rows = math.ceil(len(ids) / columns)
    sheet = Image.new("RGB", (columns * SIZE, rows * SIZE), (18, 32, 54))
    for n, champion_id in enumerate(ids.values()):
        sheet.paste(square(source["version"], champion_id, cache), (n % columns * SIZE, n // columns * SIZE))
    sheet.save(ROOT / "public" / "portraits.webp", quality=78, method=6)
    cells = {"columns": columns, "rows": rows, "cells": {name: n for n, name in enumerate(ids)}}
    (ROOT / "src" / "data" / "portraits.json").write_text(json.dumps(cells, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(len(ids), "portraits,", columns, "x", rows, (ROOT / "public" / "portraits.webp").stat().st_size, "bytes")


if __name__ == "__main__":
    main()
