# /// script
# dependencies = ["pillow"]
# ///
"""Makes the README's pictures from CI screenshots: uv run design/readme.py android|ios FOLDER"""
import sys
from pathlib import Path
from PIL import Image

names = {
    "android": {"home": "home", "word": "history.docx", "sheet": "budget.xlsx", "pdf": "pdf-draw"},
    "ios": {"home": "home", "word": "history.docx", "sheet": "dark-budget.xlsx", "pdf": "pdf-draw"},
}
system, folder = sys.argv[1], Path(sys.argv[2])
out = Path(__file__).parent.parent / "docs/images"
out.mkdir(exist_ok=True)
for name, source in names[system].items():
    image = Image.open(folder / f"{source}.png").convert("RGB")
    image = image.resize((540, round(image.height * 540 / image.width)), Image.LANCZOS)
    image.quantize(256, kmeans=2, dither=Image.Dither.NONE).save(out / f"{system}-{name}.png", optimize=True)
