// Works out spreadsheet formulas, for files saved without results and for cells that depend on an edit.
// It knows the everyday functions. Anything else throws `Unknown`, and the last saved value is shown instead.

export class CellError {
  constructor(readonly code: string) {}
}
export class Unknown extends Error {}

export type Value = number | string | boolean | null | CellError;
type Range = { sheet: number; top: number; left: number; bottom: number; right: number };
type Result = Value | Value[][];

export type Source = {
  sheet(name: string): number;
  cell(sheet: number, row: number, col: number): Value;
  /** The last used row and column, so whole-column ranges stay small. */
  extent(sheet: number): { row: number; col: number };
  /** The formula behind a defined name. */
  name(name: string): string | undefined;
  date1904(): boolean;
};

type Token = { type: "number" | "string" | "ref" | "name" | "op" | "error"; text: string };
type Node =
  | { kind: "value"; value: Value }
  | { kind: "ref"; sheet?: string; from: Point; to?: Point }
  | { kind: "name"; name: string }
  | { kind: "call"; name: string; args: (Node | undefined)[] }
  | { kind: "unary"; op: string; of: Node }
  | { kind: "binary"; op: string; a: Node; b: Node };
/** A whole column has no row and a whole row has no column. `$` marks the parts that stay put when a formula is shared. */
type Point = { row?: number; col?: number; rowFixed: boolean; colFixed: boolean };

const TOKEN = /\s+|("(?:[^"]|"")*")|(#(?:N\/A|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|NULL!))|((?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?(\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?|\$?[A-Z]{1,3}:\$?[A-Z]{1,3}|\$?\d+:\$?\d+)(?![\p{L}\p{N}_(.])|(\d+\.?\d*(?:E[+-]?\d+)?|\.\d+(?:E[+-]?\d+)?)|([\p{L}_\\][\p{L}\p{N}_.]*)|(<>|<=|>=|[-+*/^&=<>%(),;{}])/giuy;

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const match = TOKEN.exec(text);
    if (!match) throw new Unknown(text);
    const [, string, error, sheet, ref, number, name, op] = match;
    if (string !== undefined) out.push({ type: "string", text: string.slice(1, -1).replaceAll('""', '"') });
    else if (error) out.push({ type: "error", text: error.toUpperCase() });
    else if (ref) out.push({ type: "ref", text: (sheet ?? "") + ref.toUpperCase() });
    else if (number) out.push({ type: "number", text: number });
    else if (name) out.push({ type: "name", text: name });
    else if (op) out.push({ type: "op", text: op });
  }
  return out;
}

const LEVELS = [["=", "<>", "<", ">", "<=", ">="], ["&"], ["+", "-"], ["*", "/"], ["^"]];

function parse(text: string): Node {
  const tokens = tokenize(text);
  let at = 0;
  const is = (op: string) => tokens[at]?.type === "op" && tokens[at]!.text === op;
  const need = (op: string) => {
    if (!is(op)) throw new Unknown(text);
    at++;
  };
  const binary = (level: number): Node => {
    if (level === LEVELS.length) return postfix();
    let a = binary(level + 1);
    while (tokens[at]?.type === "op" && LEVELS[level]!.includes(tokens[at]!.text)) a = { kind: "binary", op: tokens[at++]!.text, a, b: binary(level + 1) };
    return a;
  };
  const postfix = (): Node => {
    let node = unary();
    while (is("%")) {
      at++;
      node = { kind: "unary", op: "%", of: node };
    }
    return node;
  };
  // A minus binds tighter than ^ in spreadsheets: -2^2 is 4.
  const unary = (): Node => {
    if (is("-") || is("+")) return { kind: "unary", op: tokens[at++]!.text, of: unary() };
    return primary();
  };
  const primary = (): Node => {
    const token = tokens[at++];
    if (!token) throw new Unknown(text);
    if (token.type === "number") return { kind: "value", value: Number(token.text) };
    if (token.type === "string") return { kind: "value", value: token.text };
    if (token.type === "error") return { kind: "value", value: new CellError(token.text) };
    if (token.type === "ref") return reference(token.text);
    if (token.type === "name") {
      if (!is("(")) {
        if (/^(true|false)$/i.test(token.text)) return { kind: "value", value: /^true$/i.test(token.text) };
        return { kind: "name", name: token.text };
      }
      at++;
      const args: (Node | undefined)[] = [];
      while (!is(")")) {
        args.push(is(",") || is(";") ? undefined : binary(0));
        if (is(",") || is(";")) {
          at++;
          if (is(")")) args.push(undefined);
        } else if (!is(")")) throw new Unknown(text);
      }
      at++;
      return { kind: "call", name: token.text.toUpperCase().replace(/^_XLFN\.(_XLWS\.)?/, ""), args };
    }
    if (token.text !== "(") throw new Unknown(text);
    const inner = binary(0);
    need(")");
    return inner;
  };
  const node = binary(0);
  if (at !== tokens.length) throw new Unknown(text);
  return node;
}

function reference(text: string): Node {
  const bang = text.lastIndexOf("!");
  const sheet = bang < 0 ? undefined : text.slice(0, bang).replace(/^'|'$/g, "").replaceAll("''", "'");
  const [from, to] = text.slice(bang + 1).split(":").map(point);
  return { kind: "ref", sheet, from: from!, to };
}

function point(text: string): Point {
  const [, colFixed, letters, rowFixed, digits] = /^(\$?)([A-Z]*)(\$?)(\d*)$/.exec(text)!;
  let col = 0;
  for (const letter of letters!) col = col * 26 + letter.charCodeAt(0) - 64;
  return { col: letters ? col - 1 : undefined, row: digits ? Number(digits) - 1 : undefined, colFixed: !!colFixed, rowFixed: !!rowFixed || (!letters && !!colFixed) };
}

export class Calculator {
  private parsed = new Map<string, Node>();

  constructor(private source: Source) {}

  /** `shift` moves the relative references of a shared formula from the cell that holds it to the one asking. */
  evaluate(formula: string, sheet: number, shift = { row: 0, col: 0 }): Value {
    let node = this.parsed.get(formula);
    if (!node) this.parsed.set(formula, (node = parse(formula)));
    // Pointing at an empty cell gives 0.
    return single(this.run(node, sheet, shift)) ?? 0;
  }

  /** The cells a plain reference points at, for charts. */
  area(reference: string): Range | undefined {
    const node = parse(reference);
    return node.kind === "ref" ? this.range(node, -1, { row: 0, col: 0 }) : undefined;
  }

  private range(node: Node & { kind: "ref" }, sheet: number, shift: { row: number; col: number }): Range {
    const at = node.sheet === undefined ? sheet : this.source.sheet(node.sheet);
    if (at < 0) throw new Unknown(node.sheet);
    const end = this.source.extent(at);
    const place = (p: Point) => ({ row: p.row === undefined ? undefined : p.row + (p.rowFixed ? 0 : shift.row), col: p.col === undefined ? undefined : p.col + (p.colFixed ? 0 : shift.col) });
    const a = place(node.from);
    const b = node.to ? place(node.to) : a;
    const rows = [a.row ?? 0, b.row ?? end.row].sort((x, y) => x - y);
    const cols = [a.col ?? 0, b.col ?? end.col].sort((x, y) => x - y);
    return { sheet: at, top: rows[0]!, bottom: rows[1]!, left: cols[0]!, right: cols[1]! };
  }

  private values(range: Range): Value[][] {
    const end = this.source.extent(range.sheet);
    const bottom = Math.max(range.top, Math.min(range.bottom, end.row));
    const right = Math.max(range.left, Math.min(range.right, end.col));
    if ((bottom - range.top + 1) * (right - range.left + 1) > 400_000) throw new Unknown("too many cells");
    return Array.from({ length: bottom - range.top + 1 }, (_, r) => Array.from({ length: right - range.left + 1 }, (_, c) => this.source.cell(range.sheet, range.top + r, range.left + c)));
  }

  private run(node: Node, sheet: number, shift: { row: number; col: number }): Result {
    const go = (next: Node) => this.run(next, sheet, shift);
    switch (node.kind) {
      case "value":
        return node.value;
      case "ref": {
        const range = this.range(node, sheet, shift);
        return node.to ? this.values(range) : this.source.cell(range.sheet, range.top, range.left);
      }
      case "name": {
        const formula = this.source.name(node.name);
        if (formula === undefined) throw new Unknown(node.name);
        return this.run(parse(formula), sheet, { row: 0, col: 0 });
      }
      case "unary": {
        return each(go(node.of), (value) => guard(() => (node.op === "%" ? num(value) / 100 : node.op === "-" ? -num(value) : value)));
      }
      case "binary": {
        const a = go(node.a);
        const b = go(node.b);
        return both(a, b, (x, y) => guard(() => operate(node.op, x, y)));
      }
      case "call": {
        const lazy = LAZY[node.name];
        if (lazy) return lazy(node.args.map((arg) => () => (arg ? go(arg) : null)));
        if (node.name === "ROW" || node.name === "COLUMN" || node.name === "ROWS" || node.name === "COLUMNS") {
          const arg = node.args[0];
          if (arg?.kind !== "ref") throw new Unknown(node.name);
          const range = this.range(arg, sheet, shift);
          return { ROW: range.top + 1, COLUMN: range.left + 1, ROWS: range.bottom - range.top + 1, COLUMNS: range.right - range.left + 1 }[node.name];
        }
        const run = FUNCTIONS[node.name];
        if (!run) throw new Unknown(node.name);
        // One cell passed to a function counts as a range: SUM skips text in it, but not text typed straight in.
        const args = node.args.map((arg) => {
          const value = arg ? go(arg) : null;
          return arg?.kind === "ref" && !Array.isArray(value) ? [[value]] : value;
        });
        return guard(() => run(args, this.source));
      }
    }
  }
}

// Values

const fail = (code: string): never => {
  throw new CellError(code);
};

/** Errors travel as values between cells and as exceptions inside one calculation. */
function guard<T extends Result>(work: () => T): T | CellError {
  try {
    return work();
  } catch (error) {
    if (error instanceof CellError) return error;
    throw error;
  }
}

const single = (result: Result): Value => (Array.isArray(result) ? (result[0]?.[0] ?? null) : result);
const each = (result: Result, work: (value: Value) => Value): Result => (Array.isArray(result) ? result.map((row) => row.map(work)) : work(result));

function both(a: Result, b: Result, work: (a: Value, b: Value) => Value): Result {
  if (!Array.isArray(a) && !Array.isArray(b)) return work(a, b);
  const rows = Math.max(Array.isArray(a) ? a.length : 1, Array.isArray(b) ? b.length : 1);
  const cols = Math.max(Array.isArray(a) ? a[0]!.length : 1, Array.isArray(b) ? b[0]!.length : 1);
  const pick = (from: Result, row: number, col: number): Value => {
    if (!Array.isArray(from)) return from;
    const line = from.length === 1 ? from[0]! : from[row];
    return line ? (line.length === 1 ? line[0]! : (line[col] ?? new CellError("#N/A"))) : new CellError("#N/A");
  };
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => work(pick(a, r, c), pick(b, r, c))));
}

function num(value: Value): number {
  if (value instanceof CellError) throw value;
  if (typeof value === "number") return value;
  if (value === null) return 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  const text = value.trim();
  const number = /^[-+]?[\d,]*\.?\d*(e[-+]?\d+)?%?$/i.test(text) && /\d/.test(text) ? Number(text.replaceAll(",", "").replace("%", "")) / (text.endsWith("%") ? 100 : 1) : NaN;
  return Number.isNaN(number) ? fail("#VALUE!") : number;
}

function str(value: Value): string {
  if (value instanceof CellError) throw value;
  if (value === null) return "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  // Fifteen digits is what spreadsheets keep, so 0.1+0.2 reads 0.3.
  return typeof value === "number" ? String(Number(value.toPrecision(15))) : value;
}

function bool(value: Value): boolean {
  if (typeof value === "string") {
    if (/^true$/i.test(value)) return true;
    if (/^false$/i.test(value)) return false;
    return fail("#VALUE!");
  }
  return num(value) !== 0;
}

/** Numbers sort before text, and text before TRUE and FALSE. */
function compare(a: Value, b: Value): number {
  if (a instanceof CellError) throw a;
  if (b instanceof CellError) throw b;
  const blank = (value: Value, other: Value): Value => (value === null ? (typeof other === "string" ? "" : typeof other === "boolean" ? false : 0) : value);
  const x = blank(a, b)!;
  const y = blank(b, a)!;
  const rank = (value: Value) => (typeof value === "number" ? 0 : typeof value === "string" ? 1 : 2);
  if (rank(x) !== rank(y)) return rank(x) - rank(y);
  if (typeof x === "string") {
    const [p, q] = [x.toLowerCase(), (y as string).toLowerCase()];
    return p < q ? -1 : p > q ? 1 : 0;
  }
  if (typeof x === "number" && Math.abs(x - (y as number)) < Math.abs(x) * 1e-15) return 0;
  return Number(x) - Number(y);
}

function operate(op: string, a: Value, b: Value): Value {
  switch (op) {
    case "+": {
      const sum = num(a) + num(b);
      // Tiny leftovers of binary fractions count as zero, as in Excel.
      return Math.abs(sum) < Math.abs(num(a)) * 1e-15 ? 0 : sum;
    }
    case "-": {
      const difference = num(a) - num(b);
      return Math.abs(difference) < Math.abs(num(a)) * 1e-15 ? 0 : difference;
    }
    case "*":
      return num(a) * num(b);
    case "/":
      return num(b) === 0 ? fail("#DIV/0!") : num(a) / num(b);
    case "^":
      return finite(num(a) ** num(b));
    case "&":
      return str(a) + str(b);
    case "=":
      return compare(a, b) === 0;
    case "<>":
      return compare(a, b) !== 0;
    case "<":
      return compare(a, b) < 0;
    case ">":
      return compare(a, b) > 0;
    case "<=":
      return compare(a, b) <= 0;
    default:
      return compare(a, b) >= 0;
  }
}

const finite = (value: number) => (Number.isFinite(value) ? value : fail("#NUM!"));

/** Every number in the arguments. Text and TRUE inside a range don't count, but typed straight in they do. */
function numbers(args: Result[]): number[] {
  return args.flatMap((arg) => {
    if (!Array.isArray(arg)) return arg === null ? [] : [num(arg)];
    return arg.flat().flatMap((value) => {
      if (value instanceof CellError) throw value;
      return typeof value === "number" ? [value] : [];
    });
  });
}

const flat = (arg: Result | undefined): Value[] => (Array.isArray(arg) ? arg.flat() : [arg ?? null]);
const one = (args: Result[], i: number): Value => single(args[i] ?? null);
const given = (args: Result[], i: number) => args[i] !== undefined && args[i] !== null;

/** Conditions like ">=10", "north*" or a plain value, as SUMIF and COUNTIF take them. */
function matcher(condition: Value): (value: Value) => boolean {
  if (typeof condition !== "string") return (value) => value !== null && typeof value === typeof condition && compare(value, condition) === 0;
  const [, op = "", rest = ""] = /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(condition)!;
  const number = rest.trim() !== "" && !Number.isNaN(Number(rest)) ? Number(rest) : undefined;
  if (op && op !== "=" && op !== "<>") {
    return (value) => {
      if (value === null || value instanceof CellError || typeof value !== (number === undefined ? "string" : "number")) return false;
      const order = compare(value, number ?? rest);
      return op === "<" ? order < 0 : op === ">" ? order > 0 : op === "<=" ? order <= 0 : order >= 0;
    };
  }
  const pattern = new RegExp(`^${rest.replace(/~([*?~])|[.*+?^${}()|[\]\\]/g, (all, escaped: string) => (escaped ? `\\${escaped}` : all === "*" ? ".*" : all === "?" ? "." : `\\${all}`))}$`, "is");
  const equal = (value: Value) => {
    if (value instanceof CellError) return false;
    if (number !== undefined) return typeof value === "number" ? value === number : typeof value === "string" && value.trim() !== "" && Number(value) === number;
    return rest === "" ? value === null || value === "" : typeof value === "string" ? pattern.test(value) : typeof value === "boolean" && str(value) === rest.toUpperCase();
  };
  return op === "<>" ? (value) => !equal(value) : equal;
}

/** The positions where every range meets its condition: SUMIFS and its relatives. */
function matches(pairs: Result[]): number[] {
  const tests: { values: Value[]; test: (value: Value) => boolean }[] = [];
  for (let i = 0; i + 1 < pairs.length; i += 2) tests.push({ values: flat(pairs[i]), test: matcher(single(pairs[i + 1]!)) });
  return (tests[0]?.values ?? []).flatMap((_, i) => (tests.every(({ values, test }) => test(values[i] ?? null)) ? [i] : []));
}

const picked = (from: Result | undefined, at: number[]) => {
  const values = flat(from);
  return at.flatMap((i) => (values[i] instanceof CellError ? fail((values[i] as CellError).code) : typeof values[i] === "number" ? [values[i] as number] : []));
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const mean = (values: number[]) => (values.length ? sum(values) / values.length : fail("#DIV/0!"));
const spread = (values: number[], less: number) => (values.length > less ? sum(values.map((v) => (v - mean(values)) ** 2)) / (values.length - less) : fail("#DIV/0!"));

function round(value: number, digits: number, how: (x: number) => number) {
  const scale = 10 ** Math.trunc(digits);
  const scaled = Number((Math.abs(value) * scale).toPrecision(15));
  return (Math.sign(value) * how(scaled)) / scale;
}

// Dates are days counted from 1900, with the 29 February 1900 that never was.

const DAY = 86_400_000;
const epoch = (source: Source) => (source.date1904() ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30));
const toSerial = (time: number, source: Source) => (time - epoch(source)) / DAY;
const toDate = (serial: number, source: Source) => (serial < 0 ? fail("#NUM!") : new Date(epoch(source) + Math.floor(serial) * DAY));
const now = () => {
  const date = new Date();
  return date.getTime() - date.getTimezoneOffset() * 60_000;
};

function monthsLater(serial: number, months: number, source: Source, end: boolean) {
  const date = toDate(serial, source);
  const target = date.getUTCMonth() + Math.trunc(months);
  const last = new Date(Date.UTC(date.getUTCFullYear(), target + 1, 0)).getUTCDate();
  return toSerial(Date.UTC(date.getUTCFullYear(), target, end ? last : Math.min(last, date.getUTCDate())), source);
}

/** Where a value is in a list. Sorted lists give the last entry not past it. */
function position(wanted: Value, list: Value[], mode: number): number {
  if (wanted instanceof CellError) throw wanted;
  if (mode === 0) {
    const test = typeof wanted === "string" && /[*?~]/.test(wanted) ? matcher(wanted) : (value: Value) => value !== null && !(value instanceof CellError) && typeof value === typeof wanted && compare(value, wanted) === 0;
    return list.findIndex(test);
  }
  let best = -1;
  for (let i = 0; i < list.length; i++) {
    const value = list[i]!;
    if (value === null || value instanceof CellError || typeof value !== typeof wanted) continue;
    const order = compare(value, wanted);
    if (mode > 0 ? order <= 0 : order >= 0) best = i;
    else break;
  }
  return best;
}

type Call = (args: Result[], source: Source) => Result;
const math = (work: (...values: number[]) => number): Call => (args) => finite(work(...args.map((arg) => num(single(arg)))));
const text = (work: (...values: string[]) => Value): Call => (args) => work(...args.map((arg) => str(single(arg))));

/** These look at only the arguments they need, so an error in the branch not taken stays hidden. */
const LAZY: Record<string, (args: (() => Result)[]) => Result> = {
  IF: ([test, yes, no]) => {
    const result = guard(() => bool(single(test!())));
    if (result instanceof CellError) return result;
    return result ? (yes?.() ?? 0) : no ? (no() ?? 0) : false;
  },
  IFS: (args) => {
    for (let i = 0; i + 1 < args.length; i += 2) {
      const result = guard(() => bool(single(args[i]!())));
      if (result instanceof CellError) return result;
      if (result) return args[i + 1]!();
    }
    return new CellError("#N/A");
  },
  IFERROR: ([value, other]) => {
    const result = value!();
    return single(result) instanceof CellError ? (other?.() ?? "") : result;
  },
  IFNA: ([value, other]) => {
    const result = value!();
    const first = single(result);
    return first instanceof CellError && first.code === "#N/A" ? (other?.() ?? "") : result;
  },
  CHOOSE: ([index, ...rest]) => {
    const at = guard(() => num(single(index!())));
    return at instanceof CellError ? at : (rest[Math.trunc(at) - 1]?.() ?? new CellError("#VALUE!"));
  },
  ISERROR: ([value]) => single(value!()) instanceof CellError,
  ISERR: ([value]) => {
    const result = single(value!());
    return result instanceof CellError && result.code !== "#N/A";
  },
  ISNA: ([value]) => {
    const result = single(value!());
    return result instanceof CellError && result.code === "#N/A";
  },
  ISBLANK: ([value]) => single(value!()) === null,
  ISNUMBER: ([value]) => typeof single(value!()) === "number",
  ISTEXT: ([value]) => typeof single(value!()) === "string",
};

const FUNCTIONS: Record<string, Call> = {
  SUM: (args) => sum(numbers(args)),
  AVERAGE: (args) => mean(numbers(args)),
  MIN: (args) => numbers(args).reduce((a, b) => Math.min(a, b), Infinity) as number,
  MAX: (args) => numbers(args).reduce((a, b) => Math.max(a, b), -Infinity) as number,
  PRODUCT: (args) => numbers(args).reduce((a, b) => a * b, 1),
  COUNT: (args) => args.flatMap((arg) => (Array.isArray(arg) ? arg.flat() : [guard(() => num(arg))])).filter((value) => typeof value === "number").length,
  COUNTA: (args) => args.flatMap((arg) => flat(arg)).filter((value) => value !== null).length,
  COUNTBLANK: ([range]) => flat(range).filter((value) => value === null || value === "").length,
  MEDIAN: (args) => {
    const sorted = numbers(args).sort((a, b) => a - b);
    if (!sorted.length) return fail("#NUM!");
    const middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  },
  STDEV: (args) => Math.sqrt(spread(numbers(args), 1)),
  "STDEV.S": (args) => Math.sqrt(spread(numbers(args), 1)),
  STDEVP: (args) => Math.sqrt(spread(numbers(args), 0)),
  "STDEV.P": (args) => Math.sqrt(spread(numbers(args), 0)),
  VAR: (args) => spread(numbers(args), 1),
  "VAR.S": (args) => spread(numbers(args), 1),
  LARGE: ([range, k]) => numbers([range!]).sort((a, b) => b - a)[num(single(k!)) - 1] ?? fail("#NUM!"),
  SMALL: ([range, k]) => numbers([range!]).sort((a, b) => a - b)[num(single(k!)) - 1] ?? fail("#NUM!"),
  RANK: ([value, range, up]) => {
    const wanted = num(single(value!));
    const all = numbers([range!]);
    return all.includes(wanted) ? all.filter((v) => (up && num(single(up)) ? v < wanted : v > wanted)).length + 1 : fail("#N/A");
  },
  SUMPRODUCT: (args) => {
    const lists = args.map(flat);
    if (lists.some((list) => list.length !== lists[0]!.length)) return fail("#VALUE!");
    return sum(lists[0]!.map((_, i) => lists.reduce((product, list) => product * (list[i] instanceof CellError ? num(list[i]!) : typeof list[i] === "number" ? (list[i] as number) : 0), 1)));
  },
  SUMIF: ([range, condition, from]) => sum(picked(from ?? range, matches([range!, condition!]))),
  AVERAGEIF: ([range, condition, from]) => mean(picked(from ?? range, matches([range!, condition!]))),
  COUNTIF: ([range, condition]) => matches([range!, condition!]).length,
  SUMIFS: ([from, ...pairs]) => sum(picked(from, matches(pairs))),
  AVERAGEIFS: ([from, ...pairs]) => mean(picked(from, matches(pairs))),
  COUNTIFS: (pairs) => matches(pairs).length,
  MAXIFS: ([from, ...pairs]) => Math.max(0, ...picked(from, matches(pairs))),
  MINIFS: ([from, ...pairs]) => {
    const all = picked(from, matches(pairs));
    return all.length ? Math.min(...all) : 0;
  },

  ABS: math(Math.abs),
  INT: math(Math.floor),
  SIGN: math(Math.sign),
  SQRT: math(Math.sqrt),
  EXP: math(Math.exp),
  LN: math(Math.log),
  LOG10: math(Math.log10),
  LOG: math((value, base = 10) => Math.log(value) / Math.log(base)),
  POWER: math((a, b) => a ** b),
  MOD: math((a, b) => (b === 0 ? fail("#DIV/0!") : a - b * Math.floor(a / b))),
  PI: () => Math.PI,
  SIN: math(Math.sin),
  COS: math(Math.cos),
  TAN: math(Math.tan),
  RADIANS: math((value) => (value * Math.PI) / 180),
  DEGREES: math((value) => (value * 180) / Math.PI),
  ROUND: math((value, digits = 0) => round(value, digits, Math.round)),
  ROUNDUP: math((value, digits = 0) => round(value, digits, Math.ceil)),
  ROUNDDOWN: math((value, digits = 0) => round(value, digits, Math.floor)),
  TRUNC: math((value, digits = 0) => round(value, digits, Math.floor)),
  CEILING: math((value, step) => (step === 0 ? 0 : Math.ceil(Number((value / step).toPrecision(15))) * step)),
  FLOOR: math((value, step) => (step === 0 ? fail("#DIV/0!") : Math.floor(Number((value / step).toPrecision(15))) * step)),
  EVEN: math((value) => Math.sign(value) * Math.ceil(Math.abs(value) / 2) * 2),
  ODD: math((value) => (value < 0 ? -1 : 1) * (Math.ceil((Math.abs(value) + 1) / 2) * 2 - 1)),
  PMT: math((rate, count, present, future = 0, early = 0) => {
    if (rate === 0) return -(present + future) / count;
    const growth = (1 + rate) ** count;
    return (-rate * (present * growth + future)) / ((growth - 1) * (1 + rate * early));
  }),

  AND: (args) => args.flatMap((arg) => flat(arg)).filter((value) => value !== null && typeof value !== "string").every(bool),
  OR: (args) => args.flatMap((arg) => flat(arg)).filter((value) => value !== null && typeof value !== "string").some(bool),
  XOR: (args) => args.flatMap((arg) => flat(arg)).filter((value) => value !== null && typeof value !== "string").filter(bool).length % 2 === 1,
  NOT: (args) => !bool(one(args, 0)),
  TRUE: () => true,
  FALSE: () => false,
  NA: () => fail("#N/A"),
  N: (args) => (typeof one(args, 0) === "string" ? 0 : num(one(args, 0))),

  LEN: text((value) => value.length),
  LOWER: text((value) => value.toLowerCase()),
  UPPER: text((value) => value.toUpperCase()),
  PROPER: text((value) => value.toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase())),
  TRIM: text((value) => value.trim().replace(/ +/g, " ")),
  EXACT: text((a, b) => a === b),
  LEFT: (args) => str(one(args, 0)).slice(0, given(args, 1) ? num(one(args, 1)) : 1),
  RIGHT: (args) => {
    const count = given(args, 1) ? num(one(args, 1)) : 1;
    return count ? str(one(args, 0)).slice(-count) : "";
  },
  MID: (args) => str(one(args, 0)).slice(num(one(args, 1)) - 1, num(one(args, 1)) - 1 + num(one(args, 2))),
  REPT: (args) => str(one(args, 0)).repeat(Math.min(32767, Math.max(0, num(one(args, 1))))),
  FIND: (args) => {
    const at = str(one(args, 1)).indexOf(str(one(args, 0)), given(args, 2) ? num(one(args, 2)) - 1 : 0);
    return at < 0 ? fail("#VALUE!") : at + 1;
  },
  SEARCH: (args) => {
    if (/[*?~]/.test(str(one(args, 0)))) throw new Unknown("SEARCH with a pattern");
    const at = str(one(args, 1)).toLowerCase().indexOf(str(one(args, 0)).toLowerCase(), given(args, 2) ? num(one(args, 2)) - 1 : 0);
    return at < 0 ? fail("#VALUE!") : at + 1;
  },
  SUBSTITUTE: (args) => {
    const [value, old, next] = [str(one(args, 0)), str(one(args, 1)), str(one(args, 2))];
    if (!old) return value;
    if (!given(args, 3)) return value.replaceAll(old, () => next);
    let count = num(one(args, 3));
    return value.replaceAll(old, (all) => (--count === 0 ? next : all));
  },
  REPLACE: (args) => {
    const value = str(one(args, 0));
    const start = num(one(args, 1)) - 1;
    return value.slice(0, start) + str(one(args, 3)) + value.slice(start + num(one(args, 2)));
  },
  CONCATENATE: (args) => args.map((arg) => str(single(arg))).join(""),
  CONCAT: (args) => args.flatMap((arg) => flat(arg)).map(str).join(""),
  TEXTJOIN: ([between, skip, ...rest]) =>
    rest.flatMap((arg) => flat(arg)).map(str).filter((value) => value !== "" || !bool(single(skip!))).join(str(single(between!))),
  VALUE: (args) => num(one(args, 0)),

  TODAY: (_, source) => Math.floor(toSerial(now(), source)),
  NOW: (_, source) => toSerial(now(), source),
  DATE: (args, source) => {
    const year = num(one(args, 0));
    return toSerial(Date.UTC(year < 1900 ? year + 1900 : year, num(one(args, 1)) - 1, num(one(args, 2))), source);
  },
  YEAR: (args, source) => toDate(num(one(args, 0)), source).getUTCFullYear(),
  MONTH: (args, source) => toDate(num(one(args, 0)), source).getUTCMonth() + 1,
  DAY: (args, source) => toDate(num(one(args, 0)), source).getUTCDate(),
  WEEKDAY: (args, source) => {
    const day = toDate(num(one(args, 0)), source).getUTCDay();
    const type = given(args, 1) ? num(one(args, 1)) : 1;
    if (type === 1) return day + 1;
    if (type === 2) return ((day + 6) % 7) + 1;
    if (type === 3) return (day + 6) % 7;
    throw new Unknown("WEEKDAY");
  },
  HOUR: (args) => Math.floor(((num(one(args, 0)) % 1) * 86400 + 0.5) / 3600) % 24,
  MINUTE: (args) => Math.floor(((num(one(args, 0)) % 1) * 86400 + 0.5) / 60) % 60,
  SECOND: (args) => Math.floor((num(one(args, 0)) % 1) * 86400 + 0.5) % 60,
  TIME: (args) => ((num(one(args, 0)) * 3600 + num(one(args, 1)) * 60 + num(one(args, 2))) / 86400) % 1,
  DAYS: (args) => Math.trunc(num(one(args, 0))) - Math.trunc(num(one(args, 1))),
  EDATE: (args, source) => monthsLater(num(one(args, 0)), num(one(args, 1)), source, false),
  EOMONTH: (args, source) => monthsLater(num(one(args, 0)), num(one(args, 1)), source, true),

  MATCH: (args) => {
    const at = position(one(args, 0), flat(args[1]), given(args, 2) ? Math.sign(num(one(args, 2))) : 1);
    return at < 0 ? fail("#N/A") : at + 1;
  },
  INDEX: (args) => {
    const table = Array.isArray(args[0]) ? args[0] : [[one(args, 0)]];
    let row = num(one(args, 1));
    let col = given(args, 2) ? num(one(args, 2)) : 0;
    // With one number and a single row, the number is a column.
    if (args.length < 3 && table.length === 1) [row, col] = [1, row];
    if (row === 0 && table.length > 1) return table.map((line) => [line[Math.max(0, col - 1)] ?? null]);
    if (col === 0 && table[0]!.length > 1) return [table[Math.max(0, row - 1)] ?? fail("#REF!")];
    const line = table[Math.max(1, row) - 1] ?? fail("#REF!");
    return Math.max(1, col) > line.length ? fail("#REF!") : line[Math.max(1, col) - 1]!;
  },
  VLOOKUP: (args) => {
    const table = args[1] as Value[][];
    const at = position(one(args, 0), table.map((row) => row[0]!), !given(args, 3) || bool(one(args, 3)) ? 1 : 0);
    if (at < 0) return fail("#N/A");
    const col = num(one(args, 2)) - 1;
    return col >= table[at]!.length ? fail("#REF!") : table[at]![col]!;
  },
  HLOOKUP: (args) => {
    const table = args[1] as Value[][];
    const at = position(one(args, 0), table[0]!, !given(args, 3) || bool(one(args, 3)) ? 1 : 0);
    if (at < 0) return fail("#N/A");
    return (table[num(one(args, 2)) - 1] ?? fail("#REF!"))[at]!;
  },
  XLOOKUP: (args) => {
    if (given(args, 4) || given(args, 5)) throw new Unknown("XLOOKUP with modes");
    const at = position(one(args, 0), flat(args[1]), 0);
    if (at >= 0) return flat(args[2])[at] ?? null;
    return args[3] !== undefined ? single(args[3]) : fail("#N/A");
  },
};
for (const name of ["MIN", "MAX"]) {
  const run = FUNCTIONS[name]!;
  // No numbers at all gives 0.
  FUNCTIONS[name] = (args, source) => {
    const result = run(args, source) as number;
    return Number.isFinite(result) ? result : 0;
  };
}
