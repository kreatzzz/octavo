import { expect, test } from "bun:test";
import { readCsv, setCsvCell } from "./csv";

const set = (text: string, row: number, col: number, value: string) => setCsvCell(text, readCsv(text, undefined, true), row, col, value);

test("changes one cell and nothing else", () => {
  const text = 'a,"b, c",d\r\n1,"say ""hi""", 3 \r\n';
  expect(set(text, 0, 1, "x")).toBe('a,x,d\r\n1,"say ""hi""", 3 \r\n');
  expect(set(text, 1, 1, 'now "you", then')).toBe('a,"b, c",d\r\n1,"now ""you"", then", 3 \r\n');
  expect(set(text, 1, 2, "")).toBe('a,"b, c",d\r\n1,"say ""hi""",\r\n');
  expect(set("a;b\n1;2\n", 1, 0, "3;4")).toBe('a;b\n"3;4";2\n');
});
test("adds cells and rows where there are none", () => {
  expect(set("a,b\n1\n", 1, 1, "x")).toBe("a,b\n1,x\n");
  expect(set("a,b\n1,2", 2, 1, "x")).toBe("a,b\n1,2\n,x");
  expect(set("a,b\r\n1,2\r\n", 3, 0, "x")).toBe("a,b\r\n1,2\r\n\r\nx\r\n");
  expect(set("a,b\n", 5, 5, "")).toBe("a,b\n");
  expect(set("a,b,\n", 0, 2, "c")).toBe("a,b,c\n");
});
test("what is written reads back the same", () => {
  const text = "a,b,c\n1,2,3\n4,5,6\n";
  for (const value of ["plain", "a,b", 'q"q', " edge ", "two\nlines", "=1+1"]) for (const [row, col] of [[0, 0], [1, 2], [2, 1], [4, 4]] as const) {
    const before = readCsv(text).rows;
    const after = readCsv(set(text, row, col, value)).rows;
    expect(after[row]![col]).toBe(value);
    before.forEach((line, r) => line.forEach((cell, c) => (r !== row || c !== col) && expect(after[r]![c]).toBe(cell)));
  }
});
