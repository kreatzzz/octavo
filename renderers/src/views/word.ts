import { defaultOptions, renderAsync } from "docx-preview";
import type { OutlineItem } from "../host";
import { send } from "../host";
import { Zip, attr, child, children, parseXml, relations } from "../lib/zip";
import { type Mark, isMarked, markText, removeParagraph as removeEmpty, replaceParagraphText, scanParagraphs, setStyle, splitParagraph } from "../lib/wordEdit";
import { fitToWidth } from "../lib/fit";
import { finishWord, tightStyles } from "../lib/wordStyle";
import { paginate } from "../lib/paginate";
import { mendAll, mendPictures } from "../lib/metafile";
import { FIELD, complexLooks, fieldLinks, textBoxes, themeColors, unwrap } from "../lib/wordPrepare";
import { OpenError, type Opener, el, setPinchZoom } from "../view";

const MARK = "octavo-p-";

export const open: Opener = async ({ bytes, request }, root) => {
  const zip = new Zip(bytes);
  const main = mainPart(zip);
  let xml = zip.text(main);
  if (xml === undefined) throw new OpenError("damaged", "This isn't a Word file, although its name says so.");

  const notes: string[] = [];
  if (zip.has("word/vbaProject.bin")) notes.push("This document contains macros. Octavo never runs them.");
  if (/<w:(ins|del) /.test(xml)) notes.push("Tracked changes are shown as if they were accepted.");
  if (/<dgm:relIds\b/.test(xml)) notes.push("Diagrams (SmartArt) are not drawn yet.");
  if (/<w:altChunk\b/.test(xml)) notes.push("This document has another file inside it, which is not shown.");
  if (zip.has("word/comments.xml")) notes.push("Comments are not shown.");

  const guarded = isGuarded(zip);
  if (guarded) notes.push("Whoever made this document has protected it against changes.");
  const outline = readOutline(zip, xml);
  const host = el("div", { className: "word" });
  root.append(host);
  mendPictures(host);
  const drawings = [...zip.entries.keys()].some((name) => /\.(emf|wmf)$/i.test(name));
  const colors = /<w:(txbxContent|headerReference|footerReference)\b/.test(xml) ? themeColors((await import("../lib/charts")).themeOf(zip, main)) : {};
  const tight = tightStyles(zip);
  let reflow = request.options?.reflow ?? false;

  const looks = () => ({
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
  /** The document as it was when all of its pages were last drawn. */
  let paged = xml;

  const render = async () => {
    paged = xml!;
    // Each paragraph gets a numbered bookmark before drawing, which ties what is on screen to its place in the file.
    const charts: string[] = [];
    const marked = textBoxes(unwrap(fieldLinks(markCharts(addMarks(complexLooks(xml!)), charts))), colors);
    const changes = new Map([[main, new TextEncoder().encode(plainSymbols(marked))]]);
    for (const name of zip.entries.keys()) if (/^word\/(header|footer)\d*\.xml$/.test(name)) changes.set(name, new TextEncoder().encode(plainSymbols(textBoxes(unwrap(zip.text(name)!), colors))));
    const numbering = zip.text("word/numbering.xml");
    if (numbering) changes.set("word/numbering.xml", new TextEncoder().encode(plainSymbols(numbering)));
    const copy = zip.replace(changes);
    const styles = el("div");
    const body = el("div");
    await renderAsync(copy, body, styles, looks());
    host.replaceChildren(styles, body);
    if (charts.length) placeCharts(body, zip, main, charts);
    host.classList.toggle("reflow", reflow);
    setPinchZoom(!reflow);
    finishWord(body, tight);
    for (const mark of body.querySelectorAll(`[id^="${MARK}"]`)) {
      const block = mark.closest("p");
      if (block) block.dataset.at ??= mark.id.slice(MARK.length);
    }
    if (drawings) await mendAll(body);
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
  /** The paragraph being worked on, and the part of it that bold and the like apply to. */
  let active: { index: number; from: number; to: number } | undefined;
  const bar = el("div", { className: "cell-bar format-bar" });
  bar.setAttribute("role", "toolbar");
  root.append(bar);
  const styles = headingStyles(zip);

  // The number is kept on the paragraph itself as well, because typing can take the empty bookmark inside it away.
  const indexOf = (block: HTMLElement) => (block.dataset.at === undefined ? undefined : Number(block.dataset.at));
  const blockOf = (index: number) => host.querySelector<HTMLElement>(`p[data-at="${index}"]`) ?? undefined;
  const changed = (next: string) => {
    if (next === xml) return;
    xml = next;
    dirty = true;
    send({ type: "dirty", dirty });
  };
  const redraw = async () => {
    const at = scrollY;
    await render();
    scrollTo(0, at);
  };

  /** Draws one changed paragraph again. The pages are laid out anew when editing is over, which takes seconds in a long document. */
  const redrawOne = async (index: number): Promise<void> => {
    const now = xml!;
    const paragraph = scanParagraphs(now)[index];
    if (!paragraph) return;
    const start = now.slice(0, now.indexOf(">", now.search(/<w:body\b/)) + 1);
    const only = `${start}${now.slice(paragraph.start, paragraph.end)}</w:body></w:document>`;
    const changes = new Map<string, Uint8Array | null>([[main, new TextEncoder().encode(plainSymbols(fieldLinks(addMarks(complexLooks(only)))))]]);
    for (const name of zip.entries.keys()) if (name.startsWith("word/media/")) changes.set(name, null);
    const body = el("div");
    await renderAsync(zip.replace(changes), body, el("div"), looks());
    if (now !== xml) return redrawOne(index);
    const next = body.querySelector("p");
    const old = blockOf(index);
    if (!next || !old || old.isContentEditable) return;
    next.dataset.at = String(index);
    const mark = next.querySelector(`[id^="${MARK}"]`);
    if (mark) mark.id = MARK + index;
    old.replaceWith(next);
    finishWord(host, tight, [next.previousElementSibling, next].filter((node) => node instanceof HTMLParagraphElement));
  };

  /** Where the selection starts and ends, counted in letters from the start of the paragraph. */
  const selected = (block: HTMLElement) => {
    const selection = getSelection();
    if (!selection?.rangeCount || !block.contains(selection.anchorNode)) return;
    const range = selection.getRangeAt(0);
    const before = document.createRange();
    before.selectNodeContents(block);
    before.setEnd(range.startContainer, range.startOffset);
    const from = before.toString().length;
    return { from, to: from + range.toString().length };
  };

  const showBar = () => {
    const paragraph = active && scanParagraphs(xml!)[active.index];
    if (!editing || !active || !paragraph?.editable) return bar.replaceChildren();
    // With nothing selected, the whole paragraph is meant.
    const rangeOf = (): [number, number, number] => (active!.from < active!.to ? [active!.index, active!.from, active!.to] : [active!.index, 0, scanParagraphs(xml!)[active!.index]!.text.length]);
    const mark = (kind: Mark) => () => {
      const block = blockOf(active!.index);
      if (block?.isContentEditable) finish(block);
      changed(markText(xml!, ...rangeOf(), kind, !isMarked(xml!, ...rangeOf(), kind)));
      void redrawOne(active!.index).then(showActive);
    };
    const button = (label: string, name: string, kind: Mark, look: string) => {
      const node = el("button", { textContent: label, title: name, style: look });
      node.setAttribute("aria-pressed", String(paragraph.text !== "" && isMarked(xml!, ...rangeOf(), kind)));
      node.setAttribute("aria-label", name);
      // Keeps the keyboard up and the words selected.
      node.addEventListener("pointerdown", (event) => event.preventDefault());
      node.addEventListener("click", mark(kind));
      return node;
    };
    const style = el("select");
    style.setAttribute("aria-label", "Paragraph style");
    const now = /<w:pStyle w:val="([^"]*)"/.exec(xml!.slice(paragraph.start, paragraph.contentStart))?.[1] ?? "";
    const known = now === "" || styles.some(([id]) => id === now);
    style.append(...[["", "Text"], ...(known ? [] : [[now, "Current style"]]), ...styles].map(([value, textContent]) => el("option", { value, textContent })));
    style.value = now;
    style.addEventListener("change", () => {
      const block = blockOf(active!.index);
      if (block?.isContentEditable) finish(block);
      changed(setStyle(xml!, active!.index, style.value || undefined));
      void redrawOne(active!.index).then(showActive);
    });
    bar.replaceChildren(
      button("B", "Bold", "b", "font-weight:700"), button("I", "Italic", "i", "font-style:italic"), button("U", "Underline", "u", "text-decoration:underline"),
      ...(styles.length ? [style] : []),
    );
  };
  /** Outlines the paragraph again after the page was drawn anew, and brings back the selected words. */
  const showActive = () => {
    const block = active && blockOf(active.index);
    if (!block) return;
    block.classList.add("active");
    if (active!.from < active!.to) selectIn(block, active!.from, active!.to);
    showBar();
  };

  /** Writes down what was typed and stops editing the paragraph. */
  const finish = (block: HTMLElement) => {
    block.removeAttribute("contenteditable");
    const index = indexOf(block);
    if (index !== undefined) changed(replaceParagraphText(xml!, index, textOf(block)));
  };

  /** Moves the numbers of the paragraphs from `first` on, after one was added or taken away. */
  const renumber = (first: number, by: number) => {
    for (const node of host.querySelectorAll<HTMLElement>("p[data-at]")) {
      const index = Number(node.dataset.at);
      if (index >= first) node.dataset.at = String(index + by);
    }
  };

  const type = (block: HTMLElement, at?: number) => {
    const index = indexOf(block)!;
    active = { index, from: at ?? 0, to: at ?? 0 };
    host.querySelectorAll(".active").forEach((old) => old.classList.remove("active"));
    block.setAttribute("contenteditable", "plaintext-only");
    block.focus();
    if (at !== undefined) selectIn(block, at, at);
    showBar();
  };

  const canSplit = (index: number) => {
    const paragraph = scanParagraphs(xml!)[index];
    return paragraph?.editable && !paragraph.section;
  };

  host.addEventListener("focusout", (event) => {
    const block = event.target as HTMLElement;
    if (!block.isContentEditable) return;
    const before = xml;
    finish(block);
    if (before === xml && block.dataset.fresh === undefined) return;
    // The wait lets the tap that caused this arrive first, on the bar or on another paragraph.
    setTimeout(() => {
      const index = indexOf(block);
      if (index === undefined || !block.isConnected || block.isContentEditable) return;
      void redrawOne(index).then(() => { if (active?.index === index) showActive(); });
    }, 300);
  });
  host.addEventListener("input", () => send({ type: "dirty", dirty: true }));
  document.addEventListener("selectionchange", () => {
    const block = host.querySelector<HTMLElement>("[contenteditable]");
    const range = block && selected(block);
    if (range && active) active = { ...active, ...range };
  });
  host.addEventListener("keydown", (key) => {
    const block = key.target as HTMLElement;
    if (!block.isContentEditable || key.isComposing) return;
    const index = indexOf(block);
    if (index === undefined) return;
    if (key.key === "Enter") {
      key.preventDefault();
      if (!canSplit(index)) return block.blur();
      const text = textOf(block);
      const at = selected(block)?.to ?? text.length;
      changed(replaceParagraphText(xml!, index, text));
      const heading = styles.some(([id]) => xml!.slice(scanParagraphs(xml!)[index]!.start, scanParagraphs(xml!)[index]!.contentStart).includes(`w:val="${id}"`));
      changed(splitParagraph(xml!, index, at, heading));
      renumber(index + 1, 1);
      // A stand-in until the page is drawn again: the same look, with the rest of the words.
      const next = block.cloneNode(false) as HTMLElement;
      next.classList.remove("active");
      next.dataset.at = String(index + 1);
      next.dataset.fresh = "";
      next.append(cutAt(block, at));
      block.after(next);
      block.removeAttribute("contenteditable");
      type(next, 0);
    } else if (key.key === "Backspace" && !textOf(block)) {
      key.preventDefault();
      changed(replaceParagraphText(xml!, index, ""));
      const next = removeEmpty(xml!, index);
      if (!next) return;
      changed(next);
      const above = index > 0 ? blockOf(index - 1) : undefined;
      block.removeAttribute("contenteditable");
      block.remove();
      renumber(index + 1, -1);
      if (above && canType(above)) type(above, textOf(above).length);
      else active = undefined, void redraw().then(showBar);
    }
  });

  // A paragraph can be split over two pages, or hold fields and pictures. Those are left alone.
  const canType = (block: HTMLElement) => {
    const index = indexOf(block);
    const paragraph = index === undefined ? undefined : scanParagraphs(xml!)[index];
    return paragraph?.editable && paragraph.text === textOf(block);
  };
  host.addEventListener("click", (event) => {
    if (!editing) return;
    event.stopPropagation();
    event.preventDefault();
    const block = (event.target as Element).closest<HTMLElement>(".word p");
    if (!block || indexOf(block) === undefined || block.isContentEditable) return;
    if (canType(block)) return type(block);
    block.classList.add("locked");
    setTimeout(() => block.classList.remove("locked"), 600);
  });

  return {
    title: titleOf(zip),
    outline,
    can: { reflow: true, edit: !guarded && !zip.has("_xmlsignatures/origin.sigs") },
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
      active = undefined;
      showBar();
      if (!on && paged !== xml) void redraw();
    },
    save: async () => zip.replace(new Map([[main, new TextEncoder().encode(xml)]])),
  };
};

const textOf = (block: HTMLElement) => (block.textContent ?? "").replaceAll("\u00a0", " ").replace(/\n$/, "");

/** Finds the text node and offset that many letters into a paragraph. */
function placeIn(block: HTMLElement, at: number): [Node, number] {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let last: Text | undefined;
  while (walker.nextNode()) {
    last = walker.currentNode as Text;
    if (at <= last.length) return [last, at];
    at -= last.length;
  }
  return last ? [last, last.length] : [block, block.childNodes.length];
}

const selectIn = (block: HTMLElement, from: number, to: number) => getSelection()?.setBaseAndExtent(...placeIn(block, from), ...placeIn(block, to));

function cutAt(block: HTMLElement, at: number) {
  const range = document.createRange();
  range.setStart(...placeIn(block, at));
  range.setEnd(block, block.childNodes.length);
  return range.extractContents();
}

/** The headings this document has a style for. */
const headingStyles = (zip: Zip) =>
  children(zip.xml("word/styles.xml"), "style").flatMap((style) => {
    const name = attr(child(style, "name"), "val") ?? "";
    const id = attr(style, "styleId");
    const level = /^heading ([1-3])$/i.exec(name)?.[1];
    return id && (level || /^title$/i.test(name)) ? [[id, level ? `Heading ${level}` : "Title"] as [string, string]] : [];
  }).sort(([, a], [, b]) => Number(b === "Title") - Number(a === "Title") || a.localeCompare(b));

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
  if (made instanceof HTMLAnchorElement && made.hasAttribute("href")) {
    const href = made.getAttribute("href")!;
    if (!href) made.removeAttribute("href");
    else if (href.startsWith(FIELD)) made.setAttribute("href", decodeURIComponent(href.slice(FIELD.length)));
  }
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

/** Word asks for a password before changing such a document, so Octavo doesn't change it either. */
function isGuarded(zip: Zip) {
  const guard = child(zip.xml("word/settings.xml"), "documentProtection");
  return /^(1|true|on)$/.test(attr(guard, "enforcement") ?? "");
}

function readOutline(zip: Zip, xml: string): OutlineItem[] {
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
  return [...parseXml(xml).getElementsByTagNameNS("*", "p")]
    .filter((p) => p.prefix === "w")
    .flatMap((p, i) => {
      const props = child(p, "pPr");
      const direct = attr(child(props, "outlineLvl"), "val");
      const level = direct !== undefined ? Number(direct) : levelOf(attr(child(props, "pStyle"), "val"));
      const title = [...p.getElementsByTagNameNS("*", "t")].map((t) => t.textContent).join("").trim();
      return level !== undefined && level < 6 && title ? [{ id: `${MARK}${i}`, title, level }] : [];
    });
}
