import { defaultOptions, renderAsync } from "docx-preview";
import type { OutlineItem } from "../host";
import { send } from "../host";
import { Zip, attr, child, children, isLockedOffice, parseXml, relations } from "../lib/zip";
import { replaceParagraphText, scanParagraphs } from "../lib/wordEdit";
import { fitToWidth } from "../lib/fit";
import { finishWord, tightStyles } from "../lib/wordStyle";
import { paginate } from "../lib/paginate";
import { OpenError, type Opener, el, setPinchZoom } from "../view";

const MARK = "octavo-p-";

export const open: Opener = async ({ bytes, request }, root) => {
  if (isLockedOffice(bytes)) throw new OpenError("password", "This document is locked with a password.");
  const zip = new Zip(bytes);
  const main = mainPart(zip);
  let xml = zip.text(main);
  if (xml === undefined) throw new OpenError("damaged", "This doesn't contain a Word document.");

  const notes: string[] = [];
  if (zip.has("word/vbaProject.bin")) notes.push("This document contains macros. Octavo never runs them.");
  if (/<w:(ins|del) /.test(xml)) notes.push("Tracked changes are shown as if they were accepted.");
  if (/<dgm:relIds\b/.test(xml)) notes.push("Diagrams (SmartArt) are not drawn yet.");
  if (zip.has("word/comments.xml")) notes.push("Comments are not shown.");

  const { outline, fields } = readOutline(zip, xml);
  const host = el("div", { className: "word" });
  root.append(host);
  const tight = tightStyles(zip);
  let reflow = request.options?.reflow ?? false;

  const render = async () => {
    // Each paragraph gets a numbered bookmark before drawing, which ties what is on screen to its place in the file.
    const charts: string[] = [];
    const marked = markCharts(addMarks(xml!), charts);
    const changes = new Map([[main, new TextEncoder().encode(plainSymbols(marked))]]);
    const numbering = zip.text("word/numbering.xml");
    if (numbering) changes.set("word/numbering.xml", new TextEncoder().encode(plainSymbols(numbering)));
    const copy = zip.replace(changes);
    const styles = el("div");
    const body = el("div");
    await renderAsync(copy, body, styles, {
      className: "docx",
      inWrapper: false,
      ignoreWidth: reflow,
      ignoreHeight: reflow,
      ignoreLastRenderedPageBreak: false,
      renderHeaders: !reflow,
      renderFooters: !reflow,
      useBase64URL: false,
      experimental: !reflow,
      renderAltChunks: false,
      h: safeElement,
    });
    host.replaceChildren(styles, body);
    if (charts.length) placeCharts(body, zip, main, charts);
    host.classList.toggle("reflow", reflow);
    setPinchZoom(!reflow);
    finishWord(body, tight);
    if (!reflow) {
      await document.fonts.ready;
      paginate(body, "section.docx", ":scope > article");
      body.querySelectorAll<HTMLElement>("section.docx").forEach((page, i) => {
        page.classList.add("paper");
        page.dataset.page = String(i + 1);
      });
      fitToWidth(body);
    }
  };

  await render();

  let editing = false;
  let dirty = false;
  const paragraphOf = (target: Element) => {
    const block = target.closest<HTMLElement>(".word p");
    const index = block?.querySelector(`[id^="${MARK}"]`)?.id.slice(MARK.length);
    return block && index !== undefined ? { block, index: Number(index) } : undefined;
  };

  host.addEventListener("click", (event) => {
    if (!editing) return;
    event.stopPropagation();
    event.preventDefault();
    const target = paragraphOf(event.target as Element);
    if (!target || target.block.isContentEditable) return;
    const paragraph = scanParagraphs(xml!)[target.index];
    // A paragraph can be split over two pages, or hold fields and pictures. Those are left alone.
    if (!paragraph?.editable || paragraph.text !== textOf(target.block)) {
      target.block.classList.add("locked");
      setTimeout(() => target.block.classList.remove("locked"), 600);
      return;
    }
    const { block } = target;
    block.setAttribute("contenteditable", "plaintext-only");
    block.focus();
    block.addEventListener(
      "blur",
      () => {
        block.removeAttribute("contenteditable");
        const next = textOf(block);
        if (next === paragraph.text) return send({ type: "dirty", dirty });
        xml = replaceParagraphText(xml!, target.index, next);
        dirty = true;
        send({ type: "dirty", dirty });
        const at = scrollY;
        void render().then(() => scrollTo(0, at));
      },
      { once: true },
    );
    block.addEventListener("input", () => send({ type: "dirty", dirty: true }));
    block.addEventListener("keydown", (key) => {
      // One paragraph at a time: Return finishes instead of splitting it.
      if (key.key === "Enter") {
        key.preventDefault();
        block.blur();
      }
    });
  });

  return {
    title: titleOf(zip),
    outline,
    can: { reflow: true, edit: !fields && !zip.has("_xmlsignatures/origin.sigs") },
    notes,
    goTo: (id) => document.getElementById(id)?.closest("p")?.scrollIntoView({ block: "start" }),
    setOptions: (options) => {
      if (options.reflow === undefined || options.reflow === reflow) return;
      reflow = options.reflow;
      void render();
    },
    setEditing: (on) => {
      editing = on;
      host.classList.toggle("editing", on);
      if (!on) (document.activeElement as HTMLElement | null)?.blur();
    },
    save: async () => zip.replace(new Map([[main, new TextEncoder().encode(xml)]])),
  };
};

const textOf = (block: HTMLElement) => (block.textContent ?? "").replaceAll("\u00a0", " ");

function mainPart(zip: Zip) {
  const rel = children(zip.xml("_rels/.rels"), "Relationship").find((node) => node.getAttribute("Type")?.endsWith("/officeDocument"));
  return rel?.getAttribute("Target")?.replace(/^\//, "") ?? "word/document.xml";
}

const titleOf = (zip: Zip) => {
  const core = zip.xml("docProps/core.xml");
  return core?.getElementsByTagNameNS("*", "title")[0]?.textContent ?? undefined;
};

/** Charts leave a numbered mark in the text, because the Word renderer would drop them. */
const markCharts = (xml: string, charts: string[]) =>
  xml.replace(/<w:drawing\b(?:(?!<\/w:drawing>)[\s\S])*?<c:chart\b[\s\S]*?<\/w:drawing>/g, (drawing) => `<w:t>\uE000${charts.push(drawing) - 1}\uE001</w:t>`);

function placeCharts(body: HTMLElement, zip: Zip, main: string, charts: string[]) {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const marks: Text[] = [];
  while (walker.nextNode()) if (walker.currentNode.nodeValue!.includes("\uE000")) marks.push(walker.currentNode as Text);
  for (const mark of marks) {
    const drawing = charts[Number(/\uE000(\d+)\uE001/.exec(mark.data)?.[1])];
    if (!drawing) continue;
    const size = (name: string) => Number(new RegExp(`<wp:extent\\b[^>]*\\b${name}="(\\d+)"`).exec(drawing)?.[1] ?? 0) / 9525;
    const id = /<c:chart\b[^>]*\br:id="([^"]+)"/.exec(drawing)?.[1] ?? "";
    const chart = zip.text(relations(zip, main).get(id)?.target ?? "");
    const [width, height] = [size("cx"), size("cy")];
    const box = el("span", { className: "word-chart", style: `width:${width}px;height:${height}px` });
    mark.replaceWith(box);
    if (chart && width && height) void import("../lib/charts").then(({ drawChart, themeOf }) => drawChart(box, chart, themeOf(zip, main), width, height));
  }
}

/** docx-preview builds its page through this hook. Links and pictures that point outside the file are cut here. */
const safeElement: typeof defaultOptions.h = (node) => {
  const made = defaultOptions.h(node);
  if (made instanceof HTMLAnchorElement && !/^(#|https?:|mailto:|tel:)/i.test(made.getAttribute("href") ?? "#")) made.removeAttribute("href");
  if (made instanceof HTMLImageElement && made.src && !/^(blob|data):/.test(made.src)) made.removeAttribute("src");
  return made;
};

// Bullets often come from the Symbol and Wingdings fonts, which phones don't have. These are the common ones as normal characters.
const SYMBOLS: Record<string, string> = { b7: "•", a7: "▪", a8: "◻", "6f": "◻", "71": "❑", "76": "❖", d8: "➢", fc: "✓", fb: "✗", e0: "→", "6c": "●", "6e": "■", "2d": "–", "4a": "☺", f0: "⇨", fe: "☑" };
const symbol = (code: string) => SYMBOLS[code.slice(-2).toLowerCase()] ?? "•";
const plainSymbols = (xml: string) =>
  xml
    .replace(/<w:sym\b[^>]*w:char="([\dA-Fa-f]{4})"[^>]*\/>/g, (_, code: string) => `<w:t>${symbol(code)}</w:t>`)
    .replace(/(w:lvlText w:val=")([\uf000-\uf0ff])"/g, (_, start: string, char: string) => `${start}${symbol(char.charCodeAt(0).toString(16))}"`)
    .replace(/w:(ascii|hAnsi|cs)="(Symbol|Wingdings[ \d]*)"/g, 'w:$1="Arial"');

function addMarks(xml: string) {
  let out = "";
  let from = 0;
  scanParagraphs(xml).forEach((paragraph, i) => {
    if (paragraph.contentStart < 0) return;
    out += `${xml.slice(from, paragraph.contentStart)}<w:bookmarkStart w:id="${900000 + i}" w:name="${MARK}${i}"/>`;
    from = paragraph.contentStart;
  });
  return out + xml.slice(from);
}

function readOutline(zip: Zip, xml: string): { outline: OutlineItem[]; fields: boolean } {
  // A style is a heading when it, or a style it is based on, has an outline level.
  const styles = new Map(children(zip.xml("word/styles.xml"), "style").map((style) => [attr(style, "styleId") ?? "", style]));
  const levelOf = (id: string | undefined, depth = 0): number | undefined => {
    const style = id ? styles.get(id) : undefined;
    if (!style || depth > 10) return;
    const level = attr(child(child(style, "pPr"), "outlineLvl"), "val");
    if (level !== undefined) return Number(level);
    const named = /^heading (\d)$/i.exec(attr(child(style, "name"), "val") ?? "");
    return named ? Number(named[1]) - 1 : levelOf(attr(child(style, "basedOn"), "val"), depth + 1);
  };
  const doc = parseXml(xml);
  const outline = [...doc.getElementsByTagNameNS("*", "p")]
    .filter((p) => p.prefix === "w")
    .flatMap((p, i) => {
      const props = child(p, "pPr");
      const direct = attr(child(props, "outlineLvl"), "val");
      const level = direct !== undefined ? Number(direct) : levelOf(attr(child(props, "pStyle"), "val"));
      const title = [...p.getElementsByTagNameNS("*", "t")].map((t) => t.textContent).join("").trim();
      return level !== undefined && level < 6 && title ? [{ id: `${MARK}${i}`, title, level }] : [];
    });
  return { outline, fields: doc.getElementsByTagNameNS("*", "documentProtection").length > 0 };
}
