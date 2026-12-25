// Opens one document per page load. The native app loads this page, waits for `ready`, then sends `open`.
import { type FromHost, type OpenRequest, type Theme, send, sendFile } from "./host";
import { Finder } from "./lib/finder";
import { isLockedOffice } from "./lib/zip";
import { OpenError, type Opener, type View, el } from "./view";
import { follow, quiet, say } from "./lib/links";

const openers: Record<string, () => Promise<{ open: Opener }>> = {
  word: () => import("./views/word"),
  sheet: () => import("./views/sheet"),
  slides: () => import("./views/slides"),
  text: () => import("./views/text"),
  markdown: () => import("./views/markdown"),
  html: () => import("./views/html"),
  odt: () => import("./views/odf"),
  odp: () => import("./views/odf"),
  rtf: () => import("./views/rtf"),
  legacy: () => import("./views/legacy"),
  ebook: () => import("./views/ebook"),
  comic: () => import("./views/comic"),
  email: () => import("./views/email"),
  calendar: () => import("./views/cards"),
  contact: () => import("./views/cards"),
  font: () => import("./views/font"),
  database: () => import("./views/database"),
  image: () => import("./views/image"),
  bytes: () => import("./views/bytes"),
};

const root = document.getElementById("root")!;
let view: View = {};
let finder = new Finder(() => [root]);
let request: OpenRequest;

function applyTheme(theme: Theme) {
  const style = document.documentElement.style;
  document.documentElement.classList.toggle("dark", theme.dark);
  style.colorScheme = theme.dark ? "dark" : "light";
  for (const key of ["canvas", "surface", "ink", "ink2", "accent"] as const) style.setProperty(`--${key}`, theme[key]);
  style.setProperty("--top", `${theme.top}px`);
  style.setProperty("--bottom", `${theme.bottom}px`);
  style.setProperty("--text-scale", String(theme.textScale));
  view.setTheme?.(theme);
}

async function open() {
  applyTheme(request.theme);
  document.documentElement.dataset.kind = request.kind;
  document.documentElement.style.setProperty("--text-size", String(request.options?.textSize ?? 1));
  try {
    const response = await fetch(request.url);
    if (!response.ok) throw new OpenError("damaged", "This file couldn't be read.");
    let bytes: Uint8Array = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length) throw new OpenError("empty", "This file is empty.");
    const locked = ["word", "sheet", "slides"].includes(request.kind) && isLockedOffice(bytes);
    if (locked) {
      if (!request.password) throw new OpenError("password", "This file is locked.", true);
      const unlocked = (await import("./lib/locked")).unlock(bytes, request.password);
      if (!unlocked) throw new OpenError("password", "That password didn’t work.", true);
      bytes = unlocked;
    }
    const ext = request.name.split(".").pop()?.toLowerCase() ?? "";
    const load = openers[request.kind] ?? openers.bytes!;
    const { open } = await load();
    view = await open({ bytes, name: request.name, ext, request }, root);
    send({
      type: "opened",
      title: view.title?.trim() || undefined,
      outline: view.outline ?? [],
      // Saving would write the file without its password, so a locked one can't be changed.
      can: { search: true, ...view.can, ...(locked && { edit: false }) },
      notes: [...(view.notes ?? []), ...(locked ? ["This file is locked with a password, so it can be read but not changed."] : [])],
    });
    if (request.fraction) {
      const { fraction } = request;
      if (view.restore) view.restore(fraction);
      else requestAnimationFrame(() => scrollTo(0, fraction * (document.documentElement.scrollHeight - innerHeight)));
    }
    if (!view.ownPlace) {
      reportScroll();
      addEventListener("scroll", reportScroll, { passive: true });
    }
  } catch (error) {
    root.replaceChildren();
    if (error instanceof OpenError) send({ type: "failed", reason: error.reason, detail: error.message, unlock: error.unlock });
    else {
      console.error(error instanceof Error ? error.stack : error);
      send({ type: "failed", reason: "damaged", detail: "This file is damaged and can’t be shown." });
    }
  }
}

let scheduled = false;
function reportScroll() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    const range = document.documentElement.scrollHeight - innerHeight;
    const fraction = range > 8 ? Math.min(1, Math.max(0, scrollY / range)) : 1;
    // Documents made of pages say which one is in view; the rest say how far along you are.
    const pages = root.querySelectorAll<HTMLElement>("[data-page]");
    if (pages.length) {
      let index = 0;
      // Halfway down the screen decides, except at the very end, where the last page wins.
      if (fraction >= 0.999 && range > 8) index = pages.length - 1;
      else if (range > 8)
        for (let low = 0, high = pages.length - 1; low <= high; ) {
          const middle = (low + high) >> 1;
          if (pages[middle]!.getBoundingClientRect().top <= innerHeight / 2) {
            index = middle;
            low = middle + 1;
          } else high = middle - 1;
        }
      send({ type: "place", index, count: pages.length, label: `${index + 1} of ${pages.length}`, fraction });
    } else send({ type: "place", index: 0, count: 0, label: range > 8 ? `${Math.round(fraction * 100)}%` : "", fraction });
  });
}

async function receive(message: FromHost) {
  switch (message.type) {
    case "open":
      request = message;
      return open();
    case "unlock":
      request = { ...request, password: message.password };
      return open();
    case "theme":
      return applyTheme(message.theme);
    case "options":
      if (message.options.textSize) document.documentElement.style.setProperty("--text-size", String(message.options.textSize));
      view.setOptions?.(message.options);
      if (!view.ownPlace) reportScroll();
      return;
    case "find":
      return view.find ? view.find(message.query) : finder.find(message.query);
    case "findStep":
      return view.findStep ? view.findStep(message.by) : finder.step(message.by);
    case "goTo":
      if (view.goTo) return view.goTo(message.id);
      return document.getElementById(message.id)?.scrollIntoView({ block: "start" });
    case "goToIndex":
      if (view.goToIndex) return view.goToIndex(message.index);
      return root.querySelectorAll("[data-page]")[message.index]?.scrollIntoView({ block: "start" });
    case "edit":
      root.toggleAttribute("data-editing", message.on);
      return view.setEditing?.(message.on);
    case "print":
      document.querySelectorAll("#print, #print-page").forEach((old) => old.remove());
      if (view.print) document.body.append(el("div", { id: "print" }, view.print()));
      if (root.querySelector(".paper")) document.body.append(el("style", { id: "print-page", textContent: "@page{margin:0}" }));
      // Charts draw themselves over a moment, so give them one before the system takes its copy.
      return void setTimeout(() => send({ type: "printable" }), document.querySelector("#print canvas, #print svg") ? 1200 : 100);
    case "save":
      // A cell or paragraph still being typed in counts too. Leaving it writes it down.
      (document.activeElement as HTMLElement | null)?.blur();
      try {
        if (!view.save) throw new Error("There is nothing to save.");
        sendFile(message.id, await view.save());
      } catch (error) {
        console.error(error);
        send({ type: "saveFailed", id: message.id });
      }
  }
}

window.octavo = { receive: (message) => void receive(typeof message === "string" ? (JSON.parse(message) as FromHost) : message) };

const go = (href: string) => follow(href, root, view.jump);
// Libraries that open links by themselves come through here too.
window.open = (url) => {
  if (url) go(String(url));
  return null;
};
/** The tap that took a note away. It shouldn't show or hide the controls as well. */
let quieting: Event | undefined;
// Before anyone else hears of the tap, so nothing can leave the page by itself.
addEventListener(
  "click",
  (event) => {
    const target = event.target as Element;
    if (quiet()) quieting = event;
    const link = target.closest?.("a[href], a[*|href]");
    const footnote = target.closest?.<HTMLElement>("[data-note]");
    if (!link && !footnote) return;
    event.preventDefault();
    // While a file is being changed, a tap on a link in it is meant for its words.
    if (root.hasAttribute("data-editing") && !target.closest?.(".cell-bar")) return;
    event.stopPropagation();
    if (footnote) say(footnote.dataset.note!);
    else if (link) go(link.getAttribute("href") ?? link.getAttributeNS("http://www.w3.org/1999/xlink", "href") ?? "");
  },
  true,
);

// A plain tap shows or hides the app's controls.
addEventListener("click", (event) => {
  const target = event.target as Element;
  if (target.closest?.("button, input, textarea, select, summary, label, audio, video, [contenteditable=plaintext-only], [data-no-tap]")) return;
  if (event === quieting || !getSelection()?.isCollapsed) return;
  send({ type: "tap" });
});
// On iPhone the keyboard covers the page instead of making it smaller. Whatever sits at the bottom then has to move up.
const keyboard = () => {
  const { height, scale, offsetTop } = visualViewport!;
  const covered = innerHeight - height - offsetTop;
  document.documentElement.style.setProperty("--keyboard", `${scale < 1.01 && covered > 100 ? covered : 0}px`);
};
visualViewport?.addEventListener("resize", keyboard);
visualViewport?.addEventListener("scroll", keyboard);

addEventListener("submit", (event) => event.preventDefault());

send({ type: "ready" });
