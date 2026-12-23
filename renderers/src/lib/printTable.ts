import { PAGE_WIDTH, el, px } from "../view";
import { type Table, barImage } from "./table";

const MAX_CELLS = 100_000;

/** A sheet as an ordinary table, scaled so all its columns fit the width of a page. */
export function printTable(table: Table): HTMLElement {
  let lastRow = 0;
  let lastCol = 0;
  for (let row = 0; row < table.rows; row++) for (let col = 0; col < table.cols; col++) if (table.cell(row, col)?.text) [lastRow, lastCol] = [row, Math.max(lastCol, col)];
  for (const merge of table.merges ?? []) if (merge.top <= lastRow) lastCol = Math.max(lastCol, merge.right);
  const cols = Array.from({ length: lastCol + 1 }, (_, col) => col).filter((col) => table.colWidth(col) > 0);
  const total = cols.reduce((sum, col) => sum + table.colWidth(col), 0);
  const last = Math.min(lastRow, Math.floor(MAX_CELLS / cols.length));

  const merges = new Map(table.merges?.map((merge) => [`${merge.top},${merge.left}`, merge]));
  const covered = new Set<string>();
  const body = el("tbody");
  const head = el("thead");
  if (table.headings) head.append(el("tr", {}, ...cols.map((col) => el("th", { textContent: table.headings![col] ?? "" }))));
  for (let row = 0; row <= last; row++) {
    const height = table.rowHeight(row);
    if (!height) continue;
    const line = el("tr", { style: `height:${height}px` });
    for (const col of cols) {
      if (covered.has(`${row},${col}`)) continue;
      const cell = table.cell(row, col);
      const td = el("td", { textContent: cell?.text ?? "" });
      const merge = merges.get(`${row},${col}`);
      if (merge) {
        const right = Math.min(merge.right, lastCol);
        const bottom = Math.min(merge.bottom, last);
        for (let r = row; r <= bottom; r++) for (let c = col; c <= right; c++) covered.add(`${r},${c}`);
        td.colSpan = cols.filter((c) => c >= col && c <= right).length;
        td.rowSpan = bottom - row + 1;
      }
      const { style } = cell ?? {};
      const css = td.style;
      css.textAlign = style?.align ?? (cell?.numeric ? "right" : "left");
      css.whiteSpace = style?.wrap ? "pre-wrap" : "nowrap";
      if (style) {
        if (style.fill) css.background = style.fill;
        if (style.bar) css.backgroundImage = barImage(style.bar);
        if (style.color) css.color = style.color;
        if (style.bold) css.fontWeight = "700";
        if (style.italic) css.fontStyle = "italic";
        if (style.size) css.fontSize = px((style.size * 4) / 3);
        if (style.font) css.fontFamily = `"${style.font}", system-ui, sans-serif`;
        css.verticalAlign = style.vertical ?? "bottom";
        style.borders?.forEach((border, side) => border && css.setProperty(["border-top", "border-right", "border-bottom", "border-left"][side]!, border));
      }
      line.append(td);
    }
    // Rows frozen at the top repeat on every page, as long as they are few.
    (row < (table.frozenRows ?? 0) && table.frozenRows! <= 5 ? head : body).append(line);
  }
  const widths = el("colgroup", {}, ...cols.map((col) => el("col", { style: `width:${table.colWidth(col)}px` })));
  const node = el("table", { className: "print-table", style: `width:${total}px;zoom:${Math.min(1, PAGE_WIDTH / total)}` }, widths, head, body);
  // Charts and pictures follow the cells, since a table can't hold things that float.
  const pictures = (table.pictures ?? []).map(({ show, width, height }) => {
    const box = el("div", { className: "print-picture", style: `width:${width}px;height:${height}px;zoom:${Math.min(1, PAGE_WIDTH / width)}` });
    if (typeof show === "string") box.append(el("img", { src: show, alt: "" }));
    else box.append(...[...show.querySelectorAll("canvas")].slice(0, 1).map((canvas) => el("img", { src: canvas.toDataURL(), alt: "" })), ...(show.querySelector("canvas") ? [] : [...show.children].map((part) => part.cloneNode(true))));
    return box;
  });
  if (pictures.length) return el("div", {}, node, ...pictures);
  return last < lastRow ? el("div", {}, node, el("p", { textContent: `The first ${last + 1} of ${lastRow + 1} rows.` })) : node;
}
