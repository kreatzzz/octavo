// Reads tables written as text, and changes single cells in them without touching the rest of the file.

export type Csv = { rows: string[][]; /** Where each cell starts and ends in the text, two numbers per cell. Only kept on request. */ places?: number[][]; separator: string };

export function readCsv(text: string, given?: string, keepPlaces = false): Csv {
  const separator = given ?? guessSeparator(text);
  const rows: string[][] = [];
  const places: number[][] | undefined = keepPlaces ? [] : undefined;
  let row: string[] = [];
  let spots: number[] = [];
  let at = text.startsWith("sep=") ? text.indexOf("\n") + 1 || text.length : 0;
  const add = (value: string, from: number, to: number) => {
    row.push(value);
    if (places) spots.push(from, to);
  };
  const finish = () => {
    rows.push(row);
    places?.push(spots);
    row = [];
    spots = [];
  };
  while (at < text.length) {
    const start = at;
    if (text[at] === '"') {
      let value = "";
      for (at++; at < text.length; at++) {
        if (text[at] !== '"') value += text[at];
        else if (text[at + 1] === '"') value += text[at++];
        else break;
      }
      at = Math.min(at + 1, text.length);
      // Anything between the closing quote and the separator still belongs to the value.
      while (at < text.length && text[at] !== separator && text[at] !== "\n" && text[at] !== "\r") value += text[at++];
      add(value, start, at);
    } else {
      while (at < text.length && text[at] !== separator && text[at] !== "\n" && text[at] !== "\r") at++;
      add(text.slice(start, at), start, at);
    }
    if (text[at] === separator) {
      at++;
      if (at === text.length) add("", at, at);
      else continue;
    }
    if (text[at] === "\r" && text[at + 1] === "\n") at++;
    at++;
    finish();
  }
  if (row.length) finish();
  return { rows, places, separator };
}

/** Puts a value into one cell. Rows and columns that don't exist yet are added with as many separators as they need. */
export function setCsvCell(text: string, { places, separator }: Csv, row: number, col: number, value: string): string {
  const written = value.includes(separator) || /["\r\n]|^\s|\s$/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  const spots = places?.[row];
  if (spots && col * 2 < spots.length) return text.slice(0, spots[col * 2]) + written + text.slice(spots[col * 2 + 1]);
  if (!value) return text;
  if (spots) {
    const end = spots.at(-1)!;
    return text.slice(0, end) + separator.repeat(col - spots.length / 2 + 1) + written + text.slice(end);
  }
  const ending = /\r\n?|\n/.exec(text)?.[0] ?? "\n";
  const closed = text === "" || /[\r\n]$/.test(text);
  return text + (closed ? "" : ending) + ending.repeat(row - (places?.length ?? 0)) + separator.repeat(col) + written + (closed ? ending : "");
}

/** The right separator splits every line into the same number of columns. Plain counting confuses decimal commas with columns. */
function guessSeparator(text: string) {
  const lines = readCsv(text.slice(0, 20000), "\n").rows.slice(0, 40).map((row) => row.join(""));
  const score = (separator: string) => {
    const counts = lines.map((line) => line.split(separator).length);
    const usual = counts.toSorted((a, b) => a - b)[counts.length >> 1] ?? 1;
    return usual < 2 ? 0 : counts.filter((count) => count === usual).length + Math.min(usual, 50) / 100;
  };
  return [",", ";", "\t", "|"].reduce((best, next) => (score(next) > score(best) ? next : best));
}
