// Finds paragraphs in a Word document's XML by position, so an edit replaces a few characters and nothing else.

export type Paragraph = {
  /** Where the first thing after the paragraph's properties starts, or -1 for an empty tag. */
  contentStart: number;
  runs: { start: number; end: number; text: string }[];
  text: string;
  editable: boolean;
};

const TAG = /<(\/?)w:(p|pPr|t|tab|br|cr|fldChar|instrText|drawing|pict|object|sym|ins|del|sdt|hyperlink|footnoteReference|endnoteReference|noBreakHyphen|softHyphen|txbxContent)(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
// These draw something that isn't plain text, so changing the words around them could lose it.
const FIXED = new Set(["tab", "br", "cr", "fldChar", "instrText", "drawing", "pict", "object", "sym", "ins", "del", "footnoteReference", "endnoteReference", "noBreakHyphen", "softHyphen"]);

/** Paragraphs in document order, including ones nested in tables and text boxes. */
export function scanParagraphs(xml: string): Paragraph[] {
  const all: Paragraph[] = [];
  const stack: Paragraph[] = [];
  let properties = 0;
  let textStart = -1;
  TAG.lastIndex = 0;
  for (let match = TAG.exec(xml); match; match = TAG.exec(xml)) {
    const [whole, closing, name, , selfClosing] = match;
    const end = match.index + whole.length;
    const now = stack.at(-1);
    if (name === "p") {
      if (closing) stack.pop();
      else {
        const paragraph: Paragraph = { contentStart: selfClosing ? -1 : end, runs: [], text: "", editable: !selfClosing };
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
    } else if (!now || properties) continue;
    else if (name === "t") {
      if (closing) {
        const text = unescape(xml.slice(textStart, match.index));
        now.runs.push({ start: textStart, end: match.index, text });
        now.text += text;
      } else if (!selfClosing) textStart = end;
    } else if (FIXED.has(name!)) now.editable = false;
  }
  for (const paragraph of all) if (!paragraph.runs.length) paragraph.editable = false;
  return all;
}

/** Changes one paragraph's words. Only the runs that actually differ are rewritten, so formatting around the edit stays. */
export function replaceParagraphText(xml: string, index: number, next: string): string {
  const paragraph = scanParagraphs(xml)[index];
  if (!paragraph?.editable) throw new Error("This paragraph can't be edited.");
  const { text: before, runs } = paragraph;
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
    const tag = /^\s|\s$/.test(text) && !xml.slice(open, run.start).includes("xml:space") ? '<w:t xml:space="preserve">' : xml.slice(open, run.start);
    xml = xml.slice(0, open) + tag + escape(text) + xml.slice(run.end);
  }
  return xml;
}

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export const unescape = (text: string) =>
  text.includes("&")
    ? text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, code: string) =>
        code[0] === "#" ? String.fromCodePoint(code[1]!.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1))) : (NAMED[code] ?? all),
      )
    : text;
