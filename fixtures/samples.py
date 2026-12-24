# /// script
# requires-python = ">=3.12"
# dependencies = ["python-docx", "openpyxl", "xlwt", "python-pptx", "reportlab", "pillow", "pillow-heif", "imageio-ffmpeg"]
# ///
"""Makes the small files behind "Open files with Octavo" on Android. Tapping a kind there makes Android ask which app
should open one of these. They are checked in; run this again only to change them: uv run samples.py
"""
import subprocess, zipfile
from pathlib import Path

import docx, imageio_ffmpeg, openpyxl, pillow_heif, pptx, xlwt
from PIL import Image
from reportlab.pdfgen import canvas

OUT = Path(__file__).parent.parent / "android/app/src/main/assets/samples"
OUT.mkdir(parents=True, exist_ok=True)
WORDS = "This is a small file from Octavo. It only asks which app should open files of this kind."
at = lambda ending: str(OUT / f"sample.{ending}")

page = canvas.Canvas(at("pdf"), pagesize=(420, 595))
page.drawString(24, 540, WORDS[:34])
page.drawString(24, 520, WORDS[34:])
page.save()

word = docx.Document()
word.add_paragraph(WORDS)
word.save(at("docx"))
# Every app that opens .doc files opens rich text under that name as well.
Path(at("doc")).write_text("{\\rtf1\\ansi " + WORDS + "}")

book = openpyxl.Workbook()
book.active["A1"] = WORDS
book.save(at("xlsx"))
old = xlwt.Workbook()
old.add_sheet("Sheet1").write(0, 0, WORDS)
old.save(at("xls"))

show = pptx.Presentation()
show.slides.add_slide(show.slide_layouts[5]).shapes.title.text = WORDS
show.save(at("pptx"))
show.save(at("ppt"))

pillow_heif.register_heif_opener()
picture = Image.new("RGB", (480, 360), "#0060cc")
for ending in ["jpg", "png", "gif", "webp", "heic"]:
    picture.save(at(ending))

Path(at("txt")).write_text(WORDS + "\n")
with zipfile.ZipFile(at("zip"), "w") as file:
    file.writestr("sample.txt", WORDS)
with zipfile.ZipFile(at("epub"), "w") as file:
    file.writestr("mimetype", "application/epub+zip")
    file.writestr("META-INF/container.xml", '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
    file.writestr("book.opf", '<package version="3.0" xmlns="http://www.idpf.org/2007/opf" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">octavo-sample</dc:identifier><dc:title>Sample</dc:title><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest><spine><itemref idref="a"/></spine></package>')
    file.writestr("a.xhtml", f'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Sample</title></head><body><p>{WORDS}</p></body></html>')
    file.writestr("nav.xhtml", '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol><li><a href="a.xhtml">Sample</a></li></ol></nav></body></html>')

run = lambda *words: subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", *words], check=True)
for ending in ["mp3", "m4a", "wav"]:
    run("-f", "lavfi", "-i", "anullsrc=r=22050:cl=mono", "-t", "1", at(ending))
for ending in ["mp4", "mkv"]:
    run("-f", "lavfi", "-i", "color=c=0x0060cc:s=320x240:r=10", "-t", "1", "-pix_fmt", "yuv420p", at(ending))
