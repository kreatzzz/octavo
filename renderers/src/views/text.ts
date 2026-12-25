import hljs from "highlight.js/lib/common";
import { linked } from "../lib/links";
import { decodeText } from "../lib/text";
import { textEditing } from "../lib/textEdit";
import { type Opener, el } from "../view";

const LIMIT = 30 * 1024 * 1024;
const HIGHLIGHT_LIMIT = 400_000;
const BLOCK = 60;
const PLAIN = new Set(["txt", "text", "log", "me", "nfo", "srt", "vtt", "ass", ""]);
const LANGUAGES: Record<string, string> = {
  jsonc: "json", json5: "json", ndjson: "json", geojson: "json", webmanifest: "json", ipynb: "json",
  svg: "xml", plist: "xml", xsd: "xml", xsl: "xml", gpx: "xml", kml: "xml", rss: "xml", vue: "xml", svelte: "xml",
  h: "c", hpp: "cpp", cc: "cpp", mm: "objectivec", m: "objectivec", kts: "kotlin", gradle: "kotlin",
  mjs: "javascript", cjs: "javascript", jsx: "javascript", mts: "typescript", cts: "typescript", tsx: "typescript",
  zsh: "bash", fish: "bash", bashrc: "bash", zshrc: "bash", cfg: "ini", conf: "ini", env: "ini", toml: "ini", properties: "ini", editorconfig: "ini",
  gitignore: "plaintext", patch: "diff",
};

export const open: Opener = async ({ bytes, name, ext }, root) => {
  const notes: string[] = [];
  const shown = bytes.length > LIMIT ? bytes.subarray(0, LIMIT) : bytes;
  if (shown !== bytes) notes.push("Only the first 30 MB are shown.");
  const { text: decoded, encoding } = decodeText(shown);
  if (encoding !== "utf-8") notes.push(`Text encoding: ${encoding}.`);
  let text = decoded.replace(/\r\n?/g, "\n");
  if (["json", "geojson", "webmanifest", "ipynb"].includes(ext) && text.length < 4_000_000 && text.split("\n", 4).length < 4) {
    // Minified JSON is unreadable on one line. Lay it out for reading; the file itself doesn't change.
    try {
      text = JSON.stringify(JSON.parse(text), null, 2);
      notes.push("Line breaks were added to make this easier to read. The file is unchanged.");
    } catch {
      // Show it as it is.
    }
  }

  const plain = PLAIN.has(ext) && !/^(dockerfile|makefile)$/i.test(name);
  const language = LANGUAGES[ext] ?? (/^dockerfile$/i.test(name) ? "bash" : /^makefile$/i.test(name) ? "makefile" : ext);
  const lines = text.split("\n");
  const findLinks = text.length < 4_000_000;
  const html = !plain && text.length < HIGHLIGHT_LIMIT && hljs.getLanguage(language) ? splitLines(hljs.highlight(text, { language, ignoreIllegals: true }).value) : undefined;

  const box = el("div", { className: `lines wrap${plain ? " plain" : ""}` });
  box.style.setProperty("--gutter", `${String(lines.length).length * 0.62}em`);
  const fragment = document.createDocumentFragment();
  for (let at = 0; at < lines.length; at += BLOCK) {
    const block = el("div");
    const size = Math.min(BLOCK, lines.length - at);
    block.style.containIntrinsicSize = `auto ${(size * 1.55).toFixed(2)}em`;
    if (plain) {
      const words = lines.slice(at, at + size).join("\n");
      if (findLinks && /@|:\/\/|www\./i.test(words)) block.append(...linked(words));
      else block.textContent = words;
    }
    else
      for (let i = at; i < at + size; i++) {
        const number = el("span", { className: "number" });
        number.dataset.n = String(i + 1);
        const line = el("div", { style: "position:relative" }, number);
        if (html) line.insertAdjacentHTML("beforeend", html[i] || "<br>");
        else line.append(lines[i] || el("br"));
        block.append(line);
      }
    fragment.append(block);
  }
  box.append(fragment);
  root.append(box);
  const editing = textEditing(bytes, root);
  return { can: { textSize: true, edit: editing !== undefined }, notes, ...editing };
};

/** Cuts highlighted markup at line ends, closing and reopening any spans that run across them. */
function splitLines(html: string): string[] {
  const open: string[] = [];
  return html.split("\n").map((line) => {
    const start = open.join("");
    for (const [tag] of line.matchAll(/<span[^>]*>|<\/span>/g)) tag === "</span>" ? open.pop() : open.push(tag);
    return start + line + "</span>".repeat(open.length);
  });
}
