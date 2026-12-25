// Parts of Word's layout that docx-preview leaves out, added to the page it has drawn.
import { type Zip, attr, child, children } from "./zip";

/** Paragraph styles that ask for no space between neighbours of the same style, as lists usually do. */
export function tightStyles(zip: Zip): Set<string> {
  const styles = new Map(children(zip.xml("word/styles.xml")?.documentElement, "style").map((style) => [attr(style, "styleId") ?? "", style]));
  const isTight = (id: string, depth = 0): boolean => {
    const style = styles.get(id);
    if (!style || depth > 20) return false;
    const own = child(child(style, "pPr"), "contextualSpacing");
    return own ? !/^(0|false|off)$/.test(attr(own, "val") ?? "") : isTight(attr(child(style, "basedOn"), "val") ?? "", depth + 1);
  };
  return new Set([...styles.keys()].filter((id) => isTight(id)).map(className));
}

/** The class docx-preview gives a style. */
const className = (id: string) => `docx_${id.replace(/[ .]+/g, "-").replace(/[&]+/g, "and").toLowerCase()}`;

/** With `only`, nothing but those paragraphs is looked at. */
export function finishWord(body: HTMLElement, tight: Set<string>, only?: HTMLElement[]) {
  const styleOf = (node: Element | null) => (node?.tagName === "P" ? [...node.classList].find((name) => tight.has(name)) : undefined);
  const lists: { block: HTMLElement; hang: number; size: string; family: string }[] = [];
  for (const block of only ?? body.querySelectorAll<HTMLElement>("p")) {
    const style = styleOf(block);
    if (style && styleOf(block.nextElementSibling) === style) {
      block.style.marginBottom = "0";
      (block.nextElementSibling as HTMLElement).style.marginTop = "0";
    }
    if (block.className.includes("docx-num-")) {
      const text = getComputedStyle([...block.querySelectorAll("span")].find((span) => span.textContent) ?? block);
      lists.push({ block, hang: -parseFloat(getComputedStyle(block).textIndent), size: text.fontSize, family: text.fontFamily });
    }
  }
  // A list's marker looks like its text, and the text starts where the paragraph's indent says.
  for (const { block, hang, size, family } of lists) {
    block.style.fontSize = size;
    block.style.fontFamily = family;
    if (hang > 0) block.style.setProperty("--hang", `${hang}px`);
  }
  if (!only) for (const table of body.querySelectorAll("table")) bandTable(table);
}

/** Word writes down which rows and cells a table style treats differently. Other apps leave that to the reader. */
function bandTable(table: HTMLTableElement) {
  const { classList: look, rows } = table;
  if ([...rows].some((row) => row.className || [...row.cells].some((cell) => /(first|last|odd|even)-/.test(cell.className)))) return;
  const header = look.contains("first-row") ? 1 : 0;
  const heading = look.contains("first-col") ? 1 : 0;
  [...rows].forEach((row, r) => {
    if (header && r === 0) row.classList.add("first-row");
    else if (look.contains("last-row") && r === rows.length - 1) row.classList.add("last-row");
    else row.classList.add((r - header) % 2 ? "even-row" : "odd-row");
    [...row.cells].forEach((cell, c) => {
      if (heading && c === 0) cell.classList.add("first-col");
      else if (look.contains("last-col") && c === row.cells.length - 1) cell.classList.add("last-col");
      else cell.classList.add((c - heading) % 2 ? "even-col" : "odd-col");
    });
  });
}
