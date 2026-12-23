// What the grid needs to know about a sheet, whichever format it came from.

export type CellStyle = {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** Font size in points. */
  size?: number;
  font?: string;
  color?: string;
  fill?: string;
  align?: "left" | "center" | "right";
  vertical?: "top" | "middle" | "bottom";
  wrap?: boolean;
  indent?: number;
  /** CSS borders: top, right, bottom, left. */
  borders?: (string | undefined)[];
  /** A bar behind the text, from and to as shares of the cell's width. */
  bar?: { from: number; to: number; color: string };
};

/** The bar of a cell as a CSS background. Half see-through, so text stays readable in light and dark. */
export const barImage = ({ from, to, color }: NonNullable<CellStyle["bar"]>) => {
  const paint = `color-mix(in srgb, ${color} 55%, transparent)`;
  return `linear-gradient(to right, transparent ${from * 100}%, ${paint} ${from * 100}% ${to * 100}%, transparent ${to * 100}%)`;
};

export type Cell = {
  text: string;
  /** Numbers and dates sit on the right unless the style says otherwise. */
  numeric?: boolean;
  formula?: string;
  style?: CellStyle;
  link?: string;
};

export type Merge = { top: number; left: number; bottom: number; right: number };

export type Picture = { /** An image's address, or a chart drawn by itself. */ show: string | HTMLElement; top: number; left: number; width: number; height: number };

export type Table = {
  name: string;
  rows: number;
  cols: number;
  cell(row: number, col: number): Cell | undefined;
  /** Sizes in CSS pixels. 0 hides the row or column. */
  colWidth(col: number): number;
  rowHeight(row: number): number;
  merges?: Merge[];
  frozenRows?: number;
  frozenCols?: number;
  gridLines?: boolean;
  /** Column headings to show instead of A, B, C. */
  headings?: string[];
  pictures?: Picture[];
  canEdit?(row: number, col: number): boolean;
  /** The value to start editing from, which can differ from the formatted text. */
  editValue?(row: number, col: number): string;
};

export const colName = (col: number): string => (col < 26 ? "" : colName(Math.floor(col / 26) - 1)) + String.fromCharCode(65 + (col % 26));

export function parseRef(ref: string): { row: number; col: number } {
  let col = 0;
  let at = 0;
  for (; at < ref.length; at++) {
    const code = ref.charCodeAt(at) & ~32;
    if (code < 65 || code > 90) break;
    col = col * 26 + code - 64;
  }
  return { row: Number(ref.slice(at)) - 1, col: col - 1 };
}
