# /// script
# requires-python = ">=3.12"
# dependencies = ["python-docx", "openpyxl", "python-pptx"]
# ///
"""Opens the files check.ts edited with other software, and checks that only the edit differs.

    bun scripts/check.ts && uv run scripts/check_edits.py
"""
import zipfile
from pathlib import Path
import docx, openpyxl, pptx

HERE = Path(__file__).parent
BEFORE = HERE / "../../fixtures/out"
AFTER = HERE / "../../screens/renderers/edited"

def parts(path):
    with zipfile.ZipFile(path) as z:
        assert z.testzip() is None
        return {n: z.read(n) for n in z.namelist()}

def same_but(name, allowed):
    a, b = parts(BEFORE / name), parts(AFTER / name)
    assert list(a) == list(b), "the parts or their order changed"
    changed = {n for n in a if a[n] != b[n]}
    assert changed and changed <= allowed, f"changed {changed}"

same_but("history.docx", {"word/document.xml"})
a = [p.text for p in docx.Document(BEFORE / "history.docx").paragraphs]
b = [p.text for p in docx.Document(AFTER / "history.docx").paragraphs]
diff = [(x, y) for x, y in zip(a, b) if x != y]
assert len(a) == len(b) and len(diff) == 1 and "Changed & <kept>. " in diff[0][1], diff
print("ok   history.docx: one paragraph differs, every other part is identical")

after = docx.Document(AFTER / "history-styled.docx").paragraphs
before = docx.Document(BEFORE / "history.docx").paragraphs
at = next(i for i, p in enumerate(after) if p.text == "A new paragraph")
assert len(after) == len(before) + 1 and after[at - 1].text == "Chapter 1" and after[at].style.name == "Normal"
assert [(r.text, r.bold) for r in after[at].runs] == [("A new ", None), ("paragraph", True)], [(r.text, r.bold) for r in after[at].runs]
turned = next(p for p in after if "Aldus Manutius" in p.text)
assert turned.style.name == "Heading 2"
assert [p.text for p in after if p is not after[at]] == [p.text for p in before]
print("ok   history.docx: a paragraph added, a word in bold, a heading made, all other words the same")

same_but("budget.xlsx", {"xl/worksheets/sheet1.xml", "xl/workbook.xml"})
a, b = (openpyxl.load_workbook(d / "budget.xlsx") for d in (BEFORE, AFTER))
diff = [(s.title, c.coordinate, c.value, b[s.title][c.coordinate].value) for s in a for row in s.iter_rows() for c in row if c.value != b[s.title][c.coordinate].value or c.number_format != b[s.title][c.coordinate].number_format]
assert len(diff) == 1 and diff[0][3] == "Changed & kept", diff
assert b.calculation.fullCalcOnLoad
print("ok   budget.xlsx: one cell differs", diff[0])

after = openpyxl.load_workbook(AFTER / "formulas-typed.xlsx")
before = openpyxl.load_workbook(BEFORE / "formulas.xlsx")
sheet, old = after.worksheets[0], before.worksheets[0]
assert sheet["B3"].value == "=SUM(B1:B2)*2" and sheet["A1"].value == "1,5", (sheet["B3"].value, sheet["A1"].value)
font = sheet["B3"].font
assert font.b and font.i and not font.u and font.name == old["B3"].font.name and font.sz == old["B3"].font.sz
assert openpyxl.load_workbook(AFTER / "formulas-typed.xlsx", data_only=True).worksheets[0]["B3"].value is not None
for row in old.iter_rows():
    for c in row:
        if c.coordinate not in ("B3", "A1"):
            assert sheet[c.coordinate].value == c.value and sheet[c.coordinate].font.b == c.font.b, c.coordinate
print("ok   formulas.xlsx: a formula typed in, in bold italic, everything else the same")

same_but("slides.pptx", {"ppt/slides/slide2.xml"})
a, b = ([p for s in pptx.Presentation(d / "slides.pptx").slides for shape in s.shapes if shape.has_text_frame for p in shape.text_frame.paragraphs] for d in (BEFORE, AFTER))
diff = [(x.text, y.text) for x, y in zip(a, b) if x.text != y.text]
assert len(a) == len(b) and diff == [("How it is folded", "Changed & <kept>")], diff
print("ok   slides.pptx: one line differs, every other part is identical")

before, after = (d / "people.csv" for d in (BEFORE, AFTER))
a, b = before.read_bytes(), after.read_bytes()
assert b == a.replace(b'"Reader 1, Esq."', b'"Aldus ""the elder"", printer"', 1), "more than one cell differs"
print("ok   people.csv: one cell differs, every other byte is the same")

for name, encoding in (("notes.txt", "utf-8"), ("utf16.txt", "utf-16"), ("readme.md", "utf-8")):
    before, after = (BEFORE / name).read_bytes(), (AFTER / name).read_bytes()
    assert after.decode(encoding) == "Changed: " + before.decode(encoding), name
    assert before[:2] == after[:2] or encoding == "utf-8"
    print("ok  ", name)
