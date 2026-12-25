// Reads modern Excel workbooks: values, number formats, styles, merges, frozen panes and pictures.
// Cells are found by scanning the text rather than building a tree, so big sheets open quickly,
// and each cell remembers where it is in the file, so an edit can replace just that cell.
import { SSF } from "xlsx";
import { OpenError, el } from "../view";
import { Calculator, CellError, Unknown, type Value } from "./formula";
import { conditional } from "./conditional";
import { type Cell, type CellStyle, type Merge, type Picture, type Table, colName, parseRef } from "./table";
import { unescape } from "./wordEdit";
import { Zip, attr, child, children, descendants, parseXml, relations } from "./zip";

const MAX_CELLS = 1_500_000;
const ICONS = "Some cells have small icons that are not shown.";
const INDEXED = "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333".split(" ");

type Raw = { style: number; type: string; value: string; formula?: string; /** Which shared formula this cell uses, when it isn't the one holding it. */ shares?: string; /** Part of a formula that fills several cells, so it can only be changed as a whole. */ fixed?: boolean };
type Cells = ReturnType<typeof readCells>;
type Format = { style?: CellStyle; format: string | number };

/** A change that would harm the file, with the reason in words for the person. */
export class Refused extends Error {}

export class Workbook {
  readonly sheets: { name: string; part: string; hidden: boolean }[] = [];
  readonly notes: string[] = [];
  readonly zip: Zip;
  private shared: string[] = [];
  private formats: Format[] = [];
  private ruleStyles: CellStyle[] = [];
  private theme: string[] = [];
  private date1904 = false;
  private workbookPart: string;
  private changed = new Map<string, string | null>();
  private stylesPart = "";
  private cells = new Map<number, Cells>();
  private results = new Map<string, Value | undefined>();
  /** Formulas being worked out right now, and whether one of them led back to itself. */
  private running = new Set<string>();
  private looped = false;
  readonly names = new Map<string, string>();
  private calculator = new Calculator({
    sheet: (name) => this.sheets.findIndex((sheet) => sheet.name.toLowerCase() === name.toLowerCase()),
    cell: (sheet, row, col) => this.valueOf(sheet, row, col),
    extent: (sheet) => ({ row: this.read(sheet).maxRow, col: this.read(sheet).maxCol }),
    name: (name) => this.names.get(name.toLowerCase()),
    date1904: () => this.date1904,
  });

  constructor(bytes: Uint8Array) {
    this.zip = new Zip(bytes);
    const root = [...relations(this.zip, "").values()].find((rel) => rel.type.endsWith("/officeDocument"));
    this.workbookPart = root?.target ?? "xl/workbook.xml";
    const book = this.zip.xml(this.workbookPart);
    if (!book) throw new OpenError("damaged", "This isn't an Excel file, although its name says so.");
    this.date1904 = /^(1|true)$/.test(attr(child(book, "workbookPr"), "date1904") ?? "");
    const rels = relations(this.zip, this.workbookPart);
    const partOf = (type: string) => [...rels.values()].find((rel) => rel.type.endsWith(type))?.target ?? "";
    this.theme = readTheme(this.zip.xml(partOf("/theme")));
    this.shared = readShared(this.zip.text(partOf("/sharedStrings")));
    this.stylesPart = partOf("/styles");
    this.readStyles(this.zip.xml(this.stylesPart));
    for (const sheet of children(child(book, "sheets"), "sheet")) {
      const rel = rels.get(sheet.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? attr(sheet, "id") ?? "");
      if (rel?.type.endsWith("/worksheet")) this.sheets.push({ name: attr(sheet, "name") ?? "Sheet", part: rel.target, hidden: (attr(sheet, "state") ?? "visible") !== "visible" });
    }
    for (const name of descendants(book, "definedName")) if (attr(name, "localSheetId") === undefined) this.names.set((attr(name, "name") ?? "").toLowerCase(), name.textContent ?? "");
    if (!this.sheets.length) throw new OpenError("empty", "This workbook has no sheets.");
    if (this.zip.has("xl/vbaProject.bin")) this.notes.push("This workbook contains macros. Octavo never runs them.");
    if ([...this.zip.entries.keys()].some((name) => name.startsWith("xl/pivotTables/"))) this.notes.push("Pivot tables show their last saved values.");
  }

  get signed() {
    return this.zip.has("_xmlsignatures/origin.sigs");
  }

  private source(part: string) {
    const text = this.changed.get(part) ?? this.zip.text(part);
    if (text === undefined) throw new OpenError("damaged", "A sheet is missing from this workbook.");
    return text;
  }

  private read(index: number): Cells {
    let cells = this.cells.get(index);
    if (!cells) this.cells.set(index, (cells = readCells(this.source(this.sheets[index]!.part))));
    return cells;
  }

  /** What a cell holds, for formulas. */
  private valueOf(sheet: number, row: number, col: number): Value {
    const cell = this.read(sheet).rows.get(row)?.get(col);
    if (!cell) return null;
    if (cell.formula && (this.changed.size || cell.value === "")) {
      const result = this.calculate(sheet, row, col);
      if (result !== undefined) return result;
      // Counting an unknown result as nothing would make every total that uses it wrong.
      if (cell.type === "n" && cell.value === "") throw new Unknown(cell.formula);
    }
    return saved(cell, this.shared);
  }

  /** The result of a formula, or nothing when it uses something the calculator doesn't know. */
  private calculate(sheet: number, row: number, col: number): Value | undefined {
    const key = `${sheet}:${row}:${col}`;
    if (this.running.has(key)) this.looped = true;
    if (this.results.has(key)) return this.results.get(key);
    // A formula that leads back to itself finds this and falls back to its saved value.
    this.results.set(key, undefined);
    this.running.add(key);
    const { rows, sharers } = this.read(sheet);
    const cell = rows.get(row)!.get(col)!;
    const holder = cell.shares === undefined ? undefined : sharers.get(cell.shares);
    let result: Value | undefined;
    try {
      if (cell.shares === undefined) result = this.calculator.evaluate(cell.formula!, sheet);
      else if (holder) result = this.calculator.evaluate(holder.formula, sheet, { row: row - holder.row, col: col - holder.col });
    } catch {
      // Unknown functions, and chains of formulas too long to follow.
    }
    this.running.delete(key);
    this.results.set(key, result);
    return result;
  }

  /** A cell as it appears, with its formula worked out if need be. */
  private shown(sheet: number, cell: Raw, row: number, col: number): Cell {
    const result = cell.formula && (this.changed.size || cell.value === "") ? this.calculate(sheet, row, col) : undefined;
    return this.display(result === undefined ? cell : { ...cell, ...written(result) });
  }

  table(index: number): Table {
    const { name, part } = this.sheets[index]!;
    const xml = this.source(part);
    const dataStart = xml.search(/<(\w+:)?sheetData[\s/>]/);
    const dataEnd = Math.max(xml.lastIndexOf("</sheetData>"), xml.lastIndexOf(":sheetData>"));
    // Everything except the cells is small, so it can go through the normal parser.
    const around = parseXml(dataStart < 0 ? xml : xml.slice(0, dataStart) + (dataEnd > dataStart ? xml.slice(xml.indexOf(">", dataEnd) + 1) : xml.slice(xml.indexOf(">", dataStart) + 1)));
    const { rows, heights, maxCol, cut } = this.read(index);
    if (cut && !this.notes.includes(cut)) this.notes.push(cut);

    const format = child(around, "sheetFormatPr");
    const defaultHeight = (Number(attr(format, "defaultRowHeight")) || 15) * (4 / 3);
    const width = (chars: number) => Math.round(chars * 7 + 5);
    const defaultWidth = width(Number(attr(format, "defaultColWidth")) || (Number(attr(format, "baseColWidth")) || 8) + 0.43);
    const widths: number[] = [];
    const colStyles: number[] = [];
    for (const col of children(child(around, "cols"), "col")) {
      const from = Number(attr(col, "min")) - 1;
      const to = Math.min(Number(attr(col, "max")) - 1, 16383);
      const size = attr(col, "hidden") === "1" ? 0 : attr(col, "width") ? width(Number(attr(col, "width"))) : defaultWidth;
      for (let i = from; i <= to && i < 1024; i++) {
        widths[i] = size;
        colStyles[i] = Number(attr(col, "style") ?? 0);
      }
    }
    const merges: Merge[] = descendants(around, "mergeCell").map((node) => readArea(attr(node, "ref") ?? "A1"));
    const view = descendants(around, "sheetView")[0];
    const pane = child(view, "pane");
    const frozen = attr(pane, "state")?.startsWith("frozen");
    const rels = relations(this.zip, part);
    const links = new Map(
      descendants(around, "hyperlink").flatMap((node) => {
        const place = attr(node, "location");
        const target = rels.get(attr(node, "id") ?? "")?.target ?? (place && `#${place}`);
        const [from, to = from] = (attr(node, "ref") ?? "A1").split(":").map((ref) => parseRef(ref));
        if (!target) return [];
        // One link can cover a block of cells.
        const cells: [string, string][] = [];
        for (let row = from!.row; row <= to!.row && cells.length < 10_000; row++) for (let col = from!.col; col <= to!.col && cells.length < 10_000; col++) cells.push([colName(col) + (row + 1), target]);
        return cells;
      }),
    );
    // Columns nobody set a width for grow until their numbers fit, rather than show #####.
    for (const [row, line] of [...rows].slice(0, 200)) {
      for (const [col, cell] of line) {
        if (colStyles[col] !== undefined || col >= 1024) continue;
        const { text, numeric } = this.shown(index, cell, row, col);
        if (numeric) widths[col] = Math.min(240, Math.max(widths[col] ?? defaultWidth, width(text.length + 1)));
      }
    }
    const colWidth = (col: number) => widths[col] ?? defaultWidth;
    const rowHeight = (row: number) => heights.get(row) ?? defaultHeight;
    const pictures = this.pictures(rels, colWidth, rowHeight);
    const lastMerge = merges.reduce((max, m) => ({ row: Math.max(max.row, m.bottom), col: Math.max(max.col, m.right) }), { row: 0, col: 0 });

    // Charts and pictures can sit below or beside the last cell.
    const reach = (size: (i: number) => number, end: number) => {
      let i = 0;
      for (let at = 0; at < end && i < 5000; i++) at += size(i);
      return i;
    };
    const rowsShown = reach(rowHeight, Math.max(0, ...pictures.map((p) => p.top + p.height)));
    const colsShown = reach(colWidth, Math.max(0, ...pictures.map((p) => p.left + p.width)));

    const locked = child(around, "sheetProtection") !== undefined && attr(child(around, "sheetProtection"), "sheet") === "1";
    const raw = (row: number, col: number) => rows.get(row)?.get(col);
    // Excel keeps the headings of a table in a second place too, and calls the file damaged when the two differ.
    const headings = [...rels.values()].filter((rel) => rel.type.endsWith("/table")).flatMap((rel) => {
      const table = this.zip.xml(rel.target)?.documentElement;
      const area = attr(table, "ref");
      return area && attr(table, "headerRowCount") !== "0" ? [{ ...readArea(area), bottom: readArea(area).top }] : [];
    });
    const fixed = [...headings, ...this.read(index).spread];
    const within = (row: number, col: number) => (area: Merge) => row >= area.top && row <= area.bottom && col >= area.left && col <= area.right;
    const rules = conditional(around, {
      value: (row, col) => this.valueOf(index, row, col),
      evaluate: (formula, shift) => this.calculator.evaluate(formula, index, shift),
      extent: { row: this.read(index).maxRow, col: maxCol },
      styles: this.ruleStyles,
      readStyle: (node) => this.ruleStyle(node),
      color: (node) => this.color(node),
    });
    if (descendants(around, "iconSet").length && !this.notes.includes(ICONS)) this.notes.push(ICONS);
    /** Rules are only worked out for cells that get drawn, not while searching a whole sheet. */
    const ruled = (cell: Cell | undefined, row: number, col: number): Cell | undefined => {
      if (!rules?.covers(row, col)) return cell;
      const { style: base, ...rest } = cell ?? { text: "" };
      let style: CellStyle | undefined;
      return {
        ...rest,
        get style() {
          return (style ??= dressed(base, rules.style(row, col)));
        },
      };
    };
    return {
      name,
      // A few empty rows and columns past the end make a sheet feel like a sheet.
      rows: Math.max(rows.size ? Math.max(...lastOf(rows.keys())) + 1 : 0, lastMerge.row + 1, rowsShown, 30) + 5,
      cols: Math.min(Math.max(maxCol + 1, lastMerge.col + 1, colsShown, 10) + 2, 16384),
      cell: (row, col) => {
        const cell = raw(row, col);
        if (!cell) {
          const style = this.formats[colStyles[col] ?? 0]?.style;
          return ruled(style?.fill || style?.borders ? { text: "", style } : undefined, row, col);
        }
        const shown = this.shown(index, cell, row, col);
        const link = (links.size ? links.get(colName(col) + (row + 1)) : undefined) ?? /^HYPERLINK\(\s*"([^"]+)"/i.exec(shown.formula ?? "")?.[1];
        return ruled(link ? { ...shown, link } : shown, row, col);
      },
      colWidth,
      rowHeight,
      merges,
      frozenRows: frozen ? Number(attr(pane, "ySplit") ?? 0) : 0,
      frozenCols: frozen ? Number(attr(pane, "xSplit") ?? 0) : 0,
      gridLines: attr(view, "showGridLines") !== "0",
      pictures,
      canEdit: (row, col) => !locked && !raw(row, col)?.fixed && !fixed.some(within(row, col)) && !merges.some((m) => within(row, col)(m) && (row !== m.top || col !== m.left)),
      editValue: (row, col) => {
        const cell = raw(row, col);
        if (!cell) return "";
        if (cell.formula) return `=${cell.formula.replace(NEWER, "")}`;
        if (cell.type !== "n") return this.display(cell).text;
        // Dates are stored as day counts, so they are edited in the one way of writing them that can't be misread.
        const code = this.formatOf(cell.style);
        if (SSF.is_date(code)) return SSF.format(/[hs]/i.test(code) ? (Number(cell.value) < 1 ? "hh:mm" : "yyyy-mm-dd hh:mm") : "yyyy-mm-dd", Number(cell.value), { date1904: this.date1904 });
        return isPercent(code) ? `${Number((Number(cell.value) * 100).toPrecision(15))}%` : cell.value;
      },
    };
  }

  private formatOf(style: number) {
    const format = this.formats[style]?.format ?? "General";
    return typeof format === "number" ? ((SSF.get_table() as Record<number, string>)[format] ?? "General") : format;
  }

  private display(cell: Raw): Cell {
    const { style, format } = this.formats[cell.style] ?? { format: 0 };
    const base = { style, formula: cell.formula };
    switch (cell.type) {
      case "s":
        return { ...base, text: this.shared[Number(cell.value)] ?? "" };
      case "b":
        return { ...base, text: cell.value === "1" ? "TRUE" : "FALSE", style: { align: "center", ...style } };
      case "e":
        return { ...base, text: cell.value, style: { align: "center", ...style } };
      case "n": {
        if (cell.value === "") return { ...base, text: "" };
        const number = Number(cell.value);
        let text = cell.value;
        let color: string | undefined;
        try {
          const code = this.formatOf(cell.style);
          text = SSF.format(typeof format === "number" ? format : code, number, { date1904: this.date1904 });
          // Formats can carry a colour, most often red for negatives.
          const section = code.split(";")[number < 0 ? 1 : 0] ?? "";
          color = /\[(red|blue|green|magenta|cyan|yellow)\]/i.exec(section)?.[1]?.toLowerCase();
        } catch {
          // An odd format code. The plain number is still right.
        }
        return { ...base, text, numeric: true, style: color ? { ...style, color } : style };
      }
      default:
        return { ...base, text: cell.value };
    }
  }

  /** Writes one value or formula into the sheet. Everything else in the file stays byte for byte as it was. */
  setCell(index: number, row: number, col: number, input: string) {
    const { part } = this.sheets[index]!;
    const xml = this.source(part);
    const ref = colName(col) + (row + 1);
    const found = findCell(xml, row, col);
    const before = this.read(index).rows.get(row)?.get(col);
    const style = found.style ? ` s="${found.style}"` : "";
    const p = found.prefix;
    const formula = /^\s*=(?=.)/s.test(input) ? tidyFormula(input.trim().slice(1)) : undefined;
    const number = formula === undefined ? this.numberFrom(input, before?.style ?? 0) : undefined;
    let body: string;
    if (formula !== undefined) {
      const { type, value } = written(this.tryFormula(formula, index));
      body = `<${p}c r="${ref}"${style}${type === "n" ? "" : ` t="${type}"`}><${p}f>${escapeText(formula)}</${p}f><${p}v>${escapeText(value)}</${p}v></${p}c>`;
    } else if (!input.trim()) body = style ? `<${p}c r="${ref}"${style}/>` : "";
    else if (number !== undefined) body = `<${p}c r="${ref}"${style}><${p}v>${number}</${p}v></${p}c>`;
    else body = `<${p}c r="${ref}"${style} t="inlineStr"><${p}is><${p}t xml:space="preserve">${escapeText(input)}</${p}t></${p}is></${p}c>`;
    this.changed.set(part, xml.slice(0, found.start) + found.before + body + found.after + xml.slice(found.end));
    this.forget(index);
    this.looped = false;
    if (formula !== undefined) this.calculate(index, row, col);
    if (this.looped) {
      this.changed.set(part, xml);
      this.forget(index);
      throw new Refused("That formula uses its own result, so it was not kept.");
    }
    if (before?.formula && formula === undefined) this.dropOrder();
    // Formulas elsewhere may depend on this cell. This asks the next spreadsheet app to work them out again.
    const book = this.source(this.workbookPart);
    if (!/fullCalcOnLoad="(1|true)"/.test(book))
      this.changed.set(
        this.workbookPart,
        /<(\w+:)?calcPr\b/.test(book) ? book.replace(/ fullCalcOnLoad="[^"]*"/, "").replace(/<((?:\w+:)?calcPr)\b/, '<$1 fullCalcOnLoad="1"') : book.replace(/(<\/(?:\w+:)?definedNames>|<\/(?:\w+:)?sheets>)(?![\s\S]*<\/(?:\w+:)?definedNames>)/, '$1<calcPr fullCalcOnLoad="1"/>'),
      );
  }

  private forget(index: number) {
    this.cells.delete(index);
    this.results.clear();
  }

  private tryFormula(formula: string, index: number): Value {
    try {
      return this.calculator.evaluate(formula, index);
    } catch {
      // Excel refuses to open a file with a formula it can't read, so only ones that work here are written.
      throw new Refused("Octavo can’t work out that formula, so it was not kept. Use English function names, with commas between the parts.");
    }
  }

  /** The number someone meant, or nothing when it is text. "1,5" isn't taken for 15. */
  private numberFrom(input: string, style: number): number | undefined {
    const text = input.trim();
    const code = this.formatOf(style);
    const plain = /^[-+]?\d{1,3}(,\d{3})+(\.\d*)?$/.test(text) ? text.replaceAll(",", "") : text;
    if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(plain) && !/^[-+]?0\d/.test(plain)) return Number.isFinite(Number(plain)) ? Number(plain) : undefined;
    if (isPercent(code) && /^[-+]?(\d+\.?\d*|\.\d+)\s*%$/.test(text)) return Number((parseFloat(text) / 100).toPrecision(15));
    if (!SSF.is_date(code)) return;
    const parts = /^(?:(\d{4})-(\d\d?)-(\d\d?))?(?:(?:^|[T ])(\d\d?):(\d\d)(?::(\d\d))?)?$/.exec(text);
    if (!text || !parts) return;
    const [, y, m, d, h = "0", min = "0", s = "0"] = parts;
    if (Number(h) > 23 || Number(min) > 59 || Number(s) > 59) return;
    const time = (Number(h) * 3600 + Number(min) * 60 + Number(s)) / 86400;
    if (!y) return time;
    const day = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    if (day.getUTCDate() !== Number(d) || Number(y) < 1901) return;
    const days = day.getTime() / 86_400_000 + (this.date1904 ? 24107 : 25569);
    return days < 61 ? undefined : days + time;
  }

  /** Excel keeps the order it works formulas out in. A cell in there that no longer has one counts as damage, and Excel makes the list anew. */
  private dropOrder() {
    const rels = relations(this.zip, this.workbookPart);
    const order = [...rels.values()].find((rel) => rel.type.endsWith("/calcChain"))?.target;
    if (!order || this.changed.get(order) === null) return;
    const at = this.workbookPart.lastIndexOf("/") + 1;
    const links = `${this.workbookPart.slice(0, at)}_rels/${this.workbookPart.slice(at)}.rels`;
    this.changed.set(links, this.source(links).replace(/<(?:\w+:)?Relationship\b[^>]*\/calcChain"[^>]*\/>/, ""));
    this.changed.set("[Content_Types].xml", this.source("[Content_Types].xml").replace(new RegExp(`<(?:\\w+:)?Override\\b[^>]*"/${order.replaceAll(".", "\\.")}"[^>]*/>`), ""));
    this.changed.set(order, null);
  }

  get canMark() {
    return /<cellXfs[ >]/.test(this.zip.text(this.stylesPart) ?? "");
  }

  /** Turns bold, italic or underline on or off. The cell gets a copy of its style, because other cells may share the old one. */
  mark(index: number, row: number, col: number, kind: "bold" | "italic" | "underline") {
    const tag = { bold: "b", italic: "i", underline: "u" }[kind];
    let styles = this.source(this.stylesPart);
    const items = (list: string, item: string) => {
      const whole = new RegExp(`<${list}\\b[^>]*>([\\s\\S]*?)</${list}>`).exec(styles);
      return [...(whole?.[1] ?? "").matchAll(new RegExp(`<${item}(?:\\s[^>]*?)?(?:/>|>[\\s\\S]*?</${item}>)`, "g"))].map((match) => match[0]);
    };
    /** Its number in the list, added at the end when it is new. */
    const place = (list: string, item: string, xml: string) => {
      const all = items(list, item);
      const known = all.indexOf(xml);
      if (known >= 0) return known;
      styles = styles.replace(new RegExp(`(<${list}\\b[^>]*>)([\\s\\S]*?)</${list}>`), (_, open: string, inside: string) => `${open.replace(/\bcount="\d+"/, `count="${all.length + 1}"`)}${inside}${xml}</${list}>`);
      return all.length;
    };
    const part = this.sheets[index]!.part;
    const sheet = this.source(part);
    const found = findCell(sheet, row, col);
    const xf = items("cellXfs", "xf")[Number(found.style || 0)];
    const font = items("fonts", "font")[Number(/\bfontId="(\d+)"/.exec(xf ?? "")?.[1] ?? 0)];
    if (!xf || !font) throw new Refused("The style of this cell can’t be changed.");
    const on = this.formats[Number(found.style || 0)]?.style?.[kind];
    const rest = (font.endsWith("/>") && !font.includes("><") ? "<font></font>" : font).replace(new RegExp(`<${tag}(?:\\s[^>]*)?/>|<${tag}(?:\\s[^>]*)?></${tag}>`), "");
    // Excel wants these three in this order, before the size and the name.
    const next = on ? rest : tag === "b" ? rest.replace("<font>", "<font><b/>") : tag === "i" ? rest.replace(/<font>(<b(?:\s[^>]*)?\/>)?/, "<font>$1<i/>") : rest.replace(/<font>((?:<(?:b|i|strike|condense|extend|outline|shadow)(?:\s[^>]*)?\/>)*)/, "<font>$1<u/>");
    const fontId = place("fonts", "font", next);
    const tagged = xf.replace(/^<xf\b([^>]*?)(\/?)>/, (_, attrs: string, end: string) => `<xf${attrs.replace(/\s(?:fontId|applyFont)="[^"]*"/g, "")} fontId="${fontId}" applyFont="1"${end}>`);
    const id = place("cellXfs", "xf", tagged);
    const p = found.prefix;
    const old = sheet.slice(found.start, found.end);
    const cell = old.startsWith(`<${p}c`) ? old.replace(/^<[^>]*?(?=\/?>)/, (open) => `${open.replace(/\ss="\d+"/, "").trimEnd()} s="${id}"`) : `<${p}c r="${colName(col)}${row + 1}" s="${id}"/>`;
    this.changed.set(this.stylesPart, styles);
    this.changed.set(part, sheet.slice(0, found.start) + found.before + cell + found.after + sheet.slice(found.end));
    this.readStyles(parseXml(styles));
    this.forget(index);
  }

  save() {
    const encoder = new TextEncoder();
    return this.zip.replace(new Map([...this.changed].map(([part, text]) => [part, text === null ? null : encoder.encode(text)])));
  }

  /** Charts carry a copy of their numbers, but it can be missing or out of date, so they get the ones in the cells. */
  private chart(part: string, width: number, height: number): HTMLElement {
    const box = el("div");
    const doc = this.zip.xml(part);
    if (!doc) return box;
    const make = (name: string, text = "") => Object.assign(doc.createElementNS("http://schemas.openxmlformats.org/drawingml/2006/chart", `c:${name}`), { textContent: text });
    for (const formula of descendants(doc, "f")) {
      const source = formula.parentElement!;
      const role = source.parentElement!;
      if (!["numRef", "strRef"].includes(source.localName)) continue;
      const cells = this.area(formula.textContent ?? "");
      if (!cells) continue;
      const words = role.localName === "tx" || role.localName === "cat";
      const cache = make(words ? "strCache" : "numCache");
      if (!words) cache.append(make("formatCode", cells.find((cell) => cell.format)?.format ?? "General"));
      const count = make("ptCount");
      count.setAttribute("val", String(cells.length));
      cache.append(count);
      cells.forEach(({ text, number }, i) => {
        const value = words ? text : number === undefined ? "" : String(number);
        if (!value) return;
        const point = make("pt");
        point.setAttribute("idx", String(i));
        point.append(make("v", value));
        cache.append(point);
      });
      const next = make(words ? "strRef" : "numRef");
      next.append(formula, cache);
      source.replaceWith(next);
    }
    const xml = new XMLSerializer().serializeToString(doc);
    void import("./charts").then(({ drawChart, themeOf }) => drawChart(box, xml, themeOf(this.zip, this.workbookPart), width, height));
    return box;
  }

  private area(reference: string) {
    try {
      const area = this.calculator.area(reference);
      if (!area || (area.bottom - area.top + 1) * (area.right - area.left + 1) > 20_000) return;
      const cells: { text: string; number?: number; format?: string }[] = [];
      for (let row = area.top; row <= area.bottom; row++)
        for (let col = area.left; col <= area.right; col++) {
          const cell = this.read(area.sheet).rows.get(row)?.get(col);
          const value = this.valueOf(area.sheet, row, col);
          cells.push({ text: cell ? this.shown(area.sheet, cell, row, col).text : "", number: typeof value === "number" ? value : undefined, format: cell && this.formatOf(cell.style) });
        }
      return cells;
    } catch {
      // A reference to another workbook, or a formula. The chart's own copy of the numbers stays.
      return;
    }
  }

  private pictures(rels: ReturnType<typeof relations>, colWidth: (i: number) => number, rowHeight: (i: number) => number): Picture[] {
    const part = [...rels.values()].find((rel) => rel.type.endsWith("/drawing"))?.target;
    if (!part || !this.zip.has(part)) return [];
    const targets = relations(this.zip, part);
    const EMU = 9525;
    const point = (node: Element | undefined) => {
      const number = (name: string) => Number(child(node, name)?.textContent ?? 0);
      let left = number("colOff") / EMU;
      let top = number("rowOff") / EMU;
      for (let i = 0; i < Math.min(number("col"), 16384); i++) left += colWidth(i);
      for (let i = 0; i < Math.min(number("row"), 1048576); i++) top += rowHeight(i);
      return { left, top };
    };
    return ["twoCellAnchor", "oneCellAnchor"].flatMap((kind) =>
      children(this.zip.xml(part), kind).flatMap((anchor): Picture[] => {
        const from = point(child(anchor, "from"));
        const to = child(anchor, "to");
        const ext = child(anchor, "ext");
        const size = to ? { width: point(to).left - from.left, height: point(to).top - from.top } : { width: Number(attr(ext, "cx")) / EMU, height: Number(attr(ext, "cy")) / EMU };
        const chart = attr(descendants(anchor, "chart")[0], "id");
        if (chart && size.width > 0 && size.height > 0) return [{ show: this.chart(targets.get(chart)?.target ?? "", size.width, size.height), ...from, ...size }];
        const target = targets.get(attr(descendants(child(anchor, "pic"), "blip")[0], "embed") ?? "")?.target;
        const type = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp" }[target?.split(".").pop()?.toLowerCase() ?? ""];
        const data = type && target ? this.zip.read(target) : undefined;
        if (!data) return [];
        return [{ show: URL.createObjectURL(new Blob([data.slice()], { type })), ...from, ...size }];
      }),
    );
  }

  private color(node: Element | undefined): string | undefined {
    if (!node || attr(node, "auto") === "1") return;
    const rgb = attr(node, "rgb");
    const themed = attr(node, "theme");
    const indexed = attr(node, "indexed");
    const base = rgb ? rgb.slice(-6) : themed !== undefined ? this.theme[Number(themed)] : indexed !== undefined ? INDEXED[Number(indexed)] : undefined;
    if (!base) return;
    return tint(base, Number(attr(node, "tint") ?? 0));
  }

  private font(font: Element | undefined): CellStyle {
    const on = (node: Element | undefined) => node !== undefined && !/^(0|false)$/.test(attr(node, "val") ?? "1");
    return {
      bold: on(child(font, "b")) || undefined,
      italic: on(child(font, "i")) || undefined,
      underline: (child(font, "u") && attr(child(font, "u"), "val") !== "none") || undefined,
      strike: on(child(font, "strike")) || undefined,
      size: Number(attr(child(font, "sz"), "val")) || undefined,
      font: attr(child(font, "name"), "val")?.replace(/["\\]/g, ""),
      color: this.color(child(font, "color")),
    };
  }

  private borders(border: Element | undefined) {
    const sides = ["top", "right", "bottom", "left"].map((side) => {
      const node = child(border, side);
      const style = attr(node, "style");
      if (!style || style === "none") return;
      const line = style === "double" ? "3px double" : /dash/i.test(style) ? "1px dashed" : /dot|hair/i.test(style) ? "1px dotted" : /thick/.test(style) ? "3px solid" : /medium/i.test(style) ? "2px solid" : "1px solid";
      return `${line} ${this.color(child(node, "color")) ?? "var(--ink)"}`;
    });
    return sides.some(Boolean) ? sides : undefined;
  }

  /** The changes a conditional rule makes. Only what it mentions, so it can be laid over the cell's own style. */
  private ruleStyle(node: Element): CellStyle {
    const pattern = child(child(node, "fill"), "patternFill");
    // Unlike in cells, a plain fill here keeps its colour in the background.
    const fill = attr(pattern, "patternType") === "none" ? undefined : (this.color(child(pattern, "bgColor")) ?? this.color(child(pattern, "fgColor")));
    const style: CellStyle = { ...this.font(child(node, "font")), fill, borders: this.borders(child(node, "border")) };
    return Object.fromEntries(Object.entries(style).filter(([, value]) => value !== undefined));
  }

  private readStyles(doc: Document | undefined) {
    if (!doc) return;
    const custom = new Map(children(child(doc, "numFmts"), "numFmt").map((node) => [Number(attr(node, "numFmtId")), attr(node, "formatCode") ?? "General"]));
    const fonts = children(child(doc, "fonts"), "font").map((font) => this.font(font));
    // Text in the theme's own black follows light and dark mode instead of being fixed.
    for (const font of fonts) if (font.color === "#000000") font.color = undefined;
    const fills = children(child(doc, "fills"), "fill").map((fill) => {
      const pattern = child(fill, "patternFill");
      const stop = child(child(fill, "gradientFill"), "stop");
      if (stop) return this.color(child(stop, "color"));
      return !pattern || ["none", undefined].includes(attr(pattern, "patternType")) ? undefined : (this.color(child(pattern, "fgColor")) ?? this.color(child(pattern, "bgColor")));
    });
    const borders = children(child(doc, "borders"), "border").map((border) => this.borders(border));
    this.ruleStyles = children(child(doc, "dxfs"), "dxf").map((node) => this.ruleStyle(node));
    this.formats = children(child(doc, "cellXfs"), "xf").map((xf) => {
      const id = Number(attr(xf, "numFmtId") ?? 0);
      const alignment = child(xf, "alignment");
      const horizontal = attr(alignment, "horizontal");
      const vertical = attr(alignment, "vertical");
      const fill = fills[Number(attr(xf, "fillId") ?? 0)];
      const font = fonts[Number(attr(xf, "fontId") ?? 0)] ?? {};
      const style: CellStyle = {
        ...font,
        // On a fixed background colour, black text has to stay black in dark mode too.
        color: font.color ?? (fill ? "#000000" : undefined),
        fill,
        borders: borders[Number(attr(xf, "borderId") ?? 0)],
        align: horizontal === "center" || horizontal === "centerContinuous" ? "center" : horizontal === "right" ? "right" : horizontal === "left" || horizontal === "justify" ? "left" : undefined,
        vertical: vertical === "top" ? "top" : vertical === "center" ? "middle" : undefined,
        wrap: attr(alignment, "wrapText") === "1" || undefined,
        indent: Number(attr(alignment, "indent")) || undefined,
      };
      return { format: custom.get(id) ?? id, style };
    });
  }
}

const escapeText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const isPercent = (code: string) => code.replace(/"[^"]*"|\\./g, "").includes("%");
/** Excel writes functions added after 2007 with this in front, and shows them without it. */
const NEWER = /_xlfn\.(?:_xlws\.)?/g;
const LATER = /^(CONCAT|IFNA|IFS|MAXIFS|MINIFS|SWITCH|TEXTJOIN|XLOOKUP|XMATCH|XOR|DAYS|STDEV\.[SP]|VAR\.[SP]|RANK\.(EQ|AVG)|PERCENTILE\.(INC|EXC)|QUARTILE\.(INC|EXC)|MODE\.SNGL|CEILING\.MATH|FLOOR\.MATH|NUMBERVALUE|ISFORMULA|UNICODE|UNICHAR|PDURATION|RRI|ISOWEEKNUM)$/;

/** A typed formula the way Excel stores it: names and cells in capitals, newer functions marked. Words in quotes stay as they are. */
const tidyFormula = (typed: string) =>
  typed.split(/("(?:[^"]|"")*"|'(?:[^']|'')*')/).map((part, i) =>
    i % 2 ? part : part
      .replace(/[a-z][\w.]*(?=\s*\()/gi, (name) => { const upper = name.toUpperCase(); return LATER.test(upper) ? `_xlfn.${upper}` : upper; })
      .replace(/(?<![\w.])\$?[a-z]{1,3}\$?\d+(?![\w(])/gi, (ref) => ref.toUpperCase()),
  ).join("");

/** A cell's own style with that of its rules on top. */
function dressed(base: CellStyle | undefined, rule: CellStyle | undefined): CellStyle | undefined {
  if (!rule) return base;
  // As with ordinary fills, text without a colour of its own is black on a coloured cell, in dark mode too.
  return { ...base, ...rule, color: rule.color ?? base?.color ?? (rule.fill ? "#000000" : undefined), borders: rule.borders ? rule.borders.map((side, i) => side ?? base?.borders?.[i]) : base?.borders };
}

/** The largest key without spreading a huge iterator into arguments. */
function lastOf(keys: Iterable<number>): [number] {
  let last = 0;
  for (const key of keys) if (key > last) last = key;
  return [last];
}

function readArea(ref: string): Merge {
  const [from, to = from] = ref.split(":").map(parseRef);
  return { top: from!.row, left: from!.col, bottom: to!.row, right: to!.col };
}

function readCells(xml: string) {
  const rows = new Map<number, Map<number, Raw>>();
  const heights = new Map<number, number>();
  const sharers = new Map<string, { formula: string; row: number; col: number }>();
  const spread: string[] = [];
  let maxCol = 0;
  let maxRow = 0;
  let count = 0;
  let row = -1;
  let col = -1;
  let current: Map<number, Raw> | undefined;
  let cut: string | undefined;
  const tag = /<(?:\w+:)?(row|c)\b((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  const get = (attrs: string, name: string) => new RegExp(`(?:^|\\s)${name}=["']([^"']*)["']`).exec(attrs)?.[1];
  for (let match = tag.exec(xml); match; match = tag.exec(xml)) {
    const [, name, attrs = "", empty] = match;
    if (name === "row") {
      row = Number(get(attrs, "r") ?? row + 2) - 1;
      col = -1;
      if (get(attrs, "hidden") === "1") heights.set(row, 0);
      else {
        const height = get(attrs, "ht");
        if (height) heights.set(row, Number(height) * (4 / 3));
      }
      current = undefined;
      continue;
    }
    const ref = get(attrs, "r");
    col = ref ? parseRef(ref).col : col + 1;
    const cell: Raw = { style: Number(get(attrs, "s") ?? 0), type: get(attrs, "t") ?? "n", value: "" };
    if (!empty) {
      const end = xml.indexOf("</", tag.lastIndex) < 0 ? xml.length : endOfCell(xml, tag.lastIndex);
      const inner = xml.slice(tag.lastIndex, end);
      tag.lastIndex = end;
      if (cell.type === "inlineStr") cell.value = [...inner.matchAll(/<(?:\w+:)?t\b[^>]*>([^<]*)</g)].map((t) => unescape(t[1]!)).join("");
      else {
        cell.value = unescape(/<(?:\w+:)?v\b[^>]*>([^<]*)</.exec(inner)?.[1] ?? "");
        const formula = /<(?:\w+:)?f\b([^>]*?)(?:\/>|>([^<]*)<)/.exec(inner);
        if (formula) {
          const written = unescape(formula[2] ?? "");
          const shares = get(formula[1]!, "t") === "shared" ? get(formula[1]!, "si") : undefined;
          if (written && shares !== undefined) sharers.set(shares, { formula: written, row, col });
          else if (shares !== undefined) cell.shares = shares;
          cell.formula = written || "shared formula";
          cell.fixed = get(formula[1]!, "t") !== undefined && get(formula[1]!, "t") !== "normal";
          // The other cells an array formula fills only hold results.
          const area = shares === undefined ? get(formula[1]!, "ref") : undefined;
          if (area) spread.push(area);
        }
      }
    }
    if (!current) {
      current = rows.get(row) ?? new Map();
      rows.set(row, current);
    }
    current.set(col, cell);
    if (col > maxCol && (cell.value || cell.style)) maxCol = col;
    if (row > maxRow) maxRow = row;
    if (++count > MAX_CELLS) {
      cut = `This workbook is very large. A sheet is shown up to row ${row + 1}.`;
      break;
    }
  }
  return { rows, heights, maxCol, maxRow, sharers, spread: spread.map(readArea), cut };
}

/** The value a cell was saved with. */
function saved(cell: Raw, shared: string[]): Value {
  switch (cell.type) {
    case "s":
      return shared[Number(cell.value)] ?? "";
    case "b":
      return cell.value === "1";
    case "e":
      return new CellError(cell.value);
    case "n":
      return cell.value === "" ? null : Number(cell.value);
    default:
      return cell.value;
  }
}

/** A result in the form cells have in the file. */
function written(result: Value): Pick<Raw, "type" | "value"> {
  if (result instanceof CellError) return { type: "e", value: result.code };
  if (typeof result === "boolean") return { type: "b", value: result ? "1" : "0" };
  if (typeof result === "string") return { type: "str", value: result };
  return { type: "n", value: String(result ?? 0) };
}

function endOfCell(xml: string, from: number) {
  const close = /<\/(?:\w+:)?c>/g;
  close.lastIndex = from;
  return close.exec(xml)?.index ?? xml.length;
}

/** Finds a cell's text in the sheet, or the exact spot where it would have to go. */
function findCell(xml: string, row: number, col: number) {
  const prefix = /<(\w+:)?sheetData[\s/>]/.exec(xml)?.[1] ?? "";
  const rowTag = new RegExp(`<${prefix}row\\b([^>]*?)(/?)>`, "g");
  const none = { prefix, style: "", before: "", after: "" };
  const wrap = { before: `<${prefix}row r="${row + 1}">`, after: `</${prefix}row>` };
  for (let match = rowTag.exec(xml); match; match = rowTag.exec(xml)) {
    const number = Number(/\br="(\d+)"/.exec(match[1]!)?.[1]) - 1;
    if (Number.isNaN(number)) throw new Error("This sheet can't be edited safely.");
    if (number < row) continue;
    if (number > row) return { ...none, ...wrap, start: match.index, end: match.index };
    const open = match.index + match[0].length;
    if (match[2]) return { ...none, start: open - 2, end: open, before: ">", after: `</${prefix}row>` };
    const rowEnd = xml.indexOf(`</${prefix}row>`, open);
    const cellTag = new RegExp(`<${prefix}c\\b([^>]*?)(/?)>`, "g");
    cellTag.lastIndex = open;
    for (let cell = cellTag.exec(xml); cell && cell.index < rowEnd; cell = cellTag.exec(xml)) {
      const ref = /\br="([A-Z]+\d+)"/.exec(cell[1]!)?.[1];
      if (!ref) throw new Error("This sheet can't be edited safely.");
      const at = parseRef(ref).col;
      const close = `</${prefix}c>`;
      const end = cell[2] ? cell.index + cell[0].length : xml.indexOf(close, cell.index) + close.length;
      if (at === col) return { ...none, start: cell.index, end, style: /\bs="(\d+)"/.exec(cell[1]!)?.[1] ?? "" };
      if (at > col) return { ...none, start: cell.index, end: cell.index };
      cellTag.lastIndex = end;
    }
    return { ...none, start: rowEnd, end: rowEnd };
  }
  const end = xml.indexOf(`</${prefix}sheetData>`);
  if (end >= 0) return { ...none, ...wrap, start: end, end };
  const emptyData = new RegExp(`<${prefix}sheetData\\s*/>`).exec(xml);
  if (!emptyData) throw new Error("This sheet can't be edited safely.");
  return { ...none, start: emptyData.index, end: emptyData.index + emptyData[0].length, before: `<${prefix}sheetData>${wrap.before}`, after: `${wrap.after}</${prefix}sheetData>` };
}

function readShared(xml: string | undefined): string[] {
  if (!xml) return [];
  // Phonetic hints for Japanese text sit next to the words and aren't part of them.
  return [...xml.matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map(([, item = ""]) =>
    [...item.replace(/<(\w+:)?rPh\b[\s\S]*?<\/(\w+:)?rPh>/g, "").matchAll(/<(?:\w+:)?t\b[^>]*>([^<]*)</g)].map((t) => unescape(t[1]!)).join(""),
  );
}

function readTheme(doc: Document | undefined): string[] {
  const scheme = descendants(doc, "clrScheme")[0];
  const value = (name: string) => {
    const node = child(scheme, name)?.firstElementChild;
    return attr(node, "lastClr") ?? attr(node, "val") ?? "000000";
  };
  // Excel numbers the first four in a different order from the file.
  return ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"].map(value);
}

function tint(hex: string, amount: number) {
  const channels = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const mixed = channels.map((c) => Math.round(amount < 0 ? c * (1 + amount) : c + (255 - c) * amount));
  return `#${mixed.map((c) => Math.min(255, Math.max(0, c)).toString(16).padStart(2, "0")).join("")}`;
}
