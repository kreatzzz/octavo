import "foliate-js/view.js";
import { type OutlineItem, type Theme, send } from "../host";
import { OpenError, type Opener } from "../view";

type TocItem = { label?: string; href?: string; subitems?: TocItem[] };
type Location = { fraction?: number; tocItem?: { label?: string }; location?: { current: number; total: number } };
type FoliateView = HTMLElement & {
  book: { toc?: TocItem[]; metadata?: { title?: string | Record<string, string> }; sections: unknown[]; dir?: string };
  renderer: HTMLElement & { setStyles?(css: string): void; next(): Promise<void>; prev(): Promise<void> };
  open(file: File): Promise<void>;
  goTo(target: string): Promise<unknown>;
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
    send({ type: "link", url: (event as CustomEvent<{ href_: string }>).detail.href_ });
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

const bookCss = (theme: Theme, size: number) => `
  @namespace epub "http://www.idpf.org/2007/ops";
  html { color-scheme: ${theme.dark ? "dark" : "light"}; color: ${theme.ink}; background: none; font-size: ${Math.round(100 * size * theme.textScale)}%; }
  ${theme.dark ? "body, body * { color: inherit !important; background-color: transparent !important; border-color: currentColor !important; }" : ""}
  a:any-link { color: ${theme.accent}; }
  p, li, blockquote, dd { line-height: 1.5; hanging-punctuation: allow-end last; widows: 2; orphans: 2; }
  pre { white-space: pre-wrap !important; }
  aside[epub|type~="footnote"], aside[epub|type~="endnote"] { display: none; }
`;
