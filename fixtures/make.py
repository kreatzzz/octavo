# /// script
# requires-python = ">=3.12"
# dependencies = ["python-docx", "openpyxl", "python-pptx", "odfpy", "reportlab", "pikepdf", "pillow", "pillow-heif", "xlwt", "psd-tools", "numpy", "pillow-jxl-plugin", "msoffcrypto-tool", "imageio-ffmpeg", "py7zr"]
# ///
"""Makes every test file Octavo is checked with, so nothing here needs a licence of its own.

    cd fixtures && uv run make.py
"""
import datetime, io, json, os, random, shutil, sqlite3, struct, subprocess, tarfile, wave, zipfile, math
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

OUT = Path(__file__).parent / "out"
OUT.mkdir(exist_ok=True)
random.seed(8)

STORY = [
    "A quire is a handful of sheets folded together. An octavo is what you get when one sheet is folded three times: eight leaves, sixteen pages, small enough to carry.",
    "Aldus Manutius made the octavo popular in Venice around 1501. His pocket classics had no commentary and no ornament, only the text, set in a slanting type that saved room.",
    "Readers took them on journeys. A book no longer had to stay on a lectern; it could go where its owner went.",
    "The format has hardly changed since. Most paperbacks are still close to an octavo.",
]
WORLD = [
    "Русский: Съешь ещё этих мягких французских булок.",
    "Ελληνικά: Ξεσκεπάζω την ψυχοφθόρα βδελυγμία.",
    "العربية: نص حكيم له سر قاطع وذو شأن عظيم.",
    "हिन्दी: ऋषियों को सताने वाले दुष्ट राक्षसों के राजा रावण का सर्वनाश।",
    "日本語: いろはにほへと ちりぬるを",
    "中文: 天地玄黃，宇宙洪荒。",
    "한국어: 다람쥐 헌 쳇바퀴에 타고파.",
]


def photo(width=1600, height=1200):
    """A soft landscape: enough detail and colour to judge a decoder by."""
    import numpy as np
    from PIL import Image

    y, x = np.mgrid[0:height, 0:width].astype("float32")
    u, v = x / width, y / height
    rgb = np.stack([0.95 - 0.55 * v, 0.70 - 0.25 * v + 0.1 * u, 0.55 + 0.35 * v], -1)
    sun = np.exp(-(((u - 0.68) ** 2) * 60 + ((v - 0.34) ** 2) * 34))[..., None]
    rgb = rgb + sun * np.array([0.35, 0.28, 0.1])
    for i, shade in enumerate([(0.42, 0.44, 0.62), (0.26, 0.32, 0.5), (0.12, 0.2, 0.33)]):
        ridge = 0.55 + i * 0.13 + 0.05 * np.sin(u * (6 + 3 * i) + i) + 0.02 * np.sin(u * 31 + i * 2)
        rgb = np.where((v > ridge)[..., None], np.array(shade) + 0.05 * (v[..., None] - 0.5), rgb)
    return Image.fromarray((rgb.clip(0, 1) * 255).astype("uint8"))


def pdfs():
    import pikepdf
    from reportlab.lib.colors import HexColor
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas

    path = OUT / "octavo.pdf"
    c = canvas.Canvas(str(path), pagesize=A4)
    c.setTitle("A short history of the octavo")
    width, height = A4
    for page in range(12):
        c.bookmarkPage(f"p{page}")
        c.addOutlineEntry(["Folding", "Sewing", "Binding", "Reading"][page % 4] + f" {page + 1}", f"p{page}", level=0 if page % 3 == 0 else 1)
        c.setFont("Times-Roman", 26)
        c.drawString(72, height - 110, f"Chapter {page + 1}")
        c.setFont("Times-Roman", 12)
        y = height - 150
        words = " ".join(STORY * 3).split()
        line = ""
        for word in words:
            if c.stringWidth(line + word, "Times-Roman", 12) > width - 144:
                c.drawString(72, y, line)
                y -= 18
                line = ""
                if y < 120:
                    break
            line += word + " "
        if page == 0:
            c.setFont("Helvetica", 11)
            c.drawString(72, 150, "Name")
            c.acroForm.textfield(name="name", x=130, y=140, width=220, height=22, borderWidth=1, borderColor=HexColor("#8888aa"), fillColor=HexColor("#f4f6ff"))
            c.drawString(72, 116, "Agree")
            c.acroForm.checkbox(name="agree", x=130, y=110, size=16)
        c.drawCentredString(width / 2, 50, str(page + 1))
        c.showPage()
    c.save()
    with pikepdf.open(path) as pdf:
        pdf.save(OUT / "locked.pdf", encryption=pikepdf.Encryption(user="octavo", owner="octavo", R=6))
        # Looks signed to a reader. What matters is that none of these bytes ever change.
        mark = pdf.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name.Sig, Filter=pikepdf.Name("/Adobe.PPKLite"), SubFilter=pikepdf.Name("/adbe.pkcs7.detached"), ByteRange=[0, 1000, 2000, 1000], Contents=pikepdf.String(b"0" * 64)))
        field = pdf.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name.Annot, Subtype=pikepdf.Name.Widget, FT=pikepdf.Name.Sig, T="signature", V=mark, Rect=[0, 0, 0, 0], F=132, P=pdf.pages[1].obj))
        pdf.Root.AcroForm.Fields.append(field)
        pdf.Root.AcroForm.SigFlags = 3
        pdf.pages[1].Annots = pdf.make_indirect(pikepdf.Array([field]))
        pdf.save(OUT / "signed.pdf")
    data = path.read_bytes()
    (OUT / "damaged.pdf").write_bytes(data[: len(data) // 2])
    c = canvas.Canvas(str(OUT / "huge.pdf"), pagesize=A4)
    for page in range(1500):
        c.drawString(72, 700, f"Page {page + 1} of a very long file")
        c.showPage()
    c.save()


def word():
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Cm, Pt, RGBColor

    doc = Document()
    doc.core_properties.title = "A short history of the octavo"
    doc.sections[0].header.paragraphs[0].text = "Octavo test document"
    doc.sections[0].footer.paragraphs[0].text = "Printed on both sides"
    doc.add_heading("A short history of the octavo", 0)
    p = doc.add_paragraph("It has ")
    p.add_run("bold").bold = True
    p.add_run(", ")
    p.add_run("italic").italic = True
    p.add_run(", ")
    run = p.add_run("coloured")
    run.font.color.rgb = RGBColor(0xB0, 0x30, 0x60)
    p.add_run(" and ")
    p.add_run("underlined").underline = True
    p.add_run(" words in one paragraph.")
    for chapter in range(1, 6):
        doc.add_heading(f"Chapter {chapter}", 1)
        for text in STORY:
            par = doc.add_paragraph(text)
            par.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY if chapter == 2 else None
        doc.add_heading("What you need", 2)
        for item in ["One sheet of paper", "A bone folder", "Needle and thread"]:
            doc.add_paragraph(item, style="List Bullet")
        for item in ["Fold it in half", "Fold it again", "And once more"]:
            doc.add_paragraph(item, style="List Number")
    table = doc.add_table(rows=1, cols=3, style="Light Grid Accent 1")
    for cell, text in zip(table.rows[0].cells, ["Format", "Folds", "Pages"]):
        cell.text = text
    for row in [("Folio", "1", "4"), ("Quarto", "2", "8"), ("Octavo", "3", "16"), ("Duodecimo", "4", "24")]:
        for cell, text in zip(table.add_row().cells, row):
            cell.text = text
    image = io.BytesIO()
    photo(800, 500).save(image, "PNG")
    image.seek(0)
    doc.add_picture(image, width=Cm(12))
    doc.add_heading("Other scripts", 1)
    for line in WORLD:
        doc.add_paragraph(line)
    par = doc.add_paragraph()
    run = par.add_run("Set in 9 point Courier New.")
    run.font.name = "Courier New"
    run.font.size = Pt(9)
    doc.save(OUT / "history.docx")
    # The same file with a macro part: it must open, with a note, and never run anything.
    with zipfile.ZipFile(OUT / "history.docx") as src, zipfile.ZipFile(OUT / "macros.docm", "w", zipfile.ZIP_DEFLATED) as dst:
        for item in src.infolist():
            dst.writestr(item, src.read(item))
        dst.writestr("word/vbaProject.bin", b"not a real macro")

    # python-docx can't add charts, but python-pptx can write one, and the format is the same.
    from docx.opc.packuri import PackURI
    from docx.opc.part import Part
    from docx.oxml import parse_xml
    from pptx.chart.data import CategoryChartData
    from pptx.chart.xmlwriter import ChartXmlWriter
    from pptx.enum.chart import XL_CHART_TYPE

    data = CategoryChartData()
    data.categories = ["Folio", "Quarto", "Octavo"]
    data.add_series("Pages", (4, 8, 16))
    doc = Document()
    doc.add_paragraph("Before the chart")
    xml = ChartXmlWriter(XL_CHART_TYPE.BAR_CLUSTERED, data).xml.encode()
    part = Part(PackURI("/word/charts/chart1.xml"), "application/vnd.openxmlformats-officedocument.drawingml.chart+xml", xml, doc.part.package)
    rel = doc.part.relate_to(part, "http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart")
    doc.add_paragraph()._p.append(parse_xml(
        '<w:r xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<w:drawing><wp:inline><wp:extent cx="5000000" cy="2800000"/><wp:docPr id="9" name="Chart"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">'
        f'<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="{rel}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'))
    doc.add_paragraph("After the chart")
    doc.save(OUT / "chart.docx")


def rules(openpyxl):
    """One column for each kind of conditional formatting. Every column holds 1 to 10, unless it says otherwise."""
    from openpyxl.formatting.rule import CellIsRule, ColorScaleRule, DataBarRule, FormulaRule, IconSetRule, Rule
    from openpyxl.styles import Font, PatternFill
    from openpyxl.styles.differential import DifferentialStyle

    red = PatternFill(bgColor="FFC7CE")
    green = PatternFill(bgColor="C6EFCE")
    book = openpyxl.Workbook()
    ws = book.active
    names = ["Over 7", "4 to 6", "Has ink", "Top 3", "Low 20%", "Above avg", "Twice", "Scale", "Bar", "Row", "Unknown", "Icons"]
    ws.append(names)
    for i in range(1, 11):
        ws.append([i, i, ["ink", "paper"][i % 2] + f" {i}", i, i, i, i // 2, i, i, i, i, i])
    look = lambda fill: DifferentialStyle(fill=fill)
    add = ws.conditional_formatting.add
    add("A2:A11", CellIsRule(operator="greaterThan", formula=["7"], fill=red, font=Font(color="9C0006", bold=True)))
    add("B2:B11", CellIsRule(operator="between", formula=["4", "6"], fill=green))
    add("C2:C11", Rule(type="containsText", operator="containsText", text="ink", formula=['NOT(ISERROR(SEARCH("ink",C2)))'], dxf=look(green)))
    add("D2:D11", Rule(type="top10", rank=3, dxf=look(green)))
    add("E2:E11", Rule(type="top10", rank=20, percent=True, bottom=True, dxf=look(red)))
    add("F2:F11", Rule(type="aboveAverage", dxf=look(green)))
    add("G2:G11", Rule(type="duplicateValues", dxf=look(red)))
    add("H2:H11", ColorScaleRule(start_type="min", start_color="F8696B", mid_type="percentile", mid_value=50, mid_color="FFEB84", end_type="max", end_color="63BE7B"))
    add("I2:I11", DataBarRule(start_type="num", start_value=0, end_type="max", color="638EC6", minLength=0, maxLength=100))
    # The first rule stops the second from colouring row 5.
    add("J2:J11", FormulaRule(formula=["$A2=4"], stopIfTrue=True, font=Font(italic=True)))
    add("J2:J11", FormulaRule(formula=["MOD($A2,2)=0"], fill=green))
    add("K2:K11", FormulaRule(formula=["BESSELI(K2,1)>0"], fill=red))
    add("L2:L11", IconSetRule("3Arrows", "percent", [0, 33, 67]))
    book.save(OUT / "rules.xlsx")


def sheets():
    import openpyxl, xlwt
    from openpyxl.drawing.image import Image as SheetImage
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    book = openpyxl.Workbook()
    ws = book.active
    ws.title = "Budget"
    ws.merge_cells("A1:F1")
    ws["A1"] = "Bindery budget 2026"
    ws["A1"].font = Font(size=18, color="1F3864")
    ws["A1"].alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[1].height = 34
    for col, name in enumerate(["Month", "Paper", "Thread", "Leather", "Total", "Share"], 1):
        cell = ws.cell(3, col, name)
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="2F5597")
    for row in range(4, 16):
        ws.cell(row, 1, datetime.date(2026, row - 3, 1)).number_format = "mmmm yyyy"
        for col in range(2, 5):
            ws.cell(row, col, round(random.uniform(-80, 900), 2)).number_format = '#,##0.00 "€";[Red]-#,##0.00 "€"'
        ws.cell(row, 5, f"=SUM(B{row}:D{row})").number_format = '#,##0.00 "€"'
        ws.cell(row, 6, round(random.random(), 3)).number_format = "0.0%"
        if row % 2:
            for col in range(1, 7):
                ws.cell(row, col).fill = PatternFill("solid", fgColor="DEE6F3")
    for col in range(1, 7):
        ws.cell(16, col).border = Border(top=Side(style="medium"), bottom=Side(style="double"))
    ws["A16"] = "Year"
    ws["E16"] = "=SUM(E4:E15)"
    ws["A18"] = "This note is long and runs over the empty cells beside it."
    ws["A19"] = "This one is wrapped inside its own cell instead."
    ws["A19"].alignment = Alignment(wrap_text=True, vertical="top")
    ws.row_dimensions[19].height = 80
    ws["B21"] = "octavo project"
    ws["B21"].hyperlink = "https://example.com/octavo"
    for i, line in enumerate(WORLD):
        ws.cell(23 + i, 1, line)
    ws.freeze_panes = "B4"
    ws.column_dimensions["A"].width = 18
    data = io.BytesIO()
    photo(320, 200).save(data, "PNG")
    ws.add_image(SheetImage(data), "H3")
    big = book.create_sheet("Big")
    for row in range(1, 5001):
        big.append([row * col for col in range(1, 21)])
    book.create_sheet("Hidden").sheet_state = "hidden"
    book.save(OUT / "budget.xlsx")
    from openpyxl.chart import BarChart, LineChart, PieChart, Reference

    # This library saves charts without their numbers, so Octavo has to find them in the cells.
    book = openpyxl.Workbook()
    ws = book.active
    ws.title = "Books printed"
    for row in [["Decade", "Folio", "Octavo"], ["1490s", 420, 60], ["1500s", 380, 240], ["1510s", 300, 410], ["1520s", 260, "=C4+150"]]:
        ws.append(row)
    for kind, at in ((BarChart, "E2"), (LineChart, "E18"), (PieChart, "A34")):
        chart = kind()
        chart.title = kind.__name__
        chart.add_data(Reference(ws, min_col=2 if kind is not PieChart else 3, max_col=3, min_row=1, max_row=5), titles_from_data=True)
        chart.set_categories(Reference(ws, min_col=1, min_row=2, max_row=5))
        chart.width, chart.height = 12, 7
        ws.add_chart(chart, at)
    book.save(OUT / "charts.xlsx")
    # Saved without results, as many tools do. One function is unknown to Octavo, and what depends on it must stay blank.
    book = openpyxl.Workbook()
    ws = book.active
    for row in [["Copies", 1200], ["Price", 2.5], ["Income", "=B1*B2"], ["With tax", "=B3*(1+Tax)"], ["Unknown", "=BESSELI(1.5,1)"], ["Depends on it", "=B5+B3"], ["Verdict", '=IF(B4>3000,"Print more","Wait")']]:
        ws.append(row)
    book.defined_names["Tax"] = openpyxl.workbook.defined_name.DefinedName("Tax", attr_text="Rates!$A$1")
    book.create_sheet("Rates")["A1"] = 0.09
    book.save(OUT / "formulas.xlsx")
    rules(openpyxl)
    old = xlwt.Workbook()
    sheet = old.add_sheet("Old")
    for row in range(40):
        for col in range(6):
            sheet.write(row, col, f"R{row + 1}" if col == 0 else row * col * 1.5)
    old.save(str(OUT / "old.xls"))
    with open(OUT / "people.csv", "w") as f:
        f.write("Name,City,Born,Note\r\n")
        for i in range(3000):
            f.write(f'"Reader {i}, Esq.",{random.choice(["Venice", "Basel", "Zürich", "København"])},{1450 + i % 90},"Said ""good"" twice"\r\n')
    (OUT / "semicolon.csv").write_bytes("Größe;Preis\r\n3,5;12,90 €\r\n".encode("windows-1252"))
    (OUT / "table.tsv").write_text("a\tb\tc\n1\t2\t3\n")


def slides():
    from pptx import Presentation
    from pptx.chart.data import CategoryChartData
    from pptx.dml.color import RGBColor
    from pptx.enum.chart import XL_CHART_TYPE
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.util import Inches, Pt

    deck = Presentation()
    deck.slide_width, deck.slide_height = Inches(13.333), Inches(7.5)
    slide = deck.slides.add_slide(deck.slide_layouts[0])
    slide.shapes.title.text = "The octavo"
    slide.placeholders[1].text = "Eight leaves from one sheet"
    slide = deck.slides.add_slide(deck.slide_layouts[1])
    slide.shapes.title.text = "How it is folded"
    slide.placeholders[1].text = "Once for a folio\nTwice for a quarto\nThree times for an octavo"
    slide = deck.slides.add_slide(deck.slide_layouts[5])
    slide.shapes.title.text = "Shapes and pictures"
    for i, (shape, color) in enumerate([(MSO_SHAPE.ROUNDED_RECTANGLE, "2F5597"), (MSO_SHAPE.OVAL, "C55A11"), (MSO_SHAPE.RIGHT_ARROW, "548235"), (MSO_SHAPE.CHEVRON, "7F6000")]):
        box = slide.shapes.add_shape(shape, Inches(0.7 + i * 2.4), Inches(1.9), Inches(2), Inches(1.4))
        box.fill.solid()
        box.fill.fore_color.rgb = RGBColor.from_string(color)
        box.text_frame.text = f"Fold {i + 1}"
        box.text_frame.paragraphs[0].font.size = Pt(18)
    data = io.BytesIO()
    photo(900, 560).save(data, "JPEG")
    slide.shapes.add_picture(data, Inches(0.7), Inches(3.8), width=Inches(4.6))
    slide = deck.slides.add_slide(deck.slide_layouts[5])
    slide.shapes.title.text = "Books printed"
    chart = CategoryChartData()
    chart.categories = ["1490s", "1500s", "1510s", "1520s"]
    chart.add_series("Folio", (420, 380, 300, 260))
    chart.add_series("Octavo", (60, 240, 410, 560))
    slide.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.8), Inches(1.7), Inches(7), Inches(5), chart)
    table = slide.shapes.add_table(4, 2, Inches(8.4), Inches(2), Inches(4.2), Inches(2.4)).table
    for r, row in enumerate([("Format", "Pages"), ("Folio", "4"), ("Quarto", "8"), ("Octavo", "16")]):
        for c, text in enumerate(row):
            table.cell(r, c).text = text
    slide = deck.slides.add_slide(deck.slide_layouts[1])
    slide.shapes.title.text = "Other scripts"
    slide.placeholders[1].text = "\n".join(WORLD)
    deck.save(OUT / "slides.pptx")


def open_document():
    from odf import draw, style, table, text
    from odf.opendocument import OpenDocumentPresentation, OpenDocumentSpreadsheet, OpenDocumentText

    doc = OpenDocumentText()
    heading = style.Style(name="Heading 1", family="paragraph")
    heading.addElement(style.TextProperties(fontsize="20pt", fontweight="bold", color="#1f3864"))
    heading.addElement(style.ParagraphProperties(margintop="0.6cm", marginbottom="0.2cm"))
    doc.styles.addElement(heading)
    strong = style.Style(name="Strong", family="text")
    strong.addElement(style.TextProperties(fontweight="bold", color="#b03060"))
    doc.automaticstyles.addElement(strong)
    body = style.Style(name="Body", family="paragraph")
    body.addElement(style.ParagraphProperties(marginbottom="0.3cm", textalign="justify", lineheight="130%"))
    doc.automaticstyles.addElement(body)
    for chapter in range(1, 7):
        doc.text.addElement(text.H(outlinelevel=1, stylename=heading, text=f"Chapter {chapter}"))
        for part in STORY:
            p = text.P(stylename=body)
            p.addElement(text.Span(stylename=strong, text=part.split()[0]))
            p.addText(" " + " ".join(part.split()[1:]))
            doc.text.addElement(p)
        items = text.List()
        for name in ["Paper", "Thread", "Glue"]:
            item = text.ListItem()
            item.addElement(text.P(text=name))
            items.addElement(item)
        doc.text.addElement(items)
    grid = table.Table(name="Formats")
    for row in [("Format", "Pages"), ("Folio", "4"), ("Octavo", "16")]:
        tr = table.TableRow()
        for value in row:
            cell = table.TableCell()
            cell.addElement(text.P(text=value))
            tr.addElement(cell)
        grid.addElement(tr)
    doc.text.addElement(grid)
    data = io.BytesIO()
    photo(600, 400).save(data, "PNG")
    p = text.P()
    frame = draw.Frame(width="10cm", height="6.6cm", anchortype="as-char")
    frame.addElement(draw.Image(href=doc.addPicture("photo.png", "image/png", data.getvalue())))
    p.addElement(frame)
    doc.text.addElement(p)
    for line in WORLD:
        doc.text.addElement(text.P(text=line))
    doc.save(str(OUT / "history.odt"))

    calc = OpenDocumentSpreadsheet()
    grid = table.Table(name="Paper")
    for r in range(20):
        tr = table.TableRow()
        for c in range(5):
            cell = table.TableCell(valuetype="float", value=str(r * c)) if c else table.TableCell(valuetype="string")
            cell.addElement(text.P(text=str(r * c) if c else f"Row {r + 1}"))
            tr.addElement(cell)
        grid.addElement(tr)
    calc.spreadsheet.addElement(grid)
    calc.save(str(OUT / "paper.ods"))

    show = OpenDocumentPresentation()
    layout = style.PageLayout(name="Wide")
    layout.addElement(style.PageLayoutProperties(margin="0cm", pagewidth="28cm", pageheight="15.75cm", printorientation="landscape"))
    show.automaticstyles.addElement(layout)
    master = style.MasterPage(name="Main", pagelayoutname=layout)
    show.masterstyles.addElement(master)
    big = style.Style(name="Big", family="paragraph")
    big.addElement(style.TextProperties(fontsize="36pt", color="#1f3864"))
    show.automaticstyles.addElement(big)
    for i in range(4):
        page = draw.Page(name=f"Slide{i + 1}", masterpagename=master)
        for y, words, par in [("1.2cm", f"Slide {i + 1}: {['Paper', 'Folds', 'Thread', 'Cover'][i]}", big), ("5cm", STORY[i], None)]:
            frame = draw.Frame(width="24cm", height="3cm", x="2cm", y=y)
            box = draw.TextBox()
            box.addElement(text.P(text=words, stylename=par) if par else text.P(text=words))
            frame.addElement(box)
            page.addElement(frame)
        show.presentation.addElement(page)
    show.save(str(OUT / "show.odp"))


def images():
    import pillow_heif, pillow_jxl  # noqa: F401  (registers the JPEG XL plugin)
    from PIL import Image, ImageDraw
    from psd_tools import PSDImage

    pillow_heif.register_heif_opener()
    image = photo()
    for name in ["photo.jpg", "photo.png", "photo.webp", "photo.heic", "photo.avif", "photo.jxl", "photo.tiff", "photo.bmp"]:
        image.save(OUT / name)
    image.resize((256, 256)).save(OUT / "photo.ico")
    pages = [image.resize((800, 600)), image.resize((800, 600)).rotate(180)]
    pages[0].save(OUT / "pages.tif", save_all=True, append_images=pages[1:], compression="tiff_lzw")
    frames = []
    for i in range(12):
        frame = Image.new("RGB", (240, 240), "#e8e8ed")
        ImageDraw.Draw(frame).ellipse((20 + i * 10, 80, 100 + i * 10, 160), fill="#007aff")
        frames.append(frame)
    frames[0].save(OUT / "moving.gif", save_all=True, append_images=frames[1:], duration=80, loop=0)
    PSDImage.frompil(image.resize((800, 600))).save(OUT / "photo.psd")
    image.resize((12000, 9000)).save(OUT / "huge.jpg", quality=80)
    (OUT / "drawing.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="#fdf6e3"/>'
        '<circle cx="200" cy="150" r="90" fill="#007aff"/><path d="M200 60 L290 150 L200 240 L110 150Z" fill="#fff" opacity=".6"/>'
        '<text x="200" y="285" text-anchor="middle" font-family="serif" font-size="20">Octavo</text>'
        '<script>document.documentElement.remove()</script></svg>'
    )


def texts():
    (OUT / "notes.txt").write_text("\n\n".join(STORY + WORLD))
    (OUT / "latin1.txt").write_bytes("Déjà vu à Zürich, garçon.\n".encode("latin-1") * 10)
    (OUT / "utf16.txt").write_bytes("\n".join(WORLD).encode("utf-16"))
    (OUT / "empty.txt").write_bytes(b"")
    (OUT / "readme.md").write_text(
        "---\nlayout: post\n---\n# Folding paper\n\nAn **octavo** is folded *three* times. See [the notes](https://example.com).\n\n"
        "## What you need\n\n- [x] Paper\n- [ ] Thread\n\n1. Fold\n2. Fold again\n\n> Measure twice.\n\n"
        "| Format | Pages |\n| --- | ---: |\n| Folio | 4 |\n| Octavo | 16 |\n\n```python\ndef pages(folds):\n    # Each fold doubles the leaves\n    return 2 ** (folds + 1)\n```\n\n"
        "### A trap\n\n<script>document.body.innerHTML = 'scripts ran'</script><img src=\"https://example.com/track.png\" alt=\"tracker\" onerror=\"alert(1)\">\n\n" + "\n\n".join(STORY)
    )
    (OUT / "page.html").write_text(
        "<!doctype html><title>A web page</title><style>body{background:red}</style><h1>A web page</h1><p>With a <a href='https://example.com'>link</a>.</p>"
        "<script>document.body.innerHTML='scripts ran'</script><h2>Second part</h2>" + "".join(f"<p>{s}</p>" for s in STORY)
    )
    (OUT / "data.json").write_text(json.dumps({"formats": [{"name": n, "folds": f, "pages": 2 ** (f + 1), "common": f > 1} for n, f in [("folio", 1), ("quarto", 2), ("octavo", 3)]], "note": None}))
    (OUT / "config.xml").write_text('<?xml version="1.0"?>\n<library>\n  <!-- one shelf -->\n  <book format="octavo" pages="16">Bembo</book>\n</library>\n')
    (OUT / "fold.py").write_text('"""Count the pages you get."""\n\n\ndef pages(folds: int) -> int:\n    # Every fold doubles the number of leaves,\n    # and every leaf has two sides.\n    return 2 ** (folds + 1)\n\n\nfor name, folds in {"folio": 1, "quarto": 2, "octavo": 3}.items():\n    print(f"{name:8} {pages(folds):3} pages")\n')
    (OUT / "long.log").write_text("".join(f"2026-12-{1 + i % 28:02} 08:{i % 60:02} worker {i} folded sheet {i * 7}\n" for i in range(120000)))
    (OUT / "letter.rtf").write_text(
        r"{\rtf1\ansi\deff0{\fonttbl{\f0 Times New Roman;}{\f1 Arial;}}{\colortbl;\red176\green48\blue96;}"
        r"\f1\fs36 A letter in RTF\par\f0\fs24\par It has {\b bold}, {\i italic} and {\cf1 coloured} words.\par\par " + r"\par\par ".join(STORY) + r"\par Caf\'e9 \u1055?\u1088?\u1080?\u1074?\u1077?\u1090?\par}"
    )
    (OUT / "mystery.qqq").write_bytes(bytes(range(256)) * 40)


def books():
    from PIL import Image

    chapters = [("Folding", STORY), ("Sewing", STORY[::-1]), ("Scripts", WORLD)]
    with zipfile.ZipFile(OUT / "book.epub", "w") as z:
        z.writestr("mimetype", "application/epub+zip")
        z.writestr("META-INF/container.xml", '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
        items = "".join(f'<item id="c{i}" href="c{i}.xhtml" media-type="application/xhtml+xml"/>' for i in range(len(chapters)))
        spine = "".join(f'<itemref idref="c{i}"/>' for i in range(len(chapters)))
        z.writestr("OEBPS/book.opf", f'<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">octavo-test</dc:identifier><dc:title>The Pocket Book</dc:title><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>{items}</manifest><spine>{spine}</spine></package>')
        nav = "".join(f'<li><a href="c{i}.xhtml">{name}</a></li>' for i, (name, _) in enumerate(chapters))
        z.writestr("OEBPS/nav.xhtml", f'<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>{nav}</ol></nav></body></html>')
        for i, (name, paragraphs) in enumerate(chapters):
            body = "".join(f"<p>{p}</p>" for p in paragraphs * (6 if i < 2 else 1))
            z.writestr(f"OEBPS/c{i}.xhtml", f'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>{name}</title><script>parent.document.body.innerHTML="scripts ran"</script></head><body><h1>{name}</h1>{body}</body></html>')
    with zipfile.ZipFile(OUT / "comic.cbz", "w") as z:
        for i in range(1, 13):
            data = io.BytesIO()
            photo(600, 900).rotate(i * 3, fillcolor="white").save(data, "JPEG")
            z.writestr(f"page{i}.jpg", data.getvalue())


def archives():
    with zipfile.ZipFile(OUT / "bundle.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for name in ["octavo.pdf", "history.docx", "photo.jpg", "readme.md"]:
            z.write(OUT / name, f"Papers/{name}")
        z.writestr("Papers/Deep/er/still/note.txt", "Found me.")
        z.writestr("Übersicht – 日本語.txt", "Names keep their letters.")
        # Hostile names: these must stay inside the app's own folder, or be refused.
        z.writestr("../../escape.txt", "I should not leave the archive.")
        z.writestr("/absolute.txt", "Nor should I.")
    with zipfile.ZipFile(OUT / "bomb.zip", "w", zipfile.ZIP_DEFLATED) as z:
        with z.open("zeros.txt", "w", force_zip64=True) as f:
            for _ in range(2048):
                f.write(bytes(1 << 20))
    with tarfile.open(OUT / "bundle.tar.gz", "w:gz") as t:
        t.add(OUT / "readme.md", "docs/readme.md")
        t.add(OUT / "photo.jpg", "photo.jpg")
    with tarfile.open(OUT / "bundle.tar.xz", "w:xz") as t:
        t.add(OUT / "readme.md", "docs/readme.md")
    import py7zr

    with py7zr.SevenZipFile(OUT / "bundle.7z", "w") as z:
        z.write(OUT / "readme.md", "docs/readme.md")
        z.write(OUT / "photo.jpg", "photo.jpg")
    data = (OUT / "bundle.zip").read_bytes()
    (OUT / "damaged.zip").write_bytes(data[: len(data) // 2])
    docx = (OUT / "history.docx").read_bytes()
    (OUT / "damaged.docx").write_bytes(docx[: len(docx) // 2])
    # Word asks for a password before changing this one.
    with zipfile.ZipFile(OUT / "history.docx") as plain, zipfile.ZipFile(OUT / "protected.docx", "w", zipfile.ZIP_DEFLATED) as guarded:
        for part in plain.namelist():
            text = plain.read(part)
            if part == "word/settings.xml":
                at = text.index(b">", text.index(b"<w:settings")) + 1
                text = text[:at] + b'<w:documentProtection w:edit="readOnly" w:enforcement="1"/>' + text[at:]
            guarded.writestr(part, text)
    (OUT / "damaged.xlsx").write_bytes(bytes(5000))


def others():
    (OUT / "mail.eml").write_text(
        "From: Aldus <aldus@example.com>\nTo: Erasmus <erasmus@example.com>\nDate: Wed, 23 Dec 2026 09:30:00 +0100\n"
        "Subject: =?utf-8?q?The_new_octavo_=E2=80=93_proofs?=\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary=b\n\n"
        '--b\nContent-Type: text/html; charset=utf-8\n\n<p>Dear Erasmus,</p><p>The proofs are ready. <a href="https://example.com">See them here.</a></p>'
        '<img src="https://example.com/pixel.gif" alt=""><script>document.body.innerHTML="scripts ran"</script>\n'
        '--b\nContent-Type: text/plain; name="proofs.txt"\nContent-Disposition: attachment; filename="proofs.txt"\n\nPage one\n--b--\n'
    )
    (OUT / "fair.ics").write_text(
        "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:1\nSUMMARY:Book fair\nDTSTART:20270315T083000Z\nDTEND:20270315T160000Z\nLOCATION:Hall 4\\, Frankfurt\nDESCRIPTION:Bring samples.\\nWear good shoes.\nRRULE:FREQ=YEARLY;COUNT=3\nEND:VEVENT\n"
        "BEGIN:VEVENT\nUID:2\nSUMMARY:Paper delivery\nDTSTART;VALUE=DATE:20270201\nEND:VEVENT\nEND:VCALENDAR\n"
    )
    (OUT / "people.vcf").write_text(
        "BEGIN:VCARD\nVERSION:3.0\nFN:Aldus Manutius\nORG:Aldine Press\nURL:https://example.com/press\nTITLE:Printer\nTEL;TYPE=CELL:+39 041 000 000\nEMAIL;TYPE=WORK:aldus@example.com\nADR;TYPE=WORK:;;Campo San Agostin;Venice;;30125;Italy\nEND:VCARD\n"
        "BEGIN:VCARD\nVERSION:3.0\nFN:Francesco Griffo\nTITLE:Punchcutter\nEND:VCARD\n"
    )
    path = OUT / "library.sqlite"
    path.unlink(missing_ok=True)
    db = sqlite3.connect(path)
    db.execute("create table books (id integer primary key, title text, year int, cover blob)")
    db.executemany("insert into books (title, year, cover) values (?, ?, ?)", [(f"Book {i}", 1500 + i % 80, bytes(12)) for i in range(400)])
    db.execute("create table readers (name text)")
    db.commit()
    db.close()
    with wave.open(str(OUT / "tone.wav"), "wb") as w:
        w.setparams((1, 2, 22050, 0, "NONE", ""))
        w.writeframes(b"".join(struct.pack("<h", int(9000 * math.sin(i * (0.06 + i / 4e6)))) for i in range(22050 * 8)))
    import imageio_ffmpeg

    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=6", "-i", OUT / "tone.wav",
                    "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-movflags", "+faststart", OUT / "clip.mp4"], check=True)
    # LibreOffice made these from history.docx and slides.pptx. No Python library writes them.
    for made in (Path(__file__).parent / "made").iterdir():
        shutil.copy(made, OUT)
    (OUT / "font.ttf").write_bytes((Path(__file__).parent.parent / "android/app/src/main/res/font/google_sans_flex.ttf").read_bytes())


def links():
    """One file of each kind with a link to the web, a link to a place far below, and one that leads nowhere."""
    from docx import Document
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.opc.constants import RELATIONSHIP_TYPE
    from odf import draw, style, table as sheet, text
    from odf.opendocument import OpenDocumentPresentation, OpenDocumentSpreadsheet, OpenDocumentText
    from pptx import Presentation
    from pptx.util import Inches
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas
    import openpyxl
    from openpyxl.worksheet.hyperlink import Hyperlink

    web, far = "https://example.com/paper?a=1&b=2", "The far place"
    filler = STORY * 8

    doc = Document()
    def link(words, **how):
        node = OxmlElement("w:hyperlink")
        for key, value in how.items():
            node.set(qn("r:id") if key == "id" else qn(f"w:{key}"), value)
        run = doc.add_paragraph().add_run(words)
        run._r.addprevious(node)
        node.append(run._r)
    def field(instruction, words):
        par = doc.add_paragraph()
        for kind in ["begin", None, "separate"]:
            run = par.add_run()
            part = OxmlElement("w:fldChar" if kind else "w:instrText")
            if kind:
                part.set(qn("w:fldCharType"), kind)
            else:
                part.text = instruction
            run._r.append(part)
        par.add_run(words)
        end = OxmlElement("w:fldChar")
        end.set(qn("w:fldCharType"), "end")
        par.add_run()._r.append(end)
    def bookmark(par, name):
        for i, kind in enumerate(["w:bookmarkStart", "w:bookmarkEnd"]):
            mark = OxmlElement(kind)
            mark.set(qn("w:id"), "7")
            if not i:
                mark.set(qn("w:name"), name)
            par._p.append(mark)
    link("Web link", id=doc.part.relate_to(web, RELATIONSHIP_TYPE.HYPERLINK, is_external=True))
    link("Jump link", anchor="_Toc42")
    link("Lost link", anchor="_nowhere")
    link("File link", id=doc.part.relate_to("other.docx", RELATIONSHIP_TYPE.HYPERLINK, is_external=True))
    field(f' HYPERLINK "{web}" ', "Web field")
    field(' HYPERLINK \\l "_Toc42" ', "Jump field")
    field(" REF _Toc42 \\h ", "Reference")
    for part in filler:
        doc.add_paragraph(part)
    bookmark(doc.add_heading(far, 1), "_Toc42")
    # Enough below the heading for it to reach the top of the screen.
    for part in filler:
        doc.add_paragraph(part)
    doc.save(OUT / "links.docx")

    book = openpyxl.Workbook()
    ws = book.active
    ws.title = "Start"
    other = book.create_sheet("Far sheet")
    other["C80"] = far
    ws["A1"], ws["A2"], ws["A3"], ws["A4"] = "Web link", "Jump link", "Name link", web
    ws["A1"].hyperlink = web
    ws["A2"].hyperlink = Hyperlink(ref="A2", location="'Far sheet'!C80")
    ws["A3"].hyperlink = Hyperlink(ref="A3", location="far")
    book.defined_names["far"] = openpyxl.workbook.defined_name.DefinedName("far", attr_text="'Far sheet'!$C$80")
    book.save(OUT / "links.xlsx")

    deck = Presentation()
    first = deck.slides.add_slide(deck.slide_layouts[5])
    first.shapes.title.text = "Links"
    rest = [deck.slides.add_slide(deck.slide_layouts[5]) for _ in range(5)]
    for i, slide in enumerate(rest):
        slide.shapes.title.text = far if i == 4 else f"Slide {i + 2}"
    for i, words in enumerate(["Web link", "Jump link", "Web shape", "Mail link"]):
        box = first.shapes.add_shape(1, Inches(1), Inches(2 + i * 1.2), Inches(4), Inches(1))
        box.text_frame.text = words
        if words == "Jump link":
            box.click_action.target_slide = rest[4]
        elif words == "Web shape":
            box.click_action.hyperlink.address = web
        else:
            box.text_frame.paragraphs[0].runs[0].hyperlink.address = web if words == "Web link" else "mailto:aldus@example.com"
    deck.save(OUT / "links.pptx")

    writer = OpenDocumentText()
    for words, href in [("Web link", web), ("Jump link", "#mark"), ("Heading link", f"#1.{far}|outline")]:
        par = text.P()
        par.addElement(text.A(href=href, text=words))
        writer.text.addElement(par)
    par = text.P(text="With a note")
    note = text.Note(noteclass="footnote")
    note.addElement(text.NoteCitation(text="1"))
    body = text.NoteBody()
    body.addElement(text.P(text="Said in the margin"))
    note.addElement(body)
    par.addElement(note)
    writer.text.addElement(par)
    for part in filler:
        writer.text.addElement(text.P(text=part))
    heading = text.H(outlinelevel=1)
    heading.addElement(text.BookmarkStart(name="mark"))
    heading.addText(far)
    heading.addElement(text.BookmarkEnd(name="mark"))
    writer.text.addElement(heading)
    writer.save(str(OUT / "links.odt"))

    calc = OpenDocumentSpreadsheet()
    for name, words, href in [("Start", "Jump link", "#Far.A1"), ("Far", far, None)]:
        grid = sheet.Table(name=name)
        row, cell, par = sheet.TableRow(), sheet.TableCell(valuetype="string"), text.P()
        par.addElement(text.A(href=href, text=words)) if href else par.addText(words)
        cell.addElement(par)
        row.addElement(cell)
        grid.addElement(row)
        calc.spreadsheet.addElement(grid)
    calc.save(str(OUT / "links.ods"))

    show = OpenDocumentPresentation()
    layout = style.PageLayout(name="Wide")
    layout.addElement(style.PageLayoutProperties(margin="0cm", pagewidth="28cm", pageheight="15.75cm", printorientation="landscape"))
    show.automaticstyles.addElement(layout)
    master = style.MasterPage(name="Main", pagelayoutname=layout)
    show.masterstyles.addElement(master)
    for i in range(6):
        page = draw.Page(name=f"page{i + 1}", masterpagename=master)
        for j, (words, href) in enumerate([("Web link", web), ("Jump link", "#page6")] if not i else [(far if i == 5 else f"Slide {i + 1}", None)]):
            frame = draw.Frame(width="12cm", height="3cm", x="2cm", y=f"{2 + j * 5}cm")
            box = draw.TextBox()
            box.addElement(text.P(text=words))
            frame.addElement(box)
            if href:
                around = draw.A(href=href)
                around.addElement(frame)
                frame = around
            page.addElement(frame)
        show.presentation.addElement(page)
    show.save(str(OUT / "links.odp"))

    long = "\n\n".join(filler)
    (OUT / "links.md").write_text(f"# Links\n\n[Web link]({web})\n\n[Jump link](#the-far-place)\n\n[Second one](#the-far-place-1)\n\n[File link](chapter2.md)\n\n[Broken name](#100%)\n\n{long}\n\n## {far}\n\n{long}\n\n## {far}\n\nThe second of two\n")
    # "links" and "images" are also names the browser uses itself.
    page = "".join(f"<p>{part}</p>" for part in filler)
    (OUT / "links.html").write_text(f"<!doctype html><title>Links</title><p><a href='{web}'>Web link</a><p><a href='#links'>Jump link</a><p><a href='#old'>Old link</a><p><a href='javascript:document.body.innerHTML=1'>Script link</a>{page}<a name=old></a><h2 id=links>{far}</h2>{page}")
    (OUT / "links.txt").write_text(f"See {web}. Or www.example.com/folds (and ask aldus@example.com).\n")
    (OUT / "links.eml").write_text(f"From: Aldus <aldus@example.com>\nTo: erasmus@example.com\nSubject: Links\nMIME-Version: 1.0\nContent-Type: text/plain; charset=utf-8\n\nSee {web}\n")
    body = "".join(rf"{part}\par " for part in filler)
    (OUT / "links.rtf").write_text(rf'{{\rtf1\ansi\deff0{{\fonttbl{{\f0 Times New Roman;}}}}\f0\fs24 {{\field{{\*\fldinst HYPERLINK "{web}"}}{{\fldrslt Web link}}}}\par {{\field{{\*\fldinst HYPERLINK \\l "mark"}}{{\fldrslt Jump link}}}}\par {body}{{\*\bkmkstart mark}}{far}{{\*\bkmkend mark}}\par}}')

    with zipfile.ZipFile(OUT / "links.epub", "w") as z:
        z.writestr("mimetype", "application/epub+zip")
        z.writestr("META-INF/container.xml", '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
        z.writestr("book.opf", '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">links</dc:identifier><dc:title>Links</dc:title><dc:language>en</dc:language></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>')
        head = '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>x</title></head><body>'
        z.writestr("a.xhtml", f'{head}<p><a href="{web.replace("&", "&amp;")}">Web link</a></p><p><a href="b.xhtml#far">Jump link</a></p><p>Words<a epub:type="noteref" href="#n1">1</a></p>{page}<aside epub:type="footnote" id="n1"><p>Said in the margin</p></aside></body></html>')
        z.writestr("b.xhtml", f'{head}{page}<h1 id="far">{far}</h1></body></html>')

    c = canvas.Canvas(str(OUT / "links.pdf"), pagesize=A4)
    c.setFont("Helvetica", 30)
    # Big enough to hit in the middle of each half of the page.
    c.drawString(200, 630, "Web link")
    c.linkURL(web, (60, 480, 535, 780))
    c.drawString(200, 210, "Jump link")
    c.linkAbsolute("", "far", (60, 60, 535, 360))
    for i in range(2, 10):
        c.showPage()
        c.drawString(72, 700, f"Page {i}")
    c.bookmarkPage("far")
    c.drawString(72, 600, far)
    c.save()


def remote():
    """Files that ask for things from the internet. The Android test listens at this address and must hear nothing."""
    import docx, pikepdf
    from docx.opc.constants import RELATIONSHIP_TYPE
    from pptx import Presentation
    from pptx.util import Inches
    from reportlab.pdfgen import canvas

    at = lambda name, scheme="http": f"{scheme}://127.0.0.1:8917/{name}"
    css = f"@import url({at('import.css')}); @font-face {{ font-family: Far; src: url({at('font.woff2')}) }} body {{ font-family: Far; background: url({at('back.png')}) }}"
    page = (
        f'<img src="{at("a.png")}"><img src="{at("b.png", "https")}"><img srcset="{at("c.png")} 2x"><picture><source srcset="{at("d.webp")}"><img></picture>'
        f'<video src="{at("film.mp4")}" poster="{at("poster.png")}" autoplay></video><audio src="{at("sound.mp3")}" autoplay></audio><video><source src="{at("e.mp4")}"><track src="{at("words.vtt")}"></video>'
        f'<iframe src="{at("frame.html")}"></iframe><object data="{at("object.svg")}"></object><embed src="{at("embed.svg")}"><input type="image" src="{at("button.png")}">'
        f'<table background="{at("table.png")}"><tr><td style="background: url({at("cell.png")})">Cell</td></tr></table>'
        f'<svg width="9" height="9"><image href="{at("inner.png")}" width="9" height="9"/><use href="{at("use.svg")}#a"/></svg><p>Nothing from outside</p>'
    )
    head = f'<title>Remote</title><meta http-equiv="refresh" content="1;url={at("moved.html")}"><link rel="stylesheet" href="{at("style.css")}"><link rel="preload" as="image" href="{at("early.png")}"><link rel="icon" href="{at("icon.png")}"><base href="{at("")}"><style>{css}</style><script src="{at("script.js")}"></script>'
    (OUT / "remote.html").write_text(f"<!doctype html><head>{head}</head><body>{page}</body>")
    (OUT / "remote.md").write_text(f"# Remote\n\n![picture]({at('md.png')})\n\n{page}\n")
    (OUT / "remote.eml").write_text(f"From: Aldus <aldus@example.com>\nTo: erasmus@example.com\nSubject: Remote\nMIME-Version: 1.0\nContent-Type: text/html; charset=utf-8\n\n<html><head>{head}</head><body>{page}</body></html>\n")
    (OUT / "remote.svg").write_text(f'<?xml-stylesheet href="{at("sheet.css")}" type="text/css"?><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="300" height="300"><style>{css}</style><rect width="200" height="200" fill="teal"/><image xlink:href="{at("svg.png")}" width="99" height="99"/></svg>')
    with zipfile.ZipFile(OUT / "remote.epub", "w") as z:
        z.writestr("mimetype", "application/epub+zip", zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
        z.writestr("book.opf", '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">remote</dc:identifier><dc:title>Remote</dc:title><dc:language>en</dc:language></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>')
        z.writestr("a.xhtml", f'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Remote</title><link rel="stylesheet" href="{at("book.css")}"/><style>{css}</style></head><body><p>Nothing from outside</p><img src="{at("book.png")}"/><video src="{at("book.mp4")}" autoplay="autoplay"></video><iframe src="{at("book.html")}"></iframe></body></html>')

    # Pictures that Office files only point to.
    def point_outside(part, picture):
        blip = picture.xpath(".//a:blip")[0]
        link = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
        del blip.attrib[link + "embed"]
        blip.set(link + "link", part.relate_to(at("office.png"), RELATIONSHIP_TYPE.IMAGE, is_external=True))
    dot = io.BytesIO()
    photo(40, 30).save(dot, "PNG")
    doc = docx.Document()
    doc.add_paragraph("Nothing from outside")
    dot.seek(0)
    point_outside(doc.part, doc.add_picture(dot)._inline)
    doc.save(OUT / "remote.docx")
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[5])
    slide.shapes.title.text = "Nothing from outside"
    dot.seek(0)
    point_outside(slide.part, slide.shapes.add_picture(dot, Inches(1), Inches(2), Inches(3))._element)
    deck.save(OUT / "remote.pptx")
    (OUT / "remote.rtf").write_text(rf'{{\rtf1\ansi{{\fonttbl{{\f0 Times New Roman;}}}}\f0\fs24 Nothing from outside\par {{\field{{\*\fldinst INCLUDEPICTURE "{at("rtf.png")}" \\d}}{{\fldrslt picture}}}}\par}}')
    names = "".join(f' xmlns:{k}="urn:oasis:names:tc:opendocument:xmlns:{v}:1.0"' for k, v in {"office": "office", "text": "text", "draw": "drawing", "svg": "svg-compatible"}.items()) + ' xmlns:xlink="http://www.w3.org/1999/xlink"'
    with zipfile.ZipFile(OUT / "remote.odt", "w") as z:
        z.writestr("mimetype", "application/vnd.oasis.opendocument.text", zipfile.ZIP_STORED)
        z.writestr("META-INF/manifest.xml", '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>')
        z.writestr("content.xml", f'<?xml version="1.0"?><!DOCTYPE office:document-content SYSTEM "{at("x.dtd")}"><office:document-content{names}><office:body><office:text><text:p>Nothing from outside</text:p><text:p><draw:frame svg:width="3cm" svg:height="3cm"><draw:image xlink:href="{at("odt.png")}"/></draw:frame></text:p></office:text></office:body></office:document-content>')

    # A PDF that opens an address by itself, and keeps a picture's data somewhere else.
    path = OUT / "remote.pdf"
    c = canvas.Canvas(str(path))
    c.drawString(72, 700, "Nothing from outside")
    c.save()
    with pikepdf.open(path, allow_overwriting_input=True) as pdf:
        pdf.Root.OpenAction = pikepdf.Dictionary(S=pikepdf.Name.URI, URI=at("open.html"))
        image = pdf.make_stream(b"", Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Image, Width=9, Height=9, ColorSpace=pikepdf.Name.DeviceGray, BitsPerComponent=8, F=pikepdf.Dictionary(FS=pikepdf.Name.URL, F=at("pdf.png")))
        pdf.pages[0].Resources.XObject = pikepdf.Dictionary(Far=pdf.make_indirect(image))
        pdf.pages[0].contents_add(b"q 99 0 0 99 72 500 cm /Far Do Q")
        pdf.save(path)


def locked_office():
    from msoffcrypto.format.ooxml import OOXMLFile

    for name in ["history.docx", "budget.xlsx"]:
        with open(OUT / name, "rb") as src, open(OUT / f"locked{Path(name).suffix}", "wb") as dst:
            OOXMLFile(src).encrypt("octavo", dst)

    # Office 2007 locked files in an older way, which the library reads but doesn't write.
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    from hashlib import sha1
    from msoffcrypto.method.container.ecma376_encrypted import ECMA376Encrypted

    salt, secret = random.randbytes(16), random.randbytes(16)
    spun = sha1(salt + "octavo".encode("utf-16-le")).digest()
    for i in range(50000):
        spun = sha1(struct.pack("<I", i) + spun).digest()
    last = sha1(spun + bytes(4)).digest().ljust(64, b"\0")
    key = sha1(bytes(b ^ 0x36 for b in last)).digest()[:16]

    def lock(data):
        cipher = Cipher(algorithms.AES(key), modes.ECB()).encryptor()
        return cipher.update(data + bytes(-len(data) % 16)) + cipher.finalize()

    header = struct.pack("<8I", 0x24, 0, 0x660E, 0x8004, 128, 0x18, 0, 0) + "Microsoft Enhanced RSA and AES Cryptographic Provider\0".encode("utf-16-le")
    info = struct.pack("<HHII", 3, 2, 0x24, len(header)) + header + struct.pack("<I", 16) + salt + lock(secret) + struct.pack("<I", 20) + lock(sha1(secret).digest())
    plain = (OUT / "slides.pptx").read_bytes()
    with open(OUT / "locked-2007.pptx", "wb") as dst:
        ECMA376Encrypted(struct.pack("<Q", len(plain)) + lock(plain), info).write_to(dst)
    with open(OUT / "locked-2007.pptx", "rb") as made:
        file, back = OOXMLFile(made), io.BytesIO()
        file.load_key("octavo", verify_password=True)
        file.decrypt(back)
        assert back.getvalue() == plain


if __name__ == "__main__":
    # The second group packs files made by the first.
    with ProcessPoolExecutor(3) as pool:
        for group in [[word, images, pdfs, sheets, slides, open_document, texts, books, links, remote], [archives, others, locked_office]]:
            for job in [pool.submit(make) for make in group]:
                job.result()
    print(f"{len(list(OUT.iterdir()))} files, {sum(f.stat().st_size for f in OUT.iterdir()) / 1e6:.0f} MB in {OUT}")
