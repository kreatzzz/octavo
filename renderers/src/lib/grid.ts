// A spreadsheet grid that only draws the cells on screen. Headings and frozen panes stick with CSS,
// so scrolling stays with the finger even while new cells are being drawn.
import { send } from "../host";
import { el, px } from "../view";
import { type Cell, type Table, barImage, colName } from "./table";

const HEAD_HEIGHT = 24;
const OVERSCAN = 240;
const FONT = 14.67;

export type Mark = "bold" | "italic" | "underline";
export type GridEvents = { onEdit?(row: number, col: number, value: string): void; onMark?(row: number, col: number, kind: Mark): void };

/** A cell with nothing but a web address in it is a link as well. */
const linkOf = (cell: Cell | undefined) => cell?.link ?? /^(?:https?:\/\/|www\.)\S+$/i.exec(cell?.text.trim() ?? "")?.[0];

export class Grid {
  readonly root: HTMLElement;
  private sizer = el("div", { className: "grid-sizer" });
  private corner = el("div", { className: "grid-corner" });
  private top = el("div", { className: "grid-top" });
  private left = el("div", { className: "grid-left" });
  private body = el("div", { className: "grid-body" });
  private bar = el("div", { className: "cell-bar" });
  private table!: Table;
  private zoom = 1;
  private colAt: Float64Array = new Float64Array(1);
  private rowAt: Float64Array = new Float64Array(1);
  private headWidth = 40;
  private shown = "";
  private selected?: { row: number; col: number };
  private covered = new Map<number, { row: number; col: number }>();
  private mergeAt = new Map<number, { rows: number; cols: number }>();
  private wide: { row: number; col: number }[] = [];
  private editing = false;
  private measure = document.createElement("canvas").getContext("2d")!;
  private hits = new Set<number>();

  constructor(private events: GridEvents = {}) {
    this.sizer.append(this.corner, this.top, this.left, this.body);
    this.sizer.setAttribute("role", "grid");
    this.root = el("div", { className: "grid" }, this.sizer);
    this.root.tabIndex = 0;
    this.root.addEventListener("scroll", () => this.draw(), { passive: true });
    this.root.addEventListener("click", (event) => this.click(event));
    this.root.addEventListener("dblclick", () => this.selected && this.edit());
    this.root.addEventListener("keydown", (event) => this.key(event));
    new ResizeObserver(() => this.draw(true)).observe(this.root);
    // Widths measured before a font arrives are wrong, so draw again once it has.
    document.fonts.addEventListener("loadingdone", () => this.draw(true));
    this.pinch();
  }

  mount(parent: HTMLElement) {
    parent.append(this.root, this.bar);
  }

  show(table: Table) {
    this.table = table;
    this.selected = undefined;
    this.hits.clear();
    this.bar.replaceChildren();
    this.covered.clear();
    this.mergeAt.clear();
    this.wide = [];
    for (const merge of table.merges ?? []) {
      this.mergeAt.set(this.id(merge.top, merge.left), { rows: merge.bottom - merge.top + 1, cols: merge.right - merge.left + 1 });
      if ((merge.bottom - merge.top + 1) * (merge.right - merge.left + 1) > 4000) this.wide.push({ row: merge.top, col: merge.left });
      else
        for (let row = merge.top; row <= merge.bottom; row++)
          for (let col = merge.left; col <= merge.right; col++) if (row !== merge.top || col !== merge.left) this.covered.set(this.id(row, col), { row: merge.top, col: merge.left });
    }
    this.layout();
    this.root.scrollTo(0, 0);
    this.draw(true);
  }

  /** Swaps in changed data, staying where the reader is. */
  update(table: Table) {
    this.table = table;
    this.layout();
    this.draw(true);
    if (this.selected) this.showBar();
  }

  setEditing(on: boolean) {
    this.editing = on;
    if (this.selected) this.showBar();
  }

  setZoom(zoom: number, at = { x: 0, y: 0 }) {
    const next = Math.min(3, Math.max(0.4, zoom));
    if (next === this.zoom) return;
    const ratio = next / this.zoom;
    const x = (this.root.scrollLeft + at.x) * ratio - at.x;
    const y = (this.root.scrollTop + at.y) * ratio - at.y;
    this.zoom = next;
    this.layout();
    this.root.scrollTo(x, y);
    this.draw(true);
  }

  private id = (row: number, col: number) => row * 16384 + col;

  private layout() {
    const { table, zoom } = this;
    const sum = (count: number, size: (i: number) => number) => {
      const at = new Float64Array(count + 1);
      for (let i = 0; i < count; i++) at[i + 1] = at[i]! + size(i) * zoom;
      return at;
    };
    this.colAt = sum(table.cols, table.colWidth);
    this.rowAt = sum(table.rows, table.rowHeight);
    this.headWidth = Math.max(28, String(table.rows).length * 8 + 12);
    const frozenWidth = this.headWidth + this.colAt[table.frozenCols ?? 0]!;
    const frozenHeight = HEAD_HEIGHT + this.rowAt[table.frozenRows ?? 0]!;
    this.sizer.style.gridTemplateColumns = `${frozenWidth}px ${this.colAt[table.cols]! - this.colAt[table.frozenCols ?? 0]!}px`;
    this.sizer.style.gridTemplateRows = `${frozenHeight}px ${this.rowAt[table.rows]! - this.rowAt[table.frozenRows ?? 0]!}px`;
    this.sizer.classList.toggle("no-lines", table.gridLines === false);
    this.sizer.setAttribute("aria-rowcount", String(table.rows + 1));
    this.sizer.setAttribute("aria-colcount", String(table.cols));
  }

  private range(at: Float64Array, from: number, to: number, first: number, last: number): [number, number] {
    let low = first;
    let high = last;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (at[middle + 1]! <= from) low = middle + 1;
      else high = middle;
    }
    let end = low;
    while (end < last && at[end]! < to) end++;
    return [low, end];
  }

  private draw(force = false) {
    if (!this.table) return;
    const { table, root } = this;
    const fr = Math.min(table.frozenRows ?? 0, table.rows);
    const fc = Math.min(table.frozenCols ?? 0, table.cols);
    const x = root.scrollLeft + this.colAt[fc]!;
    const y = root.scrollTop + this.rowAt[fr]!;
    const [c0, c1] = this.range(this.colAt, x - OVERSCAN, x + root.clientWidth + OVERSCAN, fc, table.cols);
    const [r0, r1] = this.range(this.rowAt, y - OVERSCAN, y + root.clientHeight + OVERSCAN, fr, table.rows);
    const key = `${c0},${c1},${r0},${r1}`;
    if (key === this.shown && !force) return;
    this.shown = key;
    const ox = this.colAt[fc]!;
    const oy = this.rowAt[fr]!;
    this.corner.replaceChildren(...this.line(-1, this.colHeads(0, fc, this.headWidth)), ...this.rowHeads(0, fr, HEAD_HEIGHT), ...this.cells(0, fr, 0, fc, -this.headWidth, -HEAD_HEIGHT));
    this.top.replaceChildren(...this.line(-1, this.colHeads(c0, c1, -ox)), ...this.cells(0, fr, c0, c1, ox, -HEAD_HEIGHT));
    this.left.replaceChildren(...this.rowHeads(r0, r1, -oy), ...this.cells(r0, r1, 0, fc, -this.headWidth, oy));
    this.body.replaceChildren(...this.cells(r0, r1, c0, c1, ox, oy), ...this.pictures(ox, oy));
  }

  private pictures(ox: number, oy: number) {
    return (this.table.pictures ?? []).map(({ show, top, left, width, height }) => {
      const node = typeof show === "string" ? el("img", { src: show, alt: "" }) : show;
      node.className = "grid-picture";
      node.style.cssText = `left:${left * this.zoom - ox}px;top:${top * this.zoom - oy}px;width:${width}px;height:${height}px;transform:scale(${this.zoom})`;
      return node;
    });
  }

  private *colHeads(from: number, to: number, shift: number) {
    for (let col = from; col < to; col++) {
      const width = this.colAt[col + 1]! - this.colAt[col]!;
      if (!width) continue;
      const node = el("div", { className: "head", textContent: this.table.headings?.[col] ?? colName(col), style: `left:${this.colAt[col]! + shift}px;top:0;width:${width}px;height:${HEAD_HEIGHT}px` });
      node.setAttribute("role", "columnheader");
      if (this.selected?.col === col) node.classList.add("on");
      yield node;
    }
  }

  private *rowHeads(from: number, to: number, shift: number) {
    for (let row = from; row < to; row++) {
      const height = this.rowAt[row + 1]! - this.rowAt[row]!;
      if (!height) continue;
      const node = el("div", { className: "head row", textContent: String(row + 1), style: `left:0;top:${this.rowAt[row]! + shift}px;width:${this.headWidth}px;height:${height}px` });
      node.setAttribute("role", "rowheader");
      if (this.selected?.row === row) node.classList.add("on");
      yield* this.line(row, [node]);
    }
  }

  private *cells(r0: number, r1: number, c0: number, c1: number, ox: number, oy: number) {
    const drawn = new Set<number>();
    for (const start of this.wide) {
      const merge = this.mergeAt.get(this.id(start.row, start.col))!;
      if (start.row < r1 && start.row + merge.rows > r0 && start.col < c1 && start.col + merge.cols > c0) {
        drawn.add(this.id(start.row, start.col));
        yield* this.line(start.row, this.cell(start.row, start.col, ox, oy));
      }
    }
    for (let row = r0; row < r1; row++) if (this.rowAt[row + 1] !== this.rowAt[row]) yield* this.line(row, this.rowCells(row, c0, c1, ox, oy, drawn));
  }

  /** Screen readers only find cells that sit in rows. The row itself takes no space. */
  private *line(row: number, nodes: Iterable<HTMLElement>) {
    const line = el("div", {}, ...nodes);
    line.setAttribute("role", "row");
    // The column headings count as the first row.
    line.setAttribute("aria-rowindex", String(row + 2));
    if (line.childElementCount) yield line;
  }

  private *rowCells(row: number, c0: number, c1: number, ox: number, oy: number, drawn: Set<number>) {
    // Long text that starts left of this pane can run into it.
    if (c0 > 0 && !this.table.cell(row, c0)?.text) {
      let from = c0 - 1;
      while (from > 0 && from > c0 - 30 && !this.table.cell(row, from)?.text) from--;
      const text = this.table.cell(row, from);
      if (text?.text && !text.numeric && !text.style?.wrap && !this.mergeAt.has(this.id(row, from))) yield* this.cell(row, from, ox, oy);
    }
    for (let col = c0; col < c1; col++) {
      const cover = this.covered.get(this.id(row, col));
      const at = cover ?? { row, col };
      const id = this.id(at.row, at.col);
      if (drawn.has(id)) continue;
      drawn.add(id);
      yield* this.cell(at.row, at.col, ox, oy);
    }
  }

  private *cell(row: number, col: number, ox: number, oy: number) {
    const { table, zoom, colAt, rowAt } = this;
    let cell = table.cell(row, col);
    // Nobody can read more than this in one cell, and measuring a megabyte of text for each would never end.
    if (cell && cell.text.length > 4000) cell = { ...cell, text: cell.text.slice(0, 4000) };
    const merge = this.mergeAt.get(this.id(row, col));
    const left = colAt[col]!;
    const top = rowAt[row]!;
    const width = colAt[Math.min(col + (merge?.cols ?? 1), table.cols)]! - left;
    const height = rowAt[Math.min(row + (merge?.rows ?? 1), table.rows)]! - top;
    if (!width || !height) return;
    const isSelected = this.selected?.row === row && this.selected.col === col;
    const style = cell?.style;
    if (!cell && !isSelected && !merge) return;
    const node = el("div", { className: "cell", style: `left:${left - ox}px;top:${top - oy}px;width:${width}px;height:${height}px` });
    node.setAttribute("role", "gridcell");
    node.setAttribute("aria-label", `${colName(col)}${row + 1}, ${cell?.text || "empty"}`);
    node.dataset.at = `${row},${col}`;
    const css = node.style;
    if (style) {
      if (style.fill) css.background = style.fill;
      if (style.bar) css.backgroundImage = barImage(style.bar);
      if (style.color) css.setProperty("--c", style.color);
      if (style.bold) css.fontWeight = "700";
      if (style.italic) css.fontStyle = "italic";
      if (style.underline || style.strike) css.textDecoration = `${style.underline ? "underline " : ""}${style.strike ? "line-through" : ""}`;
      if (style.font) css.fontFamily = `"${style.font}", system-ui, sans-serif`;
      if (style.fill) node.classList.add("filled");
      if (style.color) node.classList.add("tinted");
      style.borders?.forEach((border, side) => border && css.setProperty(["border-top", "border-right", "border-bottom", "border-left"][side]!, border));
      css.alignItems = style.vertical === "top" ? "flex-start" : style.vertical === "middle" ? "center" : "flex-end";
    }
    const size = (style?.size ? (style.size * 4) / 3 : FONT) * zoom;
    css.fontSize = px(size);
    const align = style?.align ?? (cell?.numeric ? "right" : "left");
    if (cell?.text) {
      const span = el("span", { textContent: cell.text });
      if (style?.wrap || (cell.text.includes("\n") && style?.wrap !== false)) {
        span.className = "wrapped";
        span.style.textAlign = align;
      } else {
        css.justifyContent = align === "right" ? "flex-end" : align === "center" ? "center" : "flex-start";
        // Long text runs over empty neighbours, and a number that doesn't fit shows as hashes, as in Excel.
        this.measure.font = `${style?.bold ? "700 " : ""}${size}px ${style?.font ? `"${style.font}", ` : ""}system-ui, sans-serif`;
        const needs = this.measure.measureText(cell.text).width + 6 * zoom;
        if (needs > width && !merge) {
          if (cell.numeric) span.textContent = "#".repeat(Math.max(1, Math.floor(width / (size * 0.62))));
          else if (align === "left") {
            let end = col + 1;
            while (end < table.cols && colAt[end]! - left < needs && !table.cell(row, end)?.text && !this.covered.has(this.id(row, end)) && !this.mergeAt.has(this.id(row, end))) end++;
            span.style.maxWidth = px(colAt[end]! - left - 3 * zoom);
            if (end > col + 1) node.classList.add("over");
          }
        }
      }
      if (style?.indent) span.style.paddingLeft = px(style.indent * 9 * zoom);
      node.append(span);
    }
    if (linkOf(cell)) node.classList.add("linked");
    if (this.hits.has(this.id(row, col))) node.classList.add("hit");
    if (isSelected) {
      node.classList.add("selected");
      node.setAttribute("aria-selected", "true");
    }
    yield node;
  }

  private click(event: MouseEvent) {
    const box = this.root.getBoundingClientRect();
    const x = event.clientX - box.left - this.headWidth;
    const y = event.clientY - box.top - HEAD_HEIGHT;
    if (x < 0 || y < 0) return;
    event.stopPropagation();
    const find = (at: Float64Array, value: number, scroll: number, frozen: number, count: number) => {
      const position = value < at[frozen]! ? value : value + scroll;
      const [index] = this.range(at, position, position, 0, count);
      return position <= at[count]! ? index : -1;
    };
    const col = find(this.colAt, x, this.root.scrollLeft, this.table.frozenCols ?? 0, this.table.cols);
    const row = find(this.rowAt, y, this.root.scrollTop, this.table.frozenRows ?? 0, this.table.rows);
    if (row < 0 || col < 0 || row >= this.table.rows || col >= this.table.cols) return send({ type: "tap" });
    const at = this.covered.get(this.id(row, col)) ?? { row, col };
    if (this.selected?.row === at.row && this.selected.col === at.col) {
      if (this.editing) this.edit();
      else {
        this.selected = undefined;
        this.bar.replaceChildren();
        this.draw(true);
        send({ type: "tap" });
      }
      return;
    }
    this.select(at.row, at.col);
  }

  private key(event: KeyboardEvent) {
    const steps: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Tab: [0, event.shiftKey ? -1 : 1] };
    const step = steps[event.key];
    if (event.target !== this.root) return;
    if (step && this.selected) {
      event.preventDefault();
      this.select(Math.min(this.table.rows - 1, Math.max(0, this.selected.row + step[0])), Math.min(this.table.cols - 1, Math.max(0, this.selected.col + step[1])));
    } else if (event.key === "Enter" && this.editing && this.selected) this.edit();
  }

  select(row: number, col: number, reveal = true) {
    this.selected = { row, col };
    if (reveal) this.reveal(row, col);
    this.draw(true);
    this.showBar();
  }

  private reveal(row: number, col: number) {
    const { root } = this;
    const fc = this.table.frozenCols ?? 0;
    const fr = this.table.frozenRows ?? 0;
    const viewWidth = root.clientWidth - this.headWidth - this.colAt[fc]!;
    const viewHeight = root.clientHeight - HEAD_HEIGHT - this.rowAt[fr]! - this.bottomSpace();
    if (col >= fc) {
      const from = this.colAt[col]! - this.colAt[fc]!;
      const to = this.colAt[col + 1]! - this.colAt[fc]!;
      if (from < root.scrollLeft) root.scrollLeft = from;
      else if (to > root.scrollLeft + viewWidth) root.scrollLeft = Math.min(from, to - viewWidth);
    }
    if (row >= fr) {
      const from = this.rowAt[row]! - this.rowAt[fr]!;
      const to = this.rowAt[row + 1]! - this.rowAt[fr]!;
      if (from < root.scrollTop) root.scrollTop = from;
      else if (to > root.scrollTop + viewHeight) root.scrollTop = to - viewHeight;
    }
  }

  private bottomSpace() {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bottom")) + 72 || 72;
  }

  /** The line under the sheet with the whole content of the chosen cell. */
  private showBar() {
    const { row, col } = this.selected!;
    const cell = this.table.cell(row, col);
    const ref = el("span", { className: "ref", textContent: `${colName(col)}${row + 1}` });
    const value = el("div", { className: "value", textContent: cell?.formula ? `=${cell.formula}` : (cell?.text ?? "") });
    if (!value.textContent) value.append(el("span", { className: "none", textContent: "Empty" }));
    this.bar.replaceChildren(ref, value);
    if (cell?.formula) value.append(el("span", { className: "none", textContent: `  ${cell.text || "saved without a result"}` }));
    const link = linkOf(cell);
    if (link) this.bar.append(el("a", { href: link, textContent: link.startsWith("#") ? "Go there" : "Open link" }));
    if (this.editing) {
      if (this.table.canEdit?.(row, col) && this.events.onMark) this.bar.append(this.marks(row, col, cell?.style));
      if (this.table.canEdit?.(row, col)) this.bar.append(el("button", { textContent: "Change", onclick: () => this.edit() }));
      else this.bar.append(el("span", { className: "none", textContent: cell?.formula ? "Calculated" : "Locked" }));
    }
  }

  private marks(row: number, col: number, style: Cell["style"]) {
    const button = (label: string, kind: Mark, look: string) => {
      const node = el("button", { textContent: label, style: look, onclick: () => this.events.onMark!(row, col, kind) });
      node.setAttribute("aria-label", kind[0]!.toUpperCase() + kind.slice(1));
      node.setAttribute("aria-pressed", String(style?.[kind] ?? false));
      return node;
    };
    return el("span", { className: "marks" }, button("B", "bold", "font-weight:700"), button("I", "italic", "font-style:italic"), button("U", "underline", "text-decoration:underline"));
  }

  private edit() {
    const at = this.selected;
    if (!at || !this.editing || !this.table.canEdit?.(at.row, at.col)) return;
    const input = el("input", { value: this.table.editValue?.(at.row, at.col) ?? "", autocomplete: "off", spellcheck: false });
    input.setAttribute("aria-label", `New value for ${colName(at.col)}${at.row + 1}`);
    const before = input.value;
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      if (keep && input.value !== before) this.events.onEdit?.(at.row, at.col, input.value);
      this.showBar();
      this.root.focus({ preventScroll: true });
    };
    input.oninput = () => send({ type: "dirty", dirty: true });
    input.onblur = () => finish(true);
    input.onkeydown = (event) => {
      if (event.key === "Enter") finish(true);
      if (event.key === "Escape") finish(false);
    };
    this.bar.replaceChildren(el("span", { className: "ref", textContent: `${colName(at.col)}${at.row + 1}` }), input, el("button", { textContent: "Done", onclick: () => finish(true) }));
    input.focus();
    input.select();
  }

  setHits(hits: { row: number; col: number }[]) {
    this.hits = new Set(hits.map(({ row, col }) => this.id(row, col)));
    this.draw(true);
  }

  private pinch() {
    let start: { distance: number; zoom: number } | undefined;
    const measure = (touches: TouchList) => {
      const [a, b] = [touches[0]!, touches[1]!];
      const box = this.root.getBoundingClientRect();
      return { distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2 - box.left, y: (a.clientY + b.clientY) / 2 - box.top };
    };
    this.root.addEventListener("touchstart", (event) => {
      if (event.touches.length === 2) start = { distance: measure(event.touches).distance, zoom: this.zoom };
    }, { passive: true });
    this.root.addEventListener("touchmove", (event) => {
      if (!start || event.touches.length !== 2) return;
      event.preventDefault();
      const now = measure(event.touches);
      this.setZoom((start.zoom * now.distance) / start.distance, now);
    }, { passive: false });
    this.root.addEventListener("touchend", () => (start = undefined), { passive: true });
  }
}
