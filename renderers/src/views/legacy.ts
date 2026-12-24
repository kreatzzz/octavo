import { docText, pptText, readContainer } from "../lib/legacy";
import { linked } from "../lib/links";
import { type Opener, el } from "../view";

export const open: Opener = async ({ bytes, ext }, root) => {
  // Many files named .doc are really RTF or a web page.
  const start = new TextDecoder("latin1").decode(bytes.subarray(0, 64)).trimStart().toLowerCase();
  if (start.startsWith("{\\rtf")) return (await import("./rtf")).open({ bytes, ext, name: "", request: undefined! }, root);
  document.documentElement.dataset.kind = "html";
  const prose = el("article", { className: "prose" });
  root.append(prose);
  const file = readContainer(bytes);
  if (["ppt", "pps", "pot"].includes(ext)) {
    const slides = pptText(file);
    const outline = slides.map((texts, i) => {
      const [title = `Slide ${i + 1}`, ...rest] = texts;
      const section = el("section", { id: `slide-${i}` }, el("h2", { textContent: title }));
      section.dataset.page = String(i + 1);
      for (const text of rest) for (const line of text.split("\n")) section.append(el("p", {}, ...linked(line)));
      prose.append(section);
      return { id: `slide-${i}`, title, level: 0 };
    });
    return { outline, can: { textSize: true }, notes: ["This is a PowerPoint 97 file. Only its words are shown."] };
  }
  for (const line of docText(file)) if (line.trim()) prose.append(el("p", { style: "white-space:pre-wrap" }, ...linked(line)));
  return { can: { textSize: true }, notes: ["This is a Word 97 file. Only its words are shown, not its layout or pictures."] };
};
