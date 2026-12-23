// Expected values were compared with LibreOffice, except where it and Excel disagree: there Excel is followed.
import { expect, test } from "bun:test";
import { Calculator, CellError, type Value } from "./formula";

const day = (iso: string) => Date.parse(iso) / 86_400_000 + 25569;
const cells: Value[][] = [
  ["North", "Paper", 10, 2.5, null, day("2024-02-29")],
  ["South", "Ink", 3, 19.99, null, true],
  ["north", "Glue", 0, 4, null, "12"],
  ["East", "Paper", 7.5, -2, null, new CellError("#DIV/0!")],
  ["West", null, 12, 100, null, null],
];
const calculator = new Calculator({
  sheet: (name) => (name === "Data 1" ? 0 : -1),
  cell: (_, row, col) => cells[row]?.[col] ?? null,
  extent: () => ({ row: 4, col: 5 }),
  name: (name) => (name === "Prices" ? "'Data 1'!$D$1:$D$5" : undefined),
  date1904: () => false,
});
const run = (formula: string, shift?: { row: number; col: number }) => {
  const value = calculator.evaluate(formula, 0, shift);
  return value instanceof CellError ? value.code : value;
};

const right: [string, string | number | boolean][] = [
  ["-2^2", 4], ["2^3^2", 64], ["50%*4", 2], ["0.1+0.2-0.3", 0], ['"a"&1.5&TRUE', "a1.5TRUE"], ['"3"+4', 7], ['"a"="A"', true], ["(1+2)*3-4/2", 7],
  ["SUM(C1:C5)", 32.5], ["SUM(C:C)", 32.5], ["SUM(Prices)", 124.49], ["SUM('Data 1'!C1,1)", 11], ["SUM(F2,F3,1)", 1], ['SUM("3",TRUE)', 4], ["SUM(F1:F5)", "#DIV/0!"], ['COUNT(1,"2","x")', 2],
  ["AVERAGE(E1:E5)", "#DIV/0!"], ["MAX(E1:E5)", 0], ["MEDIAN(C1:C5)", 7.5], ["RANK(C1,C1:C5)", 2], ['SUMPRODUCT((A1:A5="North")*C1:C5)', 10],
  ['SUMIF(A1:A5,"north*",C1:C5)', 10], ['COUNTIF(C1:C5,">3")', 3], ['SUMIFS(C1:C5,B1:B5,"Paper",D1:D5,">0")', 10], ['COUNTIF(B1:B5,"")', 1],
  ["ROUND(2.5,0)", 3], ["ROUND(-2.5,0)", -3], ["ROUND(1.005,2)", 1.01], ["ROUND(1234.5,-2)", 1200], ["MOD(-7,3)", 2], ["CEILING(2.1,0.5)", 2.5], ["ODD(1.5)", 3], ["SQRT(-1)", "#NUM!"],
  ['IF(1>2,"a","b")', "b"], ['IFERROR(1/0,"none")', "none"], ["IF(TRUE,1,1/0)", 1], ['CHOOSE(2,"x","y")', "y"], ["ISBLANK(E1)", true], ["E1", 0],
  ['MID("hello",2,3)', "ell"], ['SUBSTITUTE("a-b-c","-","+",2)', "a-b+c"], ['PROPER("john smith")', "John Smith"], ['_xlfn.TEXTJOIN(", ",TRUE,A1:B1,E1)', "North, Paper"],
  ["DATE(2024,2,30)", day("2024-03-01")], ["WEEKDAY(F1,2)", 4], ["EDATE(F1,12)", day("2025-02-28")], ["EOMONTH(F1,-1)", day("2024-01-31")],
  ['MATCH("west",A1:A5,0)', 5], ['INDEX(D1:D5,MATCH("East",A1:A5,0))', -2], ['VLOOKUP("South",A1:D5,4,FALSE)', 19.99], ['VLOOKUP("none",A1:D5,4,FALSE)', "#N/A"], ['_xlfn.XLOOKUP("East",A1:A5,C1:C5)', 7.5],
];
test.each(right)("%s", (formula, expected) => {
  const value = run(formula);
  if (typeof expected === "number") expect(value).toBeCloseTo(expected, 9);
  else expect(value).toBe(expected);
});

test("a shared formula moves its relative parts only", () => {
  expect(run("C1+$C$1", { row: 1, col: 0 })).toBe(13);
});

test.each(["SUMSQ(1,2)", "Missing+1", "Other!A1", "1+", "SUM(1"])("%s is left alone", (formula) => {
  expect(() => run(formula)).toThrow();
});
