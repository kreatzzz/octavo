import { read, utils, type WorkSheet } from "xlsx";
import { send } from "../host";
import { Grid } from "../lib/grid";
import { printTable } from "../lib/printTable";
import type { Table } from "../lib/table";
import { decodeText } from "../lib/text";
import { Workbook } from "../lib/xlsx";
import { type Opener, type View } from "../view";

export const open: Opener = async ({ bytes, ext }, root) => {
  if (["csv", "tsv", "tab"].includes(ext)) return showTables(root, [csvTable(decodeText(bytes).text, ext === "csv" ? undefined : "\t")], []);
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
            save: () => book.save(),
          },
      (name) => book.names.get(name.toLowerCase()),
    );
  }
  const book = read(bytes, { dense: true, cellStyles: true, cellNF: true });
  const notes = ext === "xls" || ext === "xlsb" ? ["This is an older format. Values and layout are shown, most colours and borders are not."] : ["Values and layout are shown, most colours and borders are not."];
  return showTables(
    root,
    book.SheetNames.map((name) => sheetTable(name, book.Sheets[name]!)),
    notes,
  );
};

type Editing = { edit(sheet: number, row: number, col: number, value: string): void; save(): Uint8Array };

/** Shows a set of tables one at a time, with search across all of them. */
export function showTables(root: HTMLElement, tables: (Table | { name: string })[], notes: string[], load = (i: number) => tables[i] as Table, editing?: Editing, nameOf?: (name: string) => string | undefined): View {
  let current = 0;
  const grid = new Grid({
    onEdit: (row, col, value) => {
      if (!editing) return;
      editing.edit(current, row, col, value);
      grid.update(load(current));
      send({ type: "dirty", dirty: true });
    },
  });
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

function csvTable(text: string, given?: string): Table {
  const separator = given ?? guessSeparator(text);
  const rows = parseCsv(text, separator);
  const cols = rows.reduce((max, row) => Math.max(max, row.length), 1);
  return plainTable("", rows, cols);
}

/** The right separator splits every line into the same number of columns. Plain counting confuses decimal commas with columns. */
function guessSeparator(text: string) {
  const lines = parseCsv(text.slice(0, 20000), "\n").slice(0, 40).map((row) => row.join(""));
  const score = (separator: string) => {
    const counts = lines.map((line) => line.split(separator).length);
    const usual = counts.toSorted((a, b) => a - b)[counts.length >> 1] ?? 1;
    return usual < 2 ? 0 : counts.filter((count) => count === usual).length + Math.min(usual, 50) / 100;
  };
  return [";", "\t", ",", "|"].reduce((best, next) => (score(next) > score(best) ? next : best));
}

function parseCsv(text: string, separator: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let at = 0;
  if (text.startsWith("sep=")) at = text.indexOf("\n") + 1;
  while (at < text.length) {
    if (text[at] === '"') {
      let value = "";
      for (at++; at < text.length; at++) {
        if (text[at] !== '"') value += text[at];
        else if (text[at + 1] === '"') value += text[at++];
        else break;
      }
      at++;
      // Anything between the closing quote and the separator still belongs to the value.
      while (at < text.length && text[at] !== separator && text[at] !== "\n" && text[at] !== "\r") value += text[at++];
      row.push(value);
    } else {
      let end = at;
      while (end < text.length && text[end] !== separator && text[end] !== "\n" && text[end] !== "\r") end++;
      row.push(text.slice(at, end));
      at = end;
    }
    if (text[at] === separator) {
      at++;
      if (at === text.length) row.push("");
      else continue;
    }
    if (text[at] === "\r" && text[at + 1] === "\n") at++;
    at++;
    rows.push(row);
    row = [];
  }
  if (row.length) rows.push(row);
  return rows;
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
