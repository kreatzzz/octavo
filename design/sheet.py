# /// script
# dependencies = ["pillow"]
# ///
"""Lays screenshots side by side for a quick look: uv run design/sheet.py out.png a.png b.png ..."""
import sys
from PIL import Image

out, *paths = sys.argv[1:]
H = 760
images = [Image.open(p).convert("RGB") for p in paths]
images = [i.resize((max(1, i.width * H // i.height), H)) for i in images]
sheet = Image.new("RGB", (sum(i.width + 12 for i in images), H), "#d33")
x = 0
for i in images:
    sheet.paste(i, (x, 0))
    x += i.width + 12
sheet.save(out)
