// Turns OpenDocument text and slides into HTML. It covers what most documents use:
// paragraph and character styles, lists, tables, pictures and slide layout.
import { Zip, attr, child, children, descendants } from "./zip";
import { el } from "../view";

const TEXT_PROPS: Record<string, string> = {
  color: "color", "font-size": "font-size", "font-weight": "font-weight", "font-style": "font-style", "background-color": "background-color",
  "letter-spacing": "letter-spacing", "font-variant": "font-variant", "text-transform": "text-transform",
};
const BLOCK_PROPS: Record<string, string> = {
  "text-align": "text-align", "margin-top": "margin-top", "margin-bottom": "margin-bottom", "margin-left": "margin-left", "margin-right": "margin-right",
  "text-indent": "text-indent", "line-height": "line-height", "background-color": "background-color", padding: "padding",
  "padding-top": "padding-top", "padding-bottom": "padding-bottom", "padding-left": "padding-left", "padding-right": "padding-right",
  border: "border", "border-top": "border-top", "border-bottom": "border-bottom", "border-left": "border-left", "border-right": "border-right",
};

export class Odf {
  readonly content: Document;
  readonly missing = new Set<string>();
  private styles = new Map<string, Element>();
  private defaults = new Map<string, Element>();
  private fonts = new Map<string, string>();
  private lists = new Map<string, Element>();
  private cache = new Map<string, Record<string, string>>();
  private styleDoc: Document | undefined;
  private notes = 0;

  constructor(readonly zip: Zip) {
    this.content = zip.xml("content.xml")!;
    this.styleDoc = zip.xml("styles.xml");
    for (const doc of [this.styleDoc, this.content]) {
      for (const font of descendants(doc, "font-face")) this.fonts.set(attr(font, "name")!, (attr(font, "font-family") ?? "").replace(/["']/g, ""));
      for (const style of descendants(doc, "default-style")) this.defaults.set(attr(style, "family")!, style);
      for (const style of descendants(doc, "style")) this.styles.set(`${attr(style, "family")}/${attr(style, "name")}`, style);
      for (const list of descendants(doc, "list-style")) if (attr(list, "name")) this.lists.set(attr(list, "name")!, list);
    }
  }

  /** CSS for a named style, with everything it inherits. */
  css(family: string, name: string | undefined | null): Record<string, string> {
    const key = `${family}/${name}`;
    const known = this.cache.get(key);
    if (known) return known;
    this.cache.set(key, {});
    const style = name ? this.styles.get(key) : this.defaults.get(family);
    const parent = style && name ? this.css(family, attr(style, "parent-style-name")) : {};
    const css = { ...parent, ...this.own(style) };
    this.cache.set(key, css);
    return css;
  }

  styleOf = (family: string, name: string | null | undefined) => (name ? this.styles.get(`${family}/${name}`) : undefined);

  outlineLevel(name: string | null | undefined): number | undefined {
    const style = this.styleOf("paragraph", name);
    return style && (Number(attr(style, "default-outline-level")) || this.outlineLevel(attr(style, "parent-style-name")));
  }

  private own(style: Element | undefined) {
    const css: Record<string, string> = {};
    for (const props of style?.children ?? []) {
      const kind = props.localName;
      if (kind === "text-properties") {
        for (const [from, to] of Object.entries(TEXT_PROPS)) {
          const value = attr(props, from);
          if (value && value !== "auto") css[to] = value;
        }
        const font = attr(props, "font-name") ?? undefined;
        const family = (font && this.fonts.get(font)) || font || attr(props, "font-family");
        if (family) css["font-family"] = `"${family.replace(/["\\]/g, "")}", system-ui, sans-serif`;
        const lines = [
          (attr(props, "text-underline-style") ?? "none") !== "none" ? "underline" : "",
          (attr(props, "text-line-through-style") ?? "none") !== "none" ? "line-through" : "",
        ].filter(Boolean);
        if (lines.length) css["text-decoration"] = lines.join(" ");
        const position = attr(props, "text-position");
        if (position && !position.startsWith("0")) {
          css["vertical-align"] = /^(super|\d)/.test(position) ? "super" : "sub";
          css["font-size"] = "0.65em";
        }
      } else if (/^(paragraph|table-cell|graphic|section)-properties$/.test(kind)) {
        for (const [from, to] of Object.entries(BLOCK_PROPS)) {
          const value = attr(props, from);
          if (value) css[to] = value === "start" ? "left" : value === "end" ? "right" : value;
        }
        const align = attr(props, "vertical-align") ?? attr(props, "textarea-vertical-align");
        if (align) css["--v"] = align === "middle" ? "center" : align === "bottom" ? "flex-end" : "flex-start";
        if (align && kind === "table-cell-properties") css["vertical-align"] = align;
        if (attr(props, "break-before") === "page") css["--break"] = "page";
        if (kind === "graphic-properties") {
          const fill = attr(props, "fill");
          if (fill === "solid") css["background-color"] = attr(props, "fill-color") ?? "transparent";
          else if (fill === "none") css["background-color"] = "transparent";
          const stroke = attr(props, "stroke");
          if (stroke && stroke !== "none") css.border = `${attr(props, "stroke-width") ?? "1px"} solid ${attr(props, "stroke-color") ?? "#000"}`;
        }
      } else if (kind === "table-column-properties") css.width = attr(props, "column-width") ?? "";
      else if (kind === "table-row-properties") css.height = attr(props, "row-height") ?? attr(props, "min-row-height") ?? "";
      else if (kind === "drawing-page-properties" && attr(props, "fill") === "solid") css["background-color"] = attr(props, "fill-color") ?? "";
      else if (kind === "drawing-page-properties" && attr(props, "fill") === "bitmap") css["--bitmap"] = attr(props, "fill-image-name") ?? "";
    }
    return css;
  }

  apply<T extends HTMLElement>(node: T, family: string, name: string | null | undefined): T {
    for (const [key, value] of Object.entries(this.css(family, name))) if (value) node.style.setProperty(key, value);
    return node;
  }

  picture(href: string | undefined): string | undefined {
    const path = href?.replace(/^\.\//, "") ?? "";
    const type = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", svg: "image/svg+xml" }[path.split(".").pop()?.toLowerCase() ?? ""];
    const data = type ? this.zip.read(path) : undefined;
    if (!data) {
      this.missing.add("Some drawings are in a format that can't be shown.");
      return;
    }
    return URL.createObjectURL(new Blob([data.slice()], { type }));
  }

  /** Page size and margins of the first page style. */
  page(name?: string) {
    const masters = descendants(this.styleDoc, "master-page");
    const master = masters.find((m) => attr(m, "name") === name) ?? masters[0];
    const layout = descendants(this.styleDoc, "page-layout").find((l) => attr(l, "name") === attr(master, "page-layout-name"));
    const props = child(layout, "page-layout-properties");
    const get = (key: string, fallback: string) => attr(props, key) ?? fallback;
    const margin = get("margin", "2cm");
    return {
      master,
      width: get("page-width", "21cm"),
      height: get("page-height", "29.7cm"),
      padding: ["top", "right", "bottom", "left"].map((side) => get(`margin-${side}`, margin)).join(" "),
    };
  }

  blocks(parent: Element, into: HTMLElement, depth = 0) {
    for (const node of parent.children) this.block(node, into, depth);
    return into;
  }

  private block(node: Element, into: HTMLElement, depth: number) {
    switch (node.localName) {
      case "h":
      case "p": {
        const level = node.localName === "h" ? Number(attr(node, "outline-level") ?? 1) : undefined;
        const name = attr(node, "style-name");
        const block = this.apply(el(level ? (`h${Math.min(level, 6)}` as "h1") : "p"), "paragraph", name);
        this.inline(node, block);
        if (!block.textContent && !block.childElementCount) block.append(el("br"));
        into.append(block);
        break;
      }
      case "list": {
        const style = this.lists.get(attr(node, "style-name") ?? into.dataset.list ?? "");
        const rule = [...(style?.children ?? [])].find((l) => Number(attr(l, "level")) === depth + 1);
        const numbered = rule?.localName === "list-level-style-number";
        const list = el(numbered ? "ol" : "ul");
        list.dataset.list = attr(node, "style-name") ?? into.dataset.list ?? "";
        const format = attr(rule, "num-format");
        list.style.listStyleType = numbered
          ? ({ a: "lower-alpha", A: "upper-alpha", i: "lower-roman", I: "upper-roman", "": "none" }[format ?? "1"] ?? "decimal")
          : ["disc", "circle", "square"][depth % 3]!;
        for (const item of node.children) {
          const li = el("li");
          li.dataset.list = list.dataset.list;
          this.blocks(item, li, depth + 1);
          list.append(li);
        }
        into.append(list);
        break;
      }
      case "table":
        into.append(this.table(node));
        break;
      case "section":
      case "index-body":
      case "text-box":
        this.blocks(node, into.appendChild(this.apply(el("div"), "section", attr(node, "style-name"))), depth);
        break;
      case "table-of-content":
      case "illustration-index":
      case "alphabetical-index":
      case "bibliography":
      case "user-index":
        for (const body of children(node, "index-body")) this.blocks(body, into, depth);
        break;
      case "index-title":
      case "list-header":
      case "soft-page-break":
        this.blocks(node, into, depth);
        break;
      case "frame":
      case "custom-shape":
      case "rect":
      case "g":
        this.inlineNode(node, into);
    }
  }

  private table(node: Element) {
    const table = this.apply(el("table"), "table", attr(node, "style-name"));
    const group = el("colgroup");
    for (const column of descendants(node, "table-column")) {
      const repeat = Math.min(Number(attr(column, "number-columns-repeated") ?? 1), 64);
      for (let i = 0; i < repeat; i++) group.append(this.apply(el("col"), "table-column", attr(column, "style-name")));
    }
    table.append(group);
    const addRows = (parent: Element, into: HTMLElement) => {
      for (const row of parent.children) {
        if (row.localName === "table-header-rows") addRows(row, table.appendChild(el("thead")));
        else if (row.localName === "table-rows" || row.localName === "table-row-group") addRows(row, into);
        else if (row.localName === "table-row") {
          const tr = el("tr");
          for (const cell of children(row, "table-cell")) {
            const td = this.apply(el("td"), "table-cell", attr(cell, "style-name"));
            td.colSpan = Number(attr(cell, "number-columns-spanned") ?? 1);
            td.rowSpan = Number(attr(cell, "number-rows-spanned") ?? 1);
            this.blocks(cell, td);
            tr.append(td);
          }
          into.append(tr);
        }
      }
    };
    addRows(node, table.appendChild(el("tbody")));
    const head = table.querySelector("thead");
    if (head) table.insertBefore(head, table.tBodies[0] ?? null);
    return table;
  }

  inline(parent: Element, into: HTMLElement) {
    for (const node of parent.childNodes) {
      if (node instanceof Text) into.append(node.data.replace(/\s+/g, " "));
      else if (node instanceof Element) this.inlineNode(node, into);
    }
  }

  private inlineNode(node: Element, into: HTMLElement) {
    switch (node.localName) {
      case "span":
        this.inline(node, into.appendChild(this.apply(el("span"), "text", attr(node, "style-name"))));
        break;
      case "a": {
        const link = el("a", { href: attr(node, "href") ?? "" });
        this.inline(node, into.appendChild(link));
        break;
      }
      case "s":
        into.append("\u00a0".repeat(Math.min(Number(attr(node, "c") ?? 1), 200)));
        break;
      case "tab":
        into.append(el("span", { textContent: "\t", style: "white-space:pre;tab-size:1.25cm" }));
        break;
      case "line-break":
        into.append(el("br"));
        break;
      case "note": {
        const body = child(node, "note-body");
        const mark = el("sup", { textContent: child(node, "note-citation")?.textContent ?? String(++this.notes) });
        mark.dataset.note = body?.textContent?.trim() ?? "";
        into.append(mark);
        break;
      }
      case "frame":
      case "custom-shape":
      case "rect":
      case "ellipse":
      case "g": {
        const box = this.frame(node);
        if (attr(node, "anchor-type") === "as-char" || into.tagName === "DIV") box.style.display = "inline-block";
        into.append(box);
        break;
      }
      case "annotation":
        this.missing.add("Comments are not shown.");
        break;
      case "tracked-changes":
      case "change":
      case "change-start":
      case "change-end":
        this.missing.add("Tracked changes are shown as if they were accepted.");
        break;
      case "bookmark":
      case "bookmark-start":
      case "reference-mark":
      case "reference-mark-start":
        into.append(el("span", { id: attr(node, "name") ?? "" }));
        break;
      case "bookmark-ref":
      case "reference-ref":
        this.inline(node, into.appendChild(el("a", { href: `#${attr(node, "ref-name")}` })));
        break;
      case "soft-page-break":
      case "bookmark-end":
        break;
      default:
        this.inline(node, into);
    }
  }

  /** A picture, text box or simple shape at its own size. */
  frame(node: Element): HTMLElement {
    const presentation = attr(node, "presentation-style-name") ?? node.getAttribute("presentation:style-name");
    const box = el("div", { className: "frame" });
    this.apply(box, presentation ? "presentation" : "graphic", presentation ?? attr(node, "style-name"));
    for (const key of ["width", "height"] as const) {
      const value = attr(node, key);
      if (value) box.style[key] = value;
    }
    if (node.localName === "ellipse" || /ellipse/.test(attr(child(node, "enhanced-geometry"), "type") ?? "")) box.style.borderRadius = "50%";
    if (/round-rect/.test(attr(child(node, "enhanced-geometry"), "type") ?? "")) box.style.borderRadius = "0.3cm";
    const image = children(node, "image").map((i) => this.picture(attr(i, "href"))).find(Boolean);
    if (image) {
      box.append(el("img", { src: image, alt: child(node, "desc")?.textContent ?? child(node, "title")?.textContent ?? "" }));
      box.style.backgroundColor = "transparent";
    } else if (child(node, "object")) this.missing.add("Embedded charts and formulas are not shown.");
    const text = child(node, "text-box") ?? (["custom-shape", "rect", "ellipse"].includes(node.localName) ? node : undefined);
    if (text) this.blocks(text, box);
    for (const table of children(node, "table")) box.append(this.table(table));
    if (node.localName === "g") for (const part of node.children) this.inlineNode(part, box);
    const target = attr(descendants(child(node, "event-listeners"), "event-listener")[0], "href");
    if (target) box.append(el("a", { className: "cover", href: target }));
    return box;
  }
}
