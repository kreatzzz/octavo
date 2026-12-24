import "foliate-js/view.js";
import { type OutlineItem, type Theme, send } from "../host";
import { follow, quiet, say } from "../lib/links";
import { OpenError, type Opener } from "../view";

type TocItem = { label?: string; href?: string; subitems?: TocItem[] };
type Location = { fraction?: number; tocItem?: { label?: string }; location?: { current: number; total: number } };
type FoliateView = HTMLElement & {
  book: { toc?: TocItem[]; metadata?: { title?: string | Record<string, string> }; sections: { createDocument?(): Promise<Document> }[]; dir?: string };
  renderer: HTMLElement & { setStyles?(css: string): void; next(): Promise<void>; prev(): Promise<void> };
  open(file: File): Promise<void>;
  goTo(target: string): Promise<unknown>;
  resolveNavigation(target: string): { index: number; anchor?(doc: Document): Element | Range | null } | undefined;
  goToFraction(fraction: number): Promise<void>;
  goLeft(): Promise<void>;
  goRight(): Promise<void>;
  search(options: { query: string }): AsyncGenerator<"done" | { subitems?: { cfi: string }[]; cfi?: string; progress?: number }>;
  clearSearch(): void;
};

export const open: Opener = async ({ bytes, name, request }, root) => {
  const view = document.createElement("foliate-view") as FoliateView;
  view.className = "book";
  root.append(view);
  try {
    await view.open(new File([bytes.slice()], name));
  } catch (error) {
    if (/drm|encrypt/i.test(String(error))) throw new OpenError("password", "This book is protected by its shop and only opens in their app.");
    throw error;
  }
  let theme = request.theme;
  let size = request.options?.textSize ?? 1;
  const style = () => {
    view.renderer.setStyles?.(bookCss(theme, size));
    view.renderer.setAttribute("margin", "24px");
    view.renderer.setAttribute("gap", "7%");
    view.renderer.setAttribute("max-inline-size", "680px");
  };
  style();

  view.addEventListener("load", (event) => {
    const { doc } = (event as CustomEvent<{ doc: Document }>).detail;
    // A tap near either edge turns the page, a tap in the middle shows the controls.
    doc.addEventListener("click", (click) => {
      // The first tap after a footnote only puts the footnote away.
      if (quiet() && !(click.target as Element).closest?.("a[href]")) return;
      if ((click.target as Element).closest?.("a[href]") || !doc.getSelection()?.isCollapsed) return;
      const frame = doc.defaultView?.frameElement?.getBoundingClientRect();
      const x = (frame?.left ?? 0) + click.clientX;
      if (x < innerWidth * 0.22) void view.goLeft();
      else if (x > innerWidth * 0.78) void view.goRight();
      else send({ type: "tap" });
    });
  });
  view.addEventListener("external-link", (event) => {
    event.preventDefault();
    follow((event as CustomEvent<{ href_: string }>).detail.href_, root);
  });
  view.addEventListener("link", (event) => {
    const { a, href } = (event as CustomEvent<{ a: Element; href: string }>).detail;
    const kind = `${a.getAttributeNS("http://www.idpf.org/2007/ops", "type")} ${a.getAttribute("role")}`;
    if (!/noteref/.test(kind) && !a.closest("sup") && !a.querySelector("sup")) return;
    event.preventDefault();
    void footnote(view, href).then((text) => (text ? say(text) : view.goTo(href)));
  });
  view.addEventListener("relocate", (event) => {
    const { fraction } = (event as CustomEvent<Location>).detail;
    // While a chapter is still being laid out the reader can't say where it is.
    if (fraction === undefined || !Number.isFinite(fraction)) return;
    send({ type: "place", index: 0, count: 0, label: `${Math.round(fraction * 100)}%`, fraction });
  });
  await view.goToFraction(request.fraction ?? 0);

  const outline: OutlineItem[] = [];
  const add = (items: TocItem[] | undefined, level: number) => {
    for (const item of items ?? []) {
      if (item.href && item.label?.trim()) outline.push({ id: item.href, title: item.label.trim(), level });
      add(item.subitems, level + 1);
    }
  };
  add(view.book.toc, 0);
  const title = view.book.metadata?.title;

  let hits: string[] = [];
  let at = -1;
  let search = 0;
  const show = () => {
    send({ type: "found", current: at + 1, count: hits.length });
    const hit = hits[at];
    if (hit) void view.goTo(hit);
  };
  return {
    title: typeof title === "string" ? title : title && Object.values(title)[0],
    outline,
    can: { search: true, textSize: true },
    ownPlace: true,
    goTo: (id) => void view.goTo(id),
    restore: () => {},
    setTheme: (next) => {
      theme = next;
      style();
    },
    setOptions: (options) => {
      size = options.textSize ?? size;
      style();
    },
    find: async (query) => {
      const mine = ++search;
      hits = [];
      at = -1;
      view.clearSearch();
      if (!query) return show();
      for await (const result of view.search({ query })) {
        if (mine !== search) return;
        if (result === "done") break;
        const found = result.subitems?.map((item) => item.cfi) ?? (result.cfi ? [result.cfi] : []);
        if (!found.length) continue;
        hits.push(...found);
        if (at < 0) {
          at = 0;
          show();
        } else send({ type: "found", current: at + 1, count: hits.length });
      }
      if (!hits.length) show();
    },
    findStep: (by) => {
      if (!hits.length) return;
      at = (at + by + hits.length) % hits.length;
      show();
    },
  };
};

/** The words of a footnote, so it can be read without leaving the page. Nothing when the link leads to a whole chapter or can't be read. */
async function footnote(view: FoliateView, href: string) {
  try {
    const place = view.resolveNavigation(href);
    const doc = place && (await view.book.sections[place.index]?.createDocument?.());
    let node = doc && place.anchor?.(doc);
    if (!node || !("closest" in node)) return;
    node = node.closest("aside, li, p, dd, div, section") ?? node;
    const text = node.textContent!.replace(/\s+/g, " ").replace(/\s*[↩↑]\ufe0e?\s*$/, "").trim();
    return text.length < 3000 ? text : undefined;
  } catch {
    return;
  }
}

const bookCss = (theme: Theme, size: number) => `
  @namespace epub "http://www.idpf.org/2007/ops";
  html { color-scheme: ${theme.dark ? "dark" : "light"}; color: ${theme.ink}; background: none; font-size: ${Math.round(100 * size * theme.textScale)}%; }
  ${theme.dark ? "body, body * { color: inherit !important; background-color: transparent !important; border-color: currentColor !important; }" : ""}
  a:any-link { color: ${theme.accent}; }
  p, li, blockquote, dd { line-height: 1.5; hanging-punctuation: allow-end last; widows: 2; orphans: 2; }
  pre { white-space: pre-wrap !important; }
  aside[epub|type~="footnote"], aside[epub|type~="endnote"] { display: none; }
`;
