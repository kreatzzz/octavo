// Colours that depend on what a cell holds: Excel's conditional formatting.
// A rule that uses something the calculator doesn't know is left out, never guessed.
import { CellError, type Value } from "./formula";
import { type CellStyle, colName, parseRef } from "./table";
import { attr, child, children, descendants } from "./zip";

type Area = { top: number; left: number; bottom: number; right: number };
type Rule = { areas: Area[]; priority: number; stop: boolean; style(row: number, col: number): CellStyle | undefined };
export type Sheet = {
  value(row: number, col: number): Value;
  evaluate(formula: string, shift?: { row: number; col: number }): Value;
  extent: { row: number; col: number };
  /** The numbered styles that rules point at. */
  styles: CellStyle[];
  readStyle(node: Element): CellStyle;
  color(node: Element | undefined): string | undefined;
};

const OPERATORS: Record<string, string> = { equal: "=", notEqual: "<>", greaterThan: ">", greaterThanOrEqual: ">=", lessThan: "<", lessThanOrEqual: "<=" };
const MAX_CELLS = 200_000;

/** The style a cell gets from the rules of its sheet, or nothing when no rule covers it. */
export function conditional(doc: Element | Document, sheet: Sheet) {
  const extra = new Map(descendants(doc, "cfRule").flatMap((node) => (attr(node, "id") ? [[attr(node, "id")!, node] as const] : [])));
  const rules = descendants(doc, "conditionalFormatting")
    .flatMap((group) => {
      const areas = (attr(group, "sqref") ?? child(group, "sqref")?.textContent ?? "").trim().split(/\s+/).filter(Boolean).map(area);
      return areas.length ? children(group, "cfRule").flatMap((node) => read(node, areas, sheet, extra) ?? []) : [];
    })
    .sort((a, b) => a.priority - b.priority);
  if (!rules.length) return;
  const covers = (rule: Rule, row: number, col: number) => rule.areas.some((a) => row >= a.top && row <= a.bottom && col >= a.left && col <= a.right);
  return {
    covers: (row: number, col: number) => rules.some((rule) => covers(rule, row, col)),
    style(row: number, col: number): CellStyle | undefined {
      let out: CellStyle | undefined;
      for (const rule of rules) {
        if (!covers(rule, row, col)) continue;
        const style = rule.style(row, col);
        if (!style) continue;
        // The first rule to say something about a property wins.
        out = { ...style, ...out };
        if (rule.stop) break;
      }
      return out;
    },
  };
}

function area(text: string): Area {
  const [from, to = from] = text.replaceAll("$", "").split(":").map(parseRef);
  return { top: from!.row, left: from!.col, bottom: to!.row, right: to!.col };
}

function read(node: Element, areas: Area[], sheet: Sheet, extra: Map<string, Element>): Rule | undefined {
  const type = attr(node, "type") ?? "";
  const inline = child(node, "dxf");
  const look = inline ? sheet.readStyle(inline) : sheet.styles[Number(attr(node, "dxfId") ?? NaN)];
  const rule = (style: Rule["style"]): Rule => ({ areas, priority: Number(attr(node, "priority") ?? 1e9), stop: attr(node, "stopIfTrue") === "1", style });
  const when = (test: (row: number, col: number) => boolean) => (look ? rule((row, col) => (attempt(() => test(row, col)) ? look : undefined)) : undefined);
  const { top, left } = areas[0]!;
  const here = colName(left) + (top + 1);
  const holds = (formula: string) => when((row, col) => {
    const value = sheet.evaluate(formula, { row: row - top, col: col - left });
    return typeof value === "number" ? value !== 0 : value === true;
  });
  const formulas = [...children(node, "formula"), ...children(node, "f")].map((f) => f.textContent ?? "");
  const numbers = once(() => everything(areas, sheet).filter((value): value is number => typeof value === "number").sort((a, b) => a - b));
  const number = (row: number, col: number, test: (value: number) => boolean) => {
    const value = sheet.value(row, col);
    return typeof value === "number" && test(value);
  };

  switch (type) {
    case "cellIs": {
      const operator = attr(node, "operator") ?? "";
      const [a = "0", b = "0"] = formulas;
      if (operator === "between") return holds(`AND(${here}>=MIN(${a},${b}),${here}<=MAX(${a},${b}))`);
      if (operator === "notBetween") return holds(`OR(${here}<MIN(${a},${b}),${here}>MAX(${a},${b}))`);
      return OPERATORS[operator] ? holds(`${here}${OPERATORS[operator]}(${a})`) : undefined;
    }
    case "top10": {
      const rank = Number(attr(node, "rank") ?? 10);
      const bottom = attr(node, "bottom") === "1";
      const limit = once(() => {
        const all = numbers();
        const count = Math.min(all.length, attr(node, "percent") === "1" ? Math.max(1, Math.floor((all.length * rank) / 100)) : rank);
        return all.at(bottom ? count - 1 : -count) ?? NaN;
      });
      return when((row, col) => number(row, col, (value) => (bottom ? value <= limit() : value >= limit())));
    }
    case "aboveAverage": {
      const above = attr(node, "aboveAverage") !== "0";
      const equal = attr(node, "equalAverage") === "1";
      const limit = once(() => {
        const all = numbers();
        const mean = all.reduce((sum, value) => sum + value, 0) / all.length;
        const spread = Math.sqrt(all.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, all.length - 1));
        return mean + (above ? 1 : -1) * spread * Number(attr(node, "stdDev") ?? 0);
      });
      return when((row, col) => number(row, col, (value) => (equal && value === limit()) || (above ? value > limit() : value < limit())));
    }
    case "duplicateValues":
    case "uniqueValues": {
      const key = (value: Value) => (value === null || value === "" || value instanceof CellError ? undefined : `${typeof value} ${value}`.toLowerCase());
      const counts = once(() => {
        const out = new Map<string | undefined, number>();
        for (const value of everything(areas, sheet)) out.set(key(value), (out.get(key(value)) ?? 0) + 1);
        return out;
      });
      return when((row, col) => {
        const name = key(sheet.value(row, col));
        return name !== undefined && counts().get(name)! > 1 === (type === "duplicateValues");
      });
    }
    case "colorScale": {
      const scale = child(node, "colorScale");
      const colors = children(scale, "color").map(sheet.color);
      const stops = once(() => children(scale, "cfvo").map((stop) => point(stop, numbers(), sheet)));
      return rule((row, col) => attempt(() => {
        const value = sheet.value(row, col);
        if (typeof value !== "number" || !colors.length) return;
        const at = stops();
        let i = 0;
        while (i < at.length - 2 && value > at[i + 1]!) i++;
        const span = at[i + 1]! - at[i]!;
        const share = span > 0 ? Math.min(1, Math.max(0, (value - at[i]!) / span)) : 0;
        const [from, to] = [colors[i], colors[i + 1]];
        return from && to ? { fill: mix(from, to, share) } : undefined;
      }));
    }
    case "dataBar": {
      const bar = child(node, "dataBar");
      const color = sheet.color(child(bar, "color"));
      // The newer kind of bar starts at zero and grows to the left for negative numbers.
      const linked = descendants(node, "id")[0]?.textContent?.trim();
      const newer = linked ? child(extra.get(linked), "dataBar") : undefined;
      const negative = sheet.color(child(newer, "negativeFillColor")) ?? color;
      const ends = once(() => {
        const [low = NaN, high = NaN] = children(bar, "cfvo").map((stop) => point(stop, numbers(), sheet));
        const auto = (i: number) => attr(children(newer, "cfvo")[i], "type")?.startsWith("auto");
        return { low: auto(0) ? Math.min(0, low) : low, high: auto(1) ? Math.max(0, high) : high };
      });
      if (!color) return;
      return rule((row, col) => attempt(() => {
        const value = sheet.value(row, col);
        const { low, high } = ends();
        if (typeof value !== "number" || !(high > low)) return;
        const share = (x: number) => Math.min(1, Math.max(0, (x - low) / (high - low)));
        if (newer) return { bar: { from: share(Math.min(0, value)), to: share(Math.max(0, value)), color: value < 0 ? negative! : color } };
        const [min, max] = [Number(attr(bar, "minLength") ?? 10) / 100, Number(attr(bar, "maxLength") ?? 90) / 100];
        return { bar: { from: 0, to: min + share(value) * (max - min), color } };
      }));
    }
    case "iconSet":
      return;
    default:
      // Every other kind comes with a formula that says when it applies.
      return formulas[0] ? holds(formulas[0]) : undefined;
  }
}

/** Where a colour scale or bar has one of its stops. */
function point(node: Element, numbers: number[], sheet: Sheet): number {
  const first = numbers[0] ?? NaN;
  const last = numbers.at(-1) ?? NaN;
  const type = attr(node, "type");
  if (type === "min") return first;
  if (type === "max") return last;
  const value = Number(sheet.evaluate(attr(node, "val") ?? "0"));
  if (type === "percent") return first + ((last - first) * value) / 100;
  if (type !== "percentile") return value;
  const at = ((numbers.length - 1) * value) / 100;
  const below = numbers[Math.floor(at)] ?? NaN;
  return below + ((numbers[Math.ceil(at)] ?? NaN) - below) * (at % 1);
}

function everything(areas: Area[], sheet: Sheet): Value[] {
  const out: Value[] = [];
  for (const a of areas)
    for (let row = a.top; row <= Math.min(a.bottom, sheet.extent.row); row++)
      for (let col = a.left; col <= Math.min(a.right, sheet.extent.col); col++) {
        if (out.length >= MAX_CELLS) throw new Error("too many cells");
        out.push(sheet.value(row, col));
      }
  return out;
}

function mix(from: string, to: string, share: number) {
  const channel = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16);
  return `#${[1, 3, 5].map((at) => Math.round(channel(from, at) + (channel(to, at) - channel(from, at)) * share).toString(16).padStart(2, "0")).join("")}`;
}

function attempt<T>(work: () => T): T | undefined {
  try {
    return work();
  } catch {
    return;
  }
}

function once<T>(work: () => T): () => T {
  let kept: { value: T } | undefined;
  return () => (kept ??= { value: work() }).value;
}
