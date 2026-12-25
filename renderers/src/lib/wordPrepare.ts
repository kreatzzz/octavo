// Rewrites a copy of the document into forms the Word renderer can draw. The file itself is never touched by this.
import { child, descendants, parseXml } from "./zip";

/** Word wraps text in containers that mean nothing for its look. The renderer drops what is inside some of them, so they go. */
export const unwrap = (xml: string) =>
  xml
    .replace(/<w:(sdtPr|sdtEndPr|customXmlPr|smartTagPr)\b(?:[^>]*\/>|[\s\S]*?<\/w:\1>)/g, "")
    // Word on the Mac keeps a second version of some pictures that nothing else can read.
    .replace(/<(\w+):AlternateContent\b[^>]*>\s*<\1:Choice\b[^>]*Requires="ma"[^>]*>[\s\S]*?<\/\1:Choice>\s*<\1:Fallback>([\s\S]*?)<\/\1:Fallback>\s*<\/\1:AlternateContent>/g, "$2")
    // An embedded file is shown by the picture that stands for it.
    .replace(/<o:OLEObject\b[^>]*(?:\/>|>[\s\S]*?<\/o:OLEObject>)/g, "")
    .replace(/<(\/?)w:object\b[^>]*>/g, "<$1w:pict>")
    // Words with their reading above them, as in Japanese, are shown with it in brackets after them.
    .replace(/<w:ruby>[\s\S]*?<w:rt>([\s\S]*?)<\/w:rt>[\s\S]*?<w:rubyBase>([\s\S]*?)<\/w:rubyBase>\s*<\/w:ruby>/g, (_, above: string, base: string) => {
      const words = (part: string) => [...part.matchAll(/<w:t(?: [^>]*)?>([^<]*)</g)].map((match) => match[1]).join("");
      return `<w:t>${words(base)}（${words(above)}）</w:t>`;
    })
    .replace(/<\/?w:(sdt|sdtContent|customXml|smartTag|fldSimple)(?=[\s/>])[^>]*>/g, "");

/** Marks an address that came from a field, because fields have no entry in the document's list of links. */
/** Scripts for which Word keeps bold and italic apart from the usual ones: Hebrew, Arabic, those of India, Thai, Khmer and so on. */
export const COMPLEX = /[\u0590-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufefc]/;
/** Shows their bold and italic, which the Word renderer passes over. */
export const complexLooks = (xml: string) =>
  /<w:[bi]Cs\b/.test(xml)
    ? xml.replace(/(<w:r(?: [^>]*)?>\s*<w:rPr>)((?:(?!<\/w:rPr>)[\s\S])*)(<\/w:rPr>)((?:(?!<\/w:r>)[\s\S])*)/g, (all, start: string, look: string, end: string, text: string) =>
        COMPLEX.test(text) ? start + ["b", "i"].reduce((now, mark) => (now.includes(`<w:${mark}Cs`) ? now.replace(new RegExp(`<w:${mark}(?=[\\s/>])[^>]*/>`), "").replace(`<w:${mark}Cs`, `<w:${mark}`) : now), look) + end + text : all)
    : xml;

export const FIELD = "#field:";

/** Older documents, and every reference to a heading or page, keep links as fields. These become ordinary links. */
export function fieldLinks(xml: string): string {
  // Text added while tracking changes would be lost inside a link.
  xml = xml.replace(/<w:hyperlink\b[^>]*>[\s\S]*?<\/w:hyperlink>/g, (link) => link.replace(/<\/?w:ins\b[^>]*>/g, ""));
  if (!/HYPERLINK|REF\b/.test(xml)) return xml;
  const open = (instruction: string) => {
    const words = instruction.replaceAll("&quot;", '"').trim();
    const [, web, name] = /^HYPERLINK\s+(?:"([^"]*)"|(?!\\)(?:\S+))?(?:.*?\\l\s+"([^"]*)")?/i.exec(words) ?? [];
    const place = name ?? /^(?:PAGE|NOTE)?REF\s+(\S+).*\\h/i.exec(words)?.[1];
    if (web) return `<w:hyperlink w:anchor="${FIELD.slice(1)}${encodeURIComponent((web + (name ? `#${name}` : "")).replaceAll("&amp;", "&"))}">`;
    return place ? `<w:hyperlink w:anchor="${place}">` : undefined;
  };
  xml = xml.replace(/<w:fldSimple\b[^>]*w:instr="([^"]*)"[^>]*>((?:(?!<w:fldSimple|<w:hyperlink)[\s\S])*?)<\/w:fldSimple>/g, (whole, instruction: string, inside: string) => {
    const start = open(instruction);
    return start ? `${start}${inside}</w:hyperlink>` : whole;
  });
  // The rest are spread over several runs: begin, the instruction, separate, the words you see, end.
  const cuts: { at: number; put: string }[] = [];
  const fields: { instruction: string; from?: number }[] = [];
  for (const run of xml.matchAll(/<w:r[ >](?:(?!<w:r[ >])[\s\S])*?<\/w:r>/g)) {
    for (const part of run[0].matchAll(/w:fldCharType="(\w+)"|<w:instrText\b[^>]*>([^<]*)</g)) {
      const field = fields.at(-1);
      if (part[1] === "begin") fields.push({ instruction: "" });
      else if (part[2] !== undefined && field && field.from === undefined) field.instruction += part[2];
      else if (part[1] === "separate" && field) field.from = run.index + run[0].length;
      else if (part[1] === "end" && fields.pop() && field?.from !== undefined) {
        const start = open(field.instruction);
        // Only within one paragraph, and not around or inside another link.
        const inside = xml.slice(field.from, run.index);
        const before = xml.slice(Math.max(0, field.from - 20_000), field.from);
        if (start && inside && !/<\/?w:(p|hyperlink)[ >]/.test(inside) && before.lastIndexOf("<w:hyperlink") <= before.lastIndexOf("</w:hyperlink")) cuts.push({ at: field.from, put: start }, { at: run.index, put: "</w:hyperlink>" });
      }
    }
  }
  // A field inside another one ends first, so the outer one is left alone.
  let out = "";
  let from = 0;
  let last = -1;
  for (let i = 0; i < cuts.length; i += 2) {
    const [start, end] = [cuts[i]!, cuts[i + 1]!];
    if (start.at < last) continue;
    out += xml.slice(from, start.at) + start.put + xml.slice(start.at, end.at) + end.put;
    from = last = end.at;
  }
  return out + xml.slice(from);
}

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const twips = (emu: string | null | undefined) => Math.round(Number(emu ?? 0) / 635);

/** Text boxes become small tables just before the paragraph they hang on. They may move a little, but nothing in them is lost. */
export function textBoxes(xml: string, colors: Record<string, string>): string {
  if (!/<w:txbxContent[\s>]/.test(xml)) return xml;
  const doc = parseXml(xml);
  // The older form of a drawing says the same again.
  for (const old of descendants(doc, "Fallback")) if (child(old.parentElement, "Choice")) old.remove();
  const color = (part: Element | undefined) => {
    const exact = descendants(part, "srgbClr")[0]?.getAttribute("val");
    return exact ?? colors[descendants(part, "schemeClr")[0]?.getAttribute("val") ?? ""];
  };
  const make = (name: string, values: Record<string, string | number> = {}, ...inside: (Element | undefined)[]) => {
    const node = doc.createElementNS(W, `w:${name}`);
    for (const [key, value] of Object.entries(values)) node.setAttributeNS(W, `w:${key}`, String(value));
    node.append(...inside.filter((it) => it !== undefined));
    return node;
  };
  const hosts = new Set<Element>();
  const next = new Map<Element, Element>();
  // From the last to the first, so a box inside a box is done before the one around it.
  for (const content of descendants(doc, "txbxContent").reverse()) {
    let host: Element = content;
    while (host.parentElement && host.parentElement.localName !== "p") host = host.parentElement;
    const paragraph = host.parentElement;
    if (!paragraph || host === content) continue;
    let shape: Element | null = content;
    while (shape && !["wsp", "shape", "rect", "roundrect"].includes(shape.localName)) shape = shape.parentElement;
    const css = shape?.getAttribute("style") ?? "";
    const look = child(shape, "spPr");
    const style = child(shape, "style");
    const line = child(look, "ln");
    const drawn = (name: string) => { const ref = child(style, name); return ref && ref.getAttribute("idx") !== "0" ? color(ref) : undefined; };
    const fill = child(look, "noFill") ? undefined : (color(child(look, "solidFill")) ?? drawn("fillRef") ?? /^#([\da-f]{6})/i.exec(shape?.getAttribute("fillcolor") ?? "")?.[1]);
    const edge = child(line, "noFill") ? undefined : (color(line) ?? drawn("lnRef"));
    const around = descendants(host, "anchor")[0] ?? descendants(host, "inline")[0];
    const width = twips(descendants(look, "ext").find((ext) => ext.hasAttribute("cx"))?.getAttribute("cx") ?? child(around, "extent")?.getAttribute("cx")) || Math.round(Number(/\bwidth:([\d.]+)pt/.exec(css)?.[1] ?? 0) * 20) || 4000;
    const side = child(around, "positionH");
    const align = child(side, "align")?.textContent ?? "";
    const indent = Math.min(7000, twips(child(side, "posOffset")?.textContent));
    const table = make("tbl", {},
      make("tblPr", {},
        make("tblW", { w: width, type: "dxa" }),
        ["center", "right"].includes(align) ? make("jc", { val: align }) : indent > 0 ? make("tblInd", { w: indent, type: "dxa" }) : undefined,
        edge ? make("tblBorders", {}, ...["top", "left", "bottom", "right"].map((name) => make(name, { val: "single", sz: 6, space: 0, color: edge }))) : undefined,
        make("tblLayout", { type: "fixed" })),
      make("tblGrid", {}, make("gridCol", { w: width })),
      make("tr", {}, make("tc", {}, make("tcPr", {}, make("tcW", { w: width, type: "dxa" }), fill ? make("shd", { val: "clear", color: "auto", fill }) : undefined), ...content.children)));
    for (const mark of descendants(table, "bookmarkStart")) mark.remove();
    paragraph.parentElement!.insertBefore(table, next.get(paragraph) ?? paragraph);
    next.set(paragraph, table);
    hosts.add(host);
  }
  hosts.forEach((host) => host.remove());
  return new XMLSerializer().serializeToString(doc);
}

/** The colours a document names instead of spelling out. */
export function themeColors(theme: string | undefined): Record<string, string> {
  const named = Object.fromEntries([...(theme ?? "").matchAll(/<a:(dk1|lt1|dk2|lt2|accent\d|hlink|folHlink)>\s*<a:\w+ [^>]*?(?:lastClr|srgbClr val|val)="([\dA-Fa-f]{6})"/g)].map((match) => [match[1]!, match[2]!]));
  return { ...named, bg1: named.lt1 ?? "FFFFFF", tx1: named.dk1 ?? "000000", bg2: named.lt2 ?? "FFFFFF", tx2: named.dk2 ?? "000000" };
}
