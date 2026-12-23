# /// script
# requires-python = ">=3.12"
# dependencies = ["python-docx", "openpyxl"]
# ///
"""Opens the files check.ts edited with other software, and checks that only the edit differs.

    bun scripts/check.ts && uv run scripts/check_edits.py
"""
import zipfile
from pathlib import Path
import docx, openpyxl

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

same_but("budget.xlsx", {"xl/worksheets/sheet1.xml", "xl/workbook.xml"})
a, b = (openpyxl.load_workbook(d / "budget.xlsx") for d in (BEFORE, AFTER))
diff = [(s.title, c.coordinate, c.value, b[s.title][c.coordinate].value) for s in a for row in s.iter_rows() for c in row if c.value != b[s.title][c.coordinate].value or c.number_format != b[s.title][c.coordinate].number_format]
assert len(diff) == 1 and diff[0][3] == "Changed & kept", diff
assert b.calculation.fullCalcOnLoad
print("ok   budget.xlsx: one cell differs", diff[0])

for name, encoding in (("notes.txt", "utf-8"), ("utf16.txt", "utf-16"), ("readme.md", "utf-8")):
    before, after = (BEFORE / name).read_bytes(), (AFTER / name).read_bytes()
    assert after.decode(encoding) == "Changed: " + before.decode(encoding), name
    assert before[:2] == after[:2] or encoding == "utf-8"
    print("ok  ", name)
