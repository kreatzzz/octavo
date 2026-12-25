// Finds paragraphs in the XML of a Word document or a slide by position, so an edit replaces a few characters and nothing else.

import { COMPLEX } from "./wordPrepare";

export type Paragraph = {
  /** The whole paragraph, tags included. */
  start: number;
  end: number;
  /** Where the first thing after the paragraph's properties starts, or -1 for an empty tag. */
  contentStart: number;
  runs: { start: number; end: number; text: string }[];
  text: string;
  editable: boolean;
  /** It ends a section, so it can't be split or removed. */
  section: boolean;
};

/** Word's tags start with w:, those of slides with a:. */
export type Dialect = "w" | "a";

const tags = (dialect: Dialect) =>
  new RegExp(`<(/?)${dialect}:(p|pPr|sectPr|t|tab|br|cr|fld|fldChar|instrText|drawing|pict|object|sym|ins|del|sdt|hyperlink|footnoteReference|endnoteReference|noBreakHyphen|softHyphen|ruby|txbxContent)(?=[\\s/>])((?:[^>"']|"[^"]*"|'[^']*')*?)(/?)>`, "g");
// These draw something that isn't plain text, so changing the words around them could lose it.
const FIXED = new Set(["tab", "br", "cr", "fld", "fldChar", "instrText", "drawing", "pict", "object", "sym", "ins", "del", "footnoteReference", "endnoteReference", "noBreakHyphen", "softHyphen", "ruby"]);

/** Paragraphs in document order, including ones nested in tables and text boxes. */
export function scanParagraphs(xml: string, dialect: Dialect = "w"): Paragraph[] {
  const TAG = tags(dialect);
  const all: Paragraph[] = [];
  const stack: Paragraph[] = [];
  let properties = 0;
  let textStart = -1;
  for (let match = TAG.exec(xml); match; match = TAG.exec(xml)) {
    const [whole, closing, name, , selfClosing] = match;
    const end = match.index + whole.length;
    const now = stack.at(-1);
    if (name === "p") {
      if (closing) {
        const done = stack.pop();
        if (done) done.end = end;
      } else {
        const paragraph: Paragraph = { start: match.index, end, section: false, contentStart: selfClosing ? -1 : end, runs: [], text: "", editable: !selfClosing };
        if (now) now.editable = false;
        all.push(paragraph);
        if (!selfClosing) stack.push(paragraph);
      }
    } else if (name === "pPr") {
      if (selfClosing) {
        if (now && !properties) now.contentStart = end;
      } else if (closing) {
        properties--;
        if (now && !properties) now.contentStart = end;
      } else properties++;
    } else if (name === "sectPr") {
      if (now && properties) now.section = true;
    } else if (!now || properties) continue;
    else if (name === "t") {
      if (closing) {
        const text = unescape(xml.slice(textStart, match.index));
        now.runs.push({ start: textStart, end: match.index, text });
        now.text += text;
      } else if (!selfClosing) textStart = end;
    } else if (FIXED.has(name!)) now.editable = false;
  }
  for (const paragraph of all) if (paragraph.contentStart < 0) paragraph.editable = false;
  return all;
}

/** Changes one paragraph's words. Only the runs that actually differ are rewritten, so formatting around the edit stays. */
export function replaceParagraphText(xml: string, index: number, next: string, dialect: Dialect = "w"): string {
  const paragraph = scanParagraphs(xml, dialect)[index];
  if (!paragraph?.editable) throw new Error("This paragraph can't be edited.");
  const { text: before, runs } = paragraph;
  if (before === next) return xml;
  if (!runs.length) {
    // An empty paragraph remembers how its text should look in the mark at its end.
    const mark = dialect === "a" ? /<a:endParaRPr\b[^>]*?(?:\/>|>[\s\S]*?<\/a:endParaRPr>)/.exec(xml.slice(paragraph.contentStart, paragraph.end))?.[0].replaceAll("endParaRPr", "rPr") : markStyle(xml.slice(paragraph.start, paragraph.contentStart));
    const run = `<${dialect}:r>${mark ?? ""}<${dialect}:t${dialect === "w" ? ' xml:space="preserve"' : ""}>${escape(next)}</${dialect}:t></${dialect}:r>`;
    return xml.slice(0, paragraph.contentStart) + run + xml.slice(paragraph.contentStart);
  }
  let head = 0;
  while (head < before.length && head < next.length && before[head] === next[head]) head++;
  let tail = 0;
  while (tail < before.length - head && tail < next.length - head && before[before.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  const from = head;
  const to = before.length - tail;
  const inserted = next.slice(head, next.length - tail);

  let at = 0;
  let placed = false;
  const pieces = runs.map((run) => {
    const start = at;
    const end = (at += run.text.length);
    // New words join the run that holds the character before them, as they would when typing.
    const takes = !placed && from >= start && (from < end || (from === end && (from === to || run === runs.at(-1))));
    if (to <= start && !takes) return run.text;
    if (from >= end && !takes) return run.text;
    const kept = run.text.slice(0, Math.max(0, from - start));
    const rest = run.text.slice(Math.max(0, Math.min(run.text.length, to - start)));
    if (takes) placed = true;
    return kept + (takes ? inserted : "") + rest;
  });

  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i]!;
    const text = pieces[i]!;
    if (text === run.text) continue;
    const open = xml.lastIndexOf("<", run.start - 1);
    // Leading and trailing spaces only survive when the tag says so.
    const tag = dialect === "w" && /^\s|\s$/.test(text) && !xml.slice(open, run.start).includes("xml:space") ? '<w:t xml:space="preserve">' : xml.slice(open, run.start);
    xml = xml.slice(0, open) + tag + escape(text) + xml.slice(run.end);
  }
  return xml;
}

/** The look a paragraph gives to text typed into it, without marks for tracked changes. */
const markStyle = (props: string) => /<w:rPr>((?:(?!<w:rPr[ >])[\s\S])*?)<\/w:rPr>\s*(?:<w:(?:sectPr|pPrChange)[\s\S]*)?<\/w:pPr>/.exec(props)?.[0].match(/^<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0].replace(/<w:(ins|del|moveFrom|moveTo)\b[^>]*\/>/g, "");

/** Splits a paragraph in two, as Return does. Both halves keep its look, but a heading isn't followed by another one. */
export function splitParagraph(xml: string, index: number, at: number, bodyAfter: boolean): string {
  const paragraph = scanParagraphs(xml)[index];
  if (!paragraph?.editable || paragraph.section) throw new Error("This paragraph can't be split.");
  const { text } = paragraph;
  const whole = xml.slice(paragraph.start, paragraph.end);
  // Identifiers have to stay unique, so the copy goes without them, and so do bookmarks.
  let copy = whole.replace(/ w14:(paraId|textId)="[^"]*"/g, "").replace(/<w:bookmark(Start|End)\b[^>]*\/>/g, "");
  if (bodyAfter && at >= text.length) copy = copy.replace(/<w:pStyle\b[^>]*\/>|<w:outlineLvl\b[^>]*\/>/g, "");
  const first = replaceParagraphText(whole, 0, text.slice(0, at));
  const second = replaceParagraphText(copy, 0, text.slice(at));
  return xml.slice(0, paragraph.start) + first + second + xml.slice(paragraph.end);
}

/** Takes out an empty paragraph, unless something needs it: a section, or a table cell that would be left with none. */
export function removeParagraph(xml: string, index: number): string | undefined {
  const paragraph = scanParagraphs(xml)[index];
  if (!paragraph?.editable || paragraph.section || paragraph.text) return;
  const before = xml.slice(0, paragraph.start).trimEnd();
  const after = xml.slice(paragraph.end).trimStart();
  if (!before.endsWith("</w:p>") || (after.startsWith("</") && !before.endsWith("</w:p>"))) return;
  return xml.slice(0, paragraph.start) + xml.slice(paragraph.end);
}

export type Mark = "b" | "i" | "u";
// Word wants the properties of a run in this order.
const ORDER = "rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath rPrChange".split(" ");

/** Hebrew, Arabic, Hindi and others have a bold and an italic of their own. Word sets both, and so does this. */
const setMark = (props: string, mark: Mark, on: boolean) => (mark === "u" ? setOne(props, mark, on) : setOne(setOne(props, mark, on), `${mark}Cs`, on));

function setOne(props: string, mark: string, on: boolean) {
  const inner = props.replace(/^<w:rPr>|<\/w:rPr>$/g, "").replace(/^<w:rPr\/>$/, "");
  const kept = inner.replace(new RegExp(`<w:${mark}(?=[\\s/>])[^>]*/>`, "g"), "");
  // Said outright even when off, because the paragraph's style may turn it on.
  const tag = mark === "u" ? `<w:u w:val="${on ? "single" : "none"}"/>` : on ? `<w:${mark}/>` : `<w:${mark} w:val="0"/>`;
  let at = kept.length;
  let depth = 0;
  for (const match of kept.matchAll(/<(\/?)w:(\w+)[^>]*?(\/?)>/g)) {
    if (match[1]) { depth--; continue; }
    if (!depth && ORDER.indexOf(match[2]!) > ORDER.indexOf(mark)) { at = match.index; break; }
    if (!match[3]) depth++;
  }
  return `<w:rPr>${kept.slice(0, at)}${tag}${kept.slice(at)}</w:rPr>`;
}

/** Turns bold, italic or underline on or off for part of a paragraph. Runs are cut where the part starts and ends. */
export function markText(xml: string, index: number, from: number, to: number, mark: Mark, on: boolean): string {
  const paragraph = scanParagraphs(xml)[index];
  if (!paragraph?.editable || from >= to) return xml;
  let at = paragraph.text.length;
  for (const run of paragraph.runs.toReversed()) {
    const end = at;
    at -= run.text.length;
    const [a, b] = [Math.max(from, at) - at, Math.min(to, end) - at];
    if (a >= b) continue;
    const open = Math.max(xml.lastIndexOf("<w:r>", run.start), xml.lastIndexOf("<w:r ", run.start));
    const tag = xml.slice(open, xml.indexOf(">", open) + 1);
    const inside = xml.slice(open + tag.length, run.start);
    const props = /^\s*(<w:rPr>[\s\S]*?<\/w:rPr>|<w:rPr\/>)/.exec(inside)?.[1] ?? "";
    // What sits between the look and the text, such as a second piece of text in the same run.
    const textTag = xml.lastIndexOf("<w:t", run.start);
    const before = xml.slice(open, textTag);
    const lead = before.replace(tag, "").replace(props, "").trim();
    const piece = (text: string, look: string) => (text ? `${tag}${look}<w:t xml:space="preserve">${escape(text)}</w:t></w:r>` : "");
    const tail = xml.slice(run.end + "</w:t>".length);
    const rest = tail.slice(0, tail.indexOf("</w:r>")).trim();
    xml =
      xml.slice(0, open) + (lead ? `${tag}${props}${lead}</w:r>` : "") +
      piece(run.text.slice(0, a), props) + piece(run.text.slice(a, b), setMark(props, mark, on)) + piece(run.text.slice(b), props) +
      (rest ? `${tag}${props}${rest}</w:r>` : "") + tail.slice(tail.indexOf("</w:r>") + 6);
  }
  return xml;
}

/** Whether the marked look is already on for all of that part. Only what the runs say themselves counts, not their style. */
export function isMarked(xml: string, index: number, from: number, to: number, mark: Mark): boolean {
  const paragraph = scanParagraphs(xml)[index];
  let at = 0;
  return (paragraph?.runs ?? []).every((run) => {
    const start = at;
    at += run.text.length;
    if (at <= from || start >= to) return true;
    const open = Math.max(xml.lastIndexOf("<w:r>", run.start), xml.lastIndexOf("<w:r ", run.start));
    const props = /^<w:r\b[^>]*>\s*<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(xml.slice(open, run.start))?.[1] ?? "";
    const tag = new RegExp(`<w:${mark !== "u" && COMPLEX.test(run.text) ? `${mark}Cs` : mark}(?=[\\s/>])[^>]*>`).exec(props)?.[0];
    return tag !== undefined && !/w:val="(0|false|off|none)"/.test(tag);
  });
}

/** Gives a paragraph one of the document's own styles, or none for ordinary text. */
export function setStyle(xml: string, index: number, style: string | undefined): string {
  const paragraph = scanParagraphs(xml)[index];
  if (!paragraph?.editable) return xml;
  const open = xml.slice(paragraph.start, xml.indexOf(">", paragraph.start) + 1);
  const props = xml.slice(paragraph.start + open.length, paragraph.contentStart).replace(/<w:pStyle\b[^>]*\/>/, "").replace(/^\s*<w:pPr\/>\s*$/, "");
  const tag = style ? `<w:pStyle w:val="${escape(style)}"/>` : "";
  const next = !props.trim() ? (tag ? `<w:pPr>${tag}</w:pPr>` : "") : props.replace(/<w:pPr\b[^>]*>/, (start) => start + tag);
  return xml.slice(0, paragraph.start) + open + next + xml.slice(paragraph.contentStart);
}

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export const unescape = (text: string) =>
  text.includes("&")
    ? text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, code: string) =>
        code[0] === "#" ? String.fromCodePoint(code[1]!.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1))) : (NAMED[code] ?? all),
      )
    : text;
