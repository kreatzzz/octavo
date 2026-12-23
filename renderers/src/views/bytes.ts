import { type Opener, el } from "../view";

const ROW = 8;
const ROWS = 64;

/** Any file as numbers and letters, for when nothing else fits. */
export const open: Opener = async ({ bytes }, root) => {
  const box = el("div", { className: "lines", style: "padding:0 12px;white-space:pre;font-size:min(3.35vw,15px)" });
  const shown = Math.min(bytes.length, 2 * 1024 * 1024);
  for (let at = 0; at < shown; at += ROW * ROWS) {
    const rows: string[] = [];
    for (let row = at; row < Math.min(at + ROW * ROWS, shown); row += ROW) {
      const slice = [...bytes.subarray(row, row + ROW)];
      const hex = slice.map((byte) => byte.toString(16).padStart(2, "0")).join(" ").padEnd(ROW * 3 - 1);
      const letters = slice.map((byte) => (byte > 31 && byte < 127 ? String.fromCharCode(byte) : "·")).join("");
      rows.push(`${row.toString(16).padStart(6, "0")}  ${hex}  ${letters}`);
    }
    box.append(el("div", { textContent: rows.join("\n"), style: `contain-intrinsic-size:auto ${rows.length * 1.55}em` }));
  }
  root.append(box);
  return { notes: shown < bytes.length ? ["Only the first 2 MB are shown."] : [] };
};
