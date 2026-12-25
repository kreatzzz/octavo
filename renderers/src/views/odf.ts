import { fitToWidth } from "../lib/fit";
import { Odf } from "../lib/odf";
import { paginate } from "../lib/paginate";
import { Zip, attr, child, children, descendants } from "../lib/zip";
import { OpenError, type Opener, el, setPinchZoom } from "../view";

export const open: Opener = async ({ bytes, request }, root) => {
  const zip = new Zip(bytes);
  if (!zip.has("content.xml")) throw new OpenError("damaged", "This isn't an OpenDocument file, although its name says so.");
  if (/<(\w+:)?encryption-data/.test(zip.text("META-INF/manifest.xml") ?? "")) throw new OpenError("password", "This document is locked with a password.");
  const odf = new Odf(zip);
  const body = child(odf.content, "body");
  const title = descendants(zip.xml("meta.xml"), "title")[0]?.textContent ?? undefined;
  const slides = child(body, "presentation") ?? child(body, "drawing");
  setPinchZoom(true);
  const host = el("div", { className: "odf" });
  root.append(host);

  if (slides) {
    const outline = children(slides, "page").map((page, i) => {
      const { master, width, height } = odf.page(attr(page, "master-page-name"));
      const sheet = el("section", { className: "paper slide", id: `slide-${i}`, style: `width:${width};height:${height}` });
      sheet.dataset.page = String(i + 1);
      for (const style of [attr(master, "style-name"), attr(page, "style-name")]) {
        const color = odf.css("drawing-page", style)["background-color"];
        if (color) sheet.style.backgroundColor = color;
      }
      const place = (node: Element, href?: string): void => {
        // A link around a frame.
        if (node.localName === "a") return [...node.children].forEach((inner) => place(inner, attr(node, "href")));
        const at = attr(node, "x");
        if (!at && node.localName !== "g") return;
        const box = odf.frame(node);
        if (href) box.append(el("a", { className: "cover", href }));
        box.style.position = "absolute";
        box.style.left = at ?? "0";
        box.style.top = attr(node, "y") ?? "0";
        sheet.append(box);
      };
      // Placeholders on the master are only hints for the author.
      for (const node of master?.children ?? []) if (!attr(node, "class") && node.localName !== "notes") place(node);
      for (const node of page.children) if (node.localName !== "notes" && node.localName !== "g") place(node);
        else if (node.localName === "g") [...node.children].forEach((inner) => place(inner));
      host.append(sheet);
      const heading = [...page.children].find((node) => attr(node, "class") === "title");
      return { id: `slide-${i}`, title: heading?.textContent?.trim() || `Slide ${i + 1}`, level: 0 };
    });
    fitToWidth(host);
    const names = children(slides, "page").map((page) => attr(page, "name"));
    const jump = (name: string) => {
      const at = names.indexOf(name);
      const page = at < 0 ? undefined : host.querySelectorAll(".paper")[at];
      page?.scrollIntoView();
      return page !== undefined;
    };
    return { title, outline, jump, notes: [...odf.missing, "Animations are not played."] };
  }

  const text = child(body, "text");
  if (!text) throw new OpenError("unsupported", "This kind of OpenDocument file can't be shown yet.");
  const { width, height, padding } = odf.page();
  const sheet = el("section", { className: "paper", style: `width:${width};min-height:${height};padding:${padding}` });
  const article = odf.blocks(text, el("article"));
  sheet.append(article);
  host.append(sheet);
  const outline = [...article.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")]
    .filter((node) => node.textContent?.trim())
    .map((node, i) => {
      node.id = `heading-${i}`;
      return { id: node.id, title: node.textContent!.trim(), level: Number(node.tagName[1]) - 1 };
    });
  await document.fonts.ready;
  breakBefore(article, sheet);
  paginate(host, ".paper", ":scope > article");
  host.querySelectorAll<HTMLElement>(".paper").forEach((page, i) => (page.dataset.page = String(i + 1)));
  fitToWidth(host);
  void request;
  // LibreOffice points at a heading by its words: "1.Chapter 2|outline".
  const jump = (name: string) => {
    const words = /^(?:[\d.]*\.)?(.*)\|outline$/.exec(name)?.[1]?.trim();
    const heading = outline.find((item) => item.title === words);
    if (heading) host.querySelector(`#${heading.id}`)!.scrollIntoView();
    return heading !== undefined;
  };
  return { title, outline, jump, notes: ["Page breaks can fall in different places than in LibreOffice.", ...odf.missing] };
};

/** Starts a new sheet wherever the author asked for one. */
function breakBefore(article: HTMLElement, sheet: HTMLElement) {
  let current = sheet;
  let target = article;
  for (const block of [...article.children] as HTMLElement[]) {
    if (block.style.getPropertyValue("--break") === "page" && target.childElementCount && block !== article.firstElementChild) {
      const next = sheet.cloneNode(false) as HTMLElement;
      target = next.appendChild(el("article"));
      current.after(next);
      current = next;
    }
    if (target !== article) target.append(block);
  }
}
