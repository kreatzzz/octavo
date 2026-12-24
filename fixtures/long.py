# /// script
# requires-python = ">=3.12"
# dependencies = ["python-docx"]
# ///
"""Makes a Word file that takes a while to open: uv run long.py"""
from pathlib import Path
from docx import Document

words = "An octavo is what you get when one sheet is folded three times: eight leaves, sixteen pages, small enough to carry. " * 4
book = Document()
book.add_heading("A very long book", 0)
for chapter in range(1, 121):
    book.add_heading(f"Chapter {chapter}", 1)
    for _ in range(14):
        book.add_paragraph(words)
Path(__file__).with_name("out").mkdir(exist_ok=True)
book.save(str(Path(__file__).with_name("out") / "long.docx"))
