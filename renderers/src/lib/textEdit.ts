// Lets people change a text file as plain text. Only the part that differs is rewritten, so odd line endings elsewhere stay.
import { send } from "../host";
import { type View, el } from "../view";
import { decodeText } from "./text";

const LIMIT = 2_000_000;

export function replaceText(original: string, next: string): string {
  // `at[i]` is where character i of the tidied text sits in the original.
  const at: number[] = [];
  let tidy = "";
  for (let i = 0; i < original.length; i++) {
    at.push(i);
    if (original[i] === "\r") {
      tidy += "\n";
      if (original[i + 1] === "\n") i++;
    } else tidy += original[i];
  }
  at.push(original.length);
  let head = 0;
  while (head < tidy.length && head < next.length && tidy[head] === next[head]) head++;
  let tail = 0;
  while (tail < tidy.length - head && tail < next.length - head && tidy[tidy.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  const ending = /\r\n?|\n/.exec(original)?.[0] ?? "\n";
  return original.slice(0, at[head]) + next.slice(head, next.length - tail).replaceAll("\n", ending) + original.slice(at[tidy.length - tail]);
}

function encodeLike(text: string, encoding: string, marked: boolean): Uint8Array {
  if (encoding === "utf-8") {
    const body = new TextEncoder().encode(text);
    return marked ? Uint8Array.of(0xef, 0xbb, 0xbf, ...body) : body;
  }
  const little = encoding === "utf-16le";
  const out = new DataView(new ArrayBuffer(text.length * 2 + (marked ? 2 : 0)));
  if (marked) out.setUint16(0, 0xfeff, little);
  for (let i = 0; i < text.length; i++) out.setUint16(i * 2 + (marked ? 2 : 0), text.charCodeAt(i), little);
  return new Uint8Array(out.buffer);
}

/** The text of a file and the way to turn it back into bytes, or nothing when it couldn't be written back just as it was. */
export function rewritable(bytes: Uint8Array): { text: string; encode(next: string): Uint8Array } | undefined {
  if (bytes.length > LIMIT) return;
  const { text, encoding } = decodeText(bytes);
  if (!["utf-8", "utf-16le", "utf-16be"].includes(encoding)) return;
  const marked = encoding === "utf-8" ? bytes[0] === 0xef && bytes[1] === 0xbb : (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  return { text, encode: (next) => encodeLike(next, encoding, marked) };
}

/** The editing half of a view. */
export function textEditing(bytes: Uint8Array, root: HTMLElement): Pick<View, "setEditing" | "save"> | undefined {
  const file = rewritable(bytes);
  if (!file) return;
  const { text, encode } = file;
  let area: HTMLTextAreaElement | undefined;
  return {
    setEditing(on) {
      if (on === root.classList.contains("typing")) return;
      root.classList.toggle("typing", on);
      if (!on) return area?.remove();
      const start = scrollY / document.documentElement.scrollHeight;
      if (!area) {
        area = el("textarea", { className: "typing-area", value: text, spellcheck: false, autocapitalize: "off" });
        area.setAttribute("aria-label", "Text of the file");
        area.setAttribute("autocorrect", "off");
        area.addEventListener("input", () => send({ type: "dirty", dirty: area!.value !== text.replace(/\r\n?/g, "\n") }));
      }
      document.body.append(area);
      area.scrollTop = start * area.scrollHeight;
    },
    save: async () => encode(area ? replaceText(text, area.value) : text),
  };
}
