import { read, utils, type WorkSheet } from "xlsx";
import { send } from "../host";
import { readCsv, setCsvCell } from "../lib/csv";
import { Grid, type Mark } from "../lib/grid";
import { say } from "../lib/links";
import { printTable } from "../lib/printTable";
import type { Table } from "../lib/table";
import { decodeText } from "../lib/text";
import { rewritable } from "../lib/textEdit";
import { Refused, Workbook } from "../lib/xlsx";
import { OpenError, type Opener, type View } from "../view";

export const open: Opener = async ({ bytes, ext }, root) => {
  if (["csv", "tsv", "tab"].includes(ext)) return showCsv(root, bytes, ext === "csv" ? undefined : "\t");
  if (["xlsx", "xlsm", "xltx", "xltm"].includes(ext) && bytes[0] === 0x50) {
    const book = new Workbook(bytes);
    const order = book.sheets.flatMap((sheet, i) => (sheet.hidden ? [] : [i]));
    const hidden = book.sheets.length - order.length;
    const notes = book.notes;
    if (hidden) notes.push(hidden === 1 ? "One sheet is hidden." : `${hidden} sheets are hidden.`);
    const cache = new Map<number, Table>();
    const load = (at: number) => {
      const index = order[at]!;
      if (!cache.has(index)) cache.set(index, book.table(index));
      return cache.get(index)!;
    };
    return showTables(
      root,
      order.map((index) => ({ name: book.sheets[index]!.name })),
      notes,
      load,
      book.signed
        ? undefined
        : {
            edit: (at, row, col, value) => {
              book.setCell(order[at]!, row, col, value);
              cache.delete(order[at]!);
            },
            mark: book.canMark
              ? (at, row, col, kind) => {
                  book.mark(order[at]!, row, col, kind);
                  cache.delete(order[at]!);
                }
              : undefined,
            save: () => book.save(),
          },
      (name) => book.names.get(name.toLowerCase()),
    );
  }
  const book = readOlder(bytes);
  const notes = ext === "xls" || ext === "xlsb" ? ["This is an older format. Values and layout are shown, most colours and borders are not."] : ["Values and layout are shown, most colours and borders are not."];
  return showTables(
    root,
    book.SheetNames.map((name) => sheetTable(name, book.Sheets[name]!)),
    notes,
  );
};

function readOlder(bytes: Uint8Array) {
  // Without a known beginning, the reader takes anything for text and shows an empty sheet. Text has no zero bytes, unless it is UTF-16.
  if (![0x50, 0xd0, 0x09, 0xff, 0xfe].includes(bytes[0]!) && bytes.subarray(0, 1024).includes(0)) throw new OpenError("damaged", "This workbook is damaged.");
  try {
    return read(bytes, { dense: true, cellStyles: true, cellNF: true });
  } catch (error) {
    if (/password|encrypt/i.test(String(error))) throw new OpenError("password", "This workbook is locked with a password, in an older way Octavo can’t open.");
    throw error;
  }
}

function showCsv(root: HTMLElement, bytes: Uint8Array, separator?: string) {
  const file = rewritable(bytes);
  let text = file?.text ?? decodeText(bytes).text;
  let csv = readCsv(text, separator, file !== undefined);
  const table = () => {
    const shown = plainTable("", csv.rows, csv.rows.reduce((max, row) => Math.max(max, row.length), 1));
    // A few empty rows and a column, so there is room to add something.
    return file ? { ...shown, rows: shown.rows + 5, cols: shown.cols + 1, canEdit: () => true, editValue: (row: number, col: number) => csv.rows[row]?.[col] ?? "" } : shown;
  };
  let now = table();
  return showTables(root, [now], file ? [] : ["This file is too large or in too old an encoding to be changed here."], () => now, file && {
    edit: (_, row, col, value) => {
      text = setCsvCell(text, csv, row, col, value);
      csv = readCsv(text, csv.separator, true);
      now = table();
    },
    save: () => file.encode(text),
  });
}

type Editing = {
  /** Throws a Refused when the value can't be stored without doing harm. */
  edit(sheet: number, row: number, col: number, value: string): void;
  /** Turns bold, italic or underline on or off for a cell. */
  mark?(sheet: number, row: number, col: number, kind: Mark): void;
  save(): Uint8Array;
};

/** Shows a set of tables one at a time, with search across all of them. */
export function showTables(root: HTMLElement, tables: (Table | { name: string })[], notes: string[], load = (i: number) => tables[i] as Table, editing?: Editing, nameOf?: (name: string) => string | undefined): View {
  let current = 0;
  const grid = new Grid({
    onEdit: (row, col, value) => change(() => editing!.edit(current, row, col, value)),
    onMark: editing?.mark && ((row, col, kind) => change(() => editing.mark!(current, row, col, kind))),
  });
  const change = (work: () => void) => {
    try {
      work();
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return say(error.message);
    }
    grid.update(load(current));
    send({ type: "dirty", dirty: true });
  };
  grid.mount(root);
  const show = (index: number) => {
    current = index;
    grid.show(load(index));
    send({ type: "place", index, count: tables.length, label: tables.length > 1 ? tables[index]!.name : "", fraction: index / tables.length });
  };
  show(0);

  let hits: { sheet: number; row: number; col: number }[] = [];
  let at = -1;
  const showHit = () => {
    send({ type: "found", current: at + 1, count: hits.length });
    const hit = hits[at];
    if (hit && hit.sheet !== current) show(hit.sheet);
    grid.setHits(hits.filter((h) => h.sheet === current));
    if (hit) grid.select(hit.row, hit.col);
  };
  return {
    outline: tables.length > 1 ? tables.map(({ name }, i) => ({ id: String(i), title: name, level: 0 })) : [],
    notes,
    can: { search: true, edit: editing !== undefined },
    ownPlace: true,
    goTo: (id) => show(Number(id)),
    goToIndex: show,
    // Names a cell like Budget!B2 or 'My sheet'!B2:C9, a sheet, or a name the author gave to some cells.
    jump: (name) => {
      const place = name.includes("!") ? name : (nameOf?.(name) ?? name);
      const [, quoted, bare, col, row] = /^(?:(?:'((?:[^']|'')+)'|([^'!]+))[!.])?\$?([A-Z]{1,3})\$?(\d{1,7})(?::.*)?$/i.exec(place) ?? [];
      const called = (sheet: string) => tables.findIndex((table) => table.name.toLowerCase() === sheet.toLowerCase());
      const sheet = quoted ?? bare;
      const at = sheet ? called(sheet.replaceAll("''", "'").replace(/^\$/, "")) : col ? current : called(place);
      if (at < 0) return false;
      if (at !== current) show(at);
      if (col) grid.select(Number(row) - 1, [...col.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1);
      return true;
    },
    restore: (fraction) => show(Math.min(tables.length - 1, Math.round(fraction * tables.length))),
    setEditing: (on) => grid.setEditing(on),
    print: () => printTable(load(current)),
    save: editing && (async () => editing.save()),
    find: (query) => {
      const needle = query.toLocaleLowerCase();
      hits = [];
      if (needle)
        search: for (let sheet = 0; sheet < tables.length; sheet++) {
          const table = load(sheet);
          for (let row = 0; row < table.rows; row++)
            for (let col = 0; col < table.cols; col++)
              if (table.cell(row, col)?.text.toLocaleLowerCase().includes(needle)) {
                hits.push({ sheet, row, col });
                if (hits.length >= 2000) break search;
              }
        }
      at = hits.length ? Math.max(0, hits.findIndex((hit) => hit.sheet >= current)) : -1;
      showHit();
    },
    findStep: (by) => {
      if (!hits.length) return;
      at = (at + by + hits.length) % hits.length;
      showHit();
    },
  };
}

/** A table of plain strings, with columns sized to fit what is near the top. */
export function plainTable(name: string, rows: string[][], cols: number, headings?: string[]): Table {
  const numeric = /^\s*[-+]?[$€£¥]?\s?\d[\d,. ]*%?\s*$/;
  const widths = Array.from({ length: cols }, (_, col) => {
    let longest = headings?.[col]?.length ?? 0;
    for (let row = 0; row < Math.min(rows.length, 200); row++) longest = Math.max(longest, rows[row]![col]?.length ?? 0);
    return Math.min(320, Math.max(56, longest * 8 + 16));
  });
  return {
    name,
    headings,
    rows: Math.max(rows.length, 1),
    cols: Math.max(cols, 1),
    colWidth: (col) => widths[col] ?? 80,
    rowHeight: () => 24,
    cell: (row, col) => {
      const text = rows[row]?.[col];
      return text ? { text, numeric: numeric.test(text) } : undefined;
    },
  };
}

function sheetTable(name: string, sheet: WorkSheet): Table {
  const range = utils.decode_range(sheet["!ref"] ?? "A1");
  const data = (sheet["!data"] ?? []) as (({ t: string; w?: string; v?: unknown; f?: string; l?: { Target?: string } } | undefined)[] | undefined)[];
  return {
    name,
    rows: Math.max(range.e.r + 1, 30) + 5,
    cols: Math.max(range.e.c + 1, 8) + 2,
    colWidth: (col) => {
      const info = sheet["!cols"]?.[col];
      return info?.hidden ? 0 : (info?.wpx ?? 69);
    },
    rowHeight: (row) => {
      const info = sheet["!rows"]?.[row];
      return info?.hidden ? 0 : (info?.hpx ?? 20);
    },
    merges: sheet["!merges"]?.map(({ s, e }) => ({ top: s.r, left: s.c, bottom: e.r, right: e.c })),
    cell: (row, col) => {
      const cell = data[row]?.[col];
      if (!cell || cell.t === "z") return;
      return { text: cell.w ?? String(cell.v ?? ""), numeric: cell.t === "n" || cell.t === "d", formula: cell.f, link: cell.l?.Target };
    },
  };
}
