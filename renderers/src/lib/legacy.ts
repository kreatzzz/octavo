// Pulls the words out of Word 97 and PowerPoint 97 files. Layout, pictures and tables are not read.
import { CFB } from "xlsx";
import { OpenError } from "../view";

type Container = ReturnType<typeof CFB.read>;

const stream = (file: Container, name: string) => {
  const content = CFB.find(file, `/${name}`)?.content;
  return content ? Uint8Array.from(content as ArrayLike<number>) : undefined;
};
const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const utf16 = new TextDecoder("utf-16le");
const ansi = new TextDecoder("windows-1252");

export function readContainer(bytes: Uint8Array): Container {
  try {
    return CFB.read(bytes, { type: "array" });
  } catch {
    throw new OpenError("damaged", "The document is damaged.");
  }
}

export function docText(file: Container): string[] {
  const main = stream(file, "WordDocument");
  if (!main) throw new OpenError("damaged", "This isn't a Word file, although its name says so.");
  const view = viewOf(main);
  const flags = view.getUint16(10, true);
  if (flags & 0x100) throw new OpenError("password", "This document is locked with a password.");
  const table = stream(file, flags & 0x200 ? "1Table" : "0Table");
  if (!table) throw new OpenError("unsupported", "This Word file is from before 1997. Octavo can't open those.");
  // The piece table says where each stretch of text is stored, and whether it uses one or two bytes per letter.
  const at = view.getUint32(0x01a2, true);
  const end = at + view.getUint32(0x01a6, true);
  const pieces = viewOf(table);
  let from = at;
  while (from < end && table[from] === 1) from += 3 + pieces.getUint16(from + 1, true);
  if (table[from] !== 2) throw new OpenError("damaged", "The document's text could not be found.");
  const length = pieces.getUint32(from + 1, true);
  const start = from + 5;
  const count = (length - 4) / 12;
  let text = "";
  for (let i = 0; i < count; i++) {
    const chars = pieces.getUint32(start + (i + 1) * 4, true) - pieces.getUint32(start + i * 4, true);
    const place = pieces.getUint32(start + (count + 1) * 4 + i * 8 + 2, true);
    const offset = place & 0x3fffffff;
    text += place & 0x40000000 ? ansi.decode(main.subarray(offset / 2, offset / 2 + chars)) : utf16.decode(main.subarray(offset, offset + chars * 2));
  }
  // Only the main text: footnotes, headers and text boxes are stored after it.
  text = text.slice(0, view.getUint32(0x4c, true));
  return text
    .replace(/\x13[^\x13\x14\x15]*\x14?/g, "")
    .replace(/\x15/g, "")
    .replace(/\x07/g, "\t")
    .replace(/\x0b/g, "\n")
    .replace(/[\x00-\x08\x0e-\x1f]/g, "")
    .split(/[\r\x0c]/);
}

export function pptText(file: Container): string[][] {
  const bytes = stream(file, "PowerPoint Document");
  if (!bytes) throw new OpenError("damaged", "This isn't a PowerPoint file, although its name says so.");
  const user = stream(file, "Current User");
  if (user && user.length > 16 && viewOf(user).getUint32(12, true) === 0xf3d1c4df) throw new OpenError("password", "This presentation is locked with a password.");
  const view = viewOf(bytes);
  const slides: string[][] = [];
  let outline: string[][] = [];
  const walk = (from: number, to: number, inSlide: string[] | undefined, inList: boolean) => {
    let at = from;
    while (at + 8 <= to) {
      const head = view.getUint16(at, true);
      const type = view.getUint16(at + 2, true);
      const size = view.getUint32(at + 4, true);
      const next = at + 8 + size;
      if (next > to) break;
      if (type === 1006) {
        const own: string[] = [];
        slides.push(own);
        walk(at + 8, next, own, false);
      } else if (type === 4080) walk(at + 8, next, undefined, head >> 4 === 0);
      else if (type === 1011 && inList) outline.push([]);
      else if (type === 4000 || type === 4008) {
        const text = (type === 4000 ? utf16 : ansi).decode(bytes.subarray(at + 8, next)).replace(/\x0b/g, "\n").replace(/\r/g, "\n").trim();
        const target = inSlide ?? (inList ? outline.at(-1) : undefined);
        if (text) target?.push(text);
      } else if ((head & 15) === 15) walk(at + 8, next, inSlide, inList);
      at = next;
    }
  };
  walk(0, bytes.length, undefined, false);
  // Titles and lists are usually kept in one shared outline, other text with its slide.
  if (!outline.length) outline = slides.map(() => []);
  return outline.map((texts, i) => [...texts, ...(slides[i] ?? [])]);
}
