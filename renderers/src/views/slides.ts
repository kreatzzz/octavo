import { PptxViewer, RECOMMENDED_ZIP_LIMITS } from "@aiden0z/pptx-renderer";
import { send } from "../host";
import { Zip, attr, children, descendants, relations } from "../lib/zip";
import { say } from "../lib/links";
import { mendPictures } from "../lib/metafile";
import { SlideWords } from "../lib/slideWords";
import { OpenError, type Opener, PAGE_WIDTH, el, setPinchZoom } from "../view";

export const open: Opener = async ({ bytes }, root) => {
  const zip = new Zip(bytes);
  if (!zip.has("ppt/presentation.xml")) throw new OpenError("damaged", "This isn't a PowerPoint file, although its name says so.");
  const notes: string[] = [];
  if (zip.has("ppt/vbaProject.bin")) notes.push("This presentation contains macros. Octavo never runs them.");
  if ([...zip.entries.keys()].some((name) => /^ppt\/media\/.*\.(emf|wmf)$/i.test(name))) notes.push("Pictures in Windows’ older drawing formats may be missing.");
  const titles = slideTitles(zip);
  if (titles.some((slide) => slide.animated)) notes.push("Animations aren't played. Slides show how they end.");

  const box = el("div");
  root.append(el("div", { className: "slides" }, box));
  setPinchZoom(true);
  mendPictures(box);
  const slides = slideParts(zip);
  /** The slides whose words were changed. */
  const changed = new Map<string, string>();
  const written = () => zip.replace(new Map([...changed].map(([part, xml]) => [part, new TextEncoder().encode(xml)])));
  const show = (file: Zip) => PptxViewer.open(withPictures(file).slice().buffer, box, {
    zipLimits: RECOMMENDED_ZIP_LIMITS,
    externalMedia: "block",
    fitMode: "contain",
    pdfjs: false,
    lazySlides: true,
    lazyMedia: true,
    listOptions: { windowed: true, initialSlides: 3, batchSize: 3 },
  });
  let viewer = await show(zip);
  if (!viewer.slideCount) throw new OpenError("empty", "This presentation has no slides.");

  const place = () => {
    const index = Math.max(0, viewer.currentSlideIndex);
    const count = viewer.slideCount;
    const range = document.documentElement.scrollHeight - innerHeight;
    send({ type: "place", index, count, label: `${index + 1} of ${count}`, fraction: range > 0 ? scrollY / range : 0 });
  };
  viewer.on("slidechange", place);
  const redraw = async () => {
    const at = scrollY;
    // Keeps the page as long as it was, so it doesn't jump while the slides are drawn again.
    box.style.minHeight = `${box.offsetHeight}px`;
    viewer.destroy();
    viewer = await show(new Zip(written()));
    viewer.on("slidechange", place);
    scrollTo(0, at);
    await viewer.goToSlide(Math.max(0, viewer.currentSlideIndex), { block: "nearest" });
    scrollTo(0, at);
    box.style.minHeight = "";
  };
  const words = new SlideWords(root, (index, xml) => {
    changed.set(slides[index]!, xml);
    void redraw();
  });
  let editing = false;
  box.addEventListener(
    "click",
    (tap) => {
      if (!editing) return;
      tap.stopPropagation();
      const index = Number((tap.target as Element).closest<HTMLElement>("[data-slide-index]")?.dataset.slideIndex ?? -1);
      const part = slides[index];
      if (part) words.open(index, changed.get(part) ?? zip.text(part)!, (tap.target as Element).textContent ?? "");
    },
    true,
  );
  addEventListener("scrollend", place);
  place();

  let results: ReturnType<typeof viewer.searchText> = [];
  let current = -1;
  const showHit = async () => {
    send({ type: "found", current: current + 1, count: results.length });
    viewer.clearSearchHighlights();
    const result = results[current];
    if (result) await viewer.highlightSearchResult(result, { borderColor: "#ff9f0a", backgroundColor: "rgb(255 159 10 / 0.2)", borderWidth: 2, borderRadius: 4, boxShadow: "none" });
  };

  return {
    title: titles[0]?.title,
    outline: titles.map((slide, i) => ({ id: String(i), title: slide.title || `Slide ${i + 1}`, level: 0 })),
    notes,
    ownPlace: true,
    can: { edit: !zip.has("_xmlsignatures/origin.sigs") },
    setEditing: (on) => {
      editing = on;
      if (on) say("Tap a slide to change its words.");
      else words.close();
    },
    save: async () => {
      words.close();
      return changed.size ? written() : bytes;
    },
    print: () => {
      const pages = el("div");
      for (let i = 0; i < viewer.slideCount; i++) {
        const scale = PAGE_WIDTH / viewer.slideWidth;
        const page = el("div", { className: "print-slide", style: `width:${PAGE_WIDTH}px;height:${viewer.slideHeight * scale}px` });
        pages.append(page);
        viewer.renderSlideToContainer(i, page, scale);
      }
      return pages;
    },
    goTo: (id) => void viewer.goToSlide(Number(id), { block: "start" }).then(place),
    goToIndex: (index) => void viewer.goToSlide(index, { block: "start" }).then(place),
    find: (query) => {
      results = query ? viewer.searchText(query) : [];
      current = results.length ? 0 : -1;
      void showHit();
    },
    findStep: (by) => {
      if (!results.length) return;
      current = (current + by + results.length) % results.length;
      void showHit();
    },
  };
};

/** Embedded files are drawn by the picture that stands for them, which PowerPoint keeps in the older of two forms. */
function withPictures(zip: Zip) {
  const changes = new Map<string, Uint8Array>();
  for (const name of zip.entries.keys()) {
    if (!/^ppt\/slides\/[^/]+\.xml$/.test(name)) continue;
    const xml = zip.text(name)!;
    const next = xml.replace(/<mc:AlternateContent\b[^>]*>\s*<mc:Choice\b[^>]*Requires="v"[^>]*>[\s\S]*?<\/mc:Choice>\s*<mc:Fallback\b[^>]*>([\s\S]*?)<\/mc:Fallback>\s*<\/mc:AlternateContent>/g, "$1");
    if (next !== xml) changes.set(name, new TextEncoder().encode(next));
  }
  return changes.size ? zip.replace(changes) : zip.whole;
}

/** The slides in the order they are shown. */
function slideParts(zip: Zip) {
  const rels = relations(zip, "ppt/presentation.xml");
  return children(descendants(zip.xml("ppt/presentation.xml"), "sldIdLst")[0], "sldId").map((node) => rels.get(node.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? "")?.target ?? "");
}

function slideTitles(zip: Zip) {
  return slideParts(zip).map((target) => {
    const xml = zip.xml(target);
    const shape = descendants(xml, "sp").find((sp) => ["title", "ctrTitle"].includes(attr(descendants(sp, "ph")[0], "type") ?? ""));
    const title = descendants(shape, "p").map((p) => descendants(p, "t").map((t) => t.textContent).join("")).join(" ").trim();
    return { title, animated: descendants(xml, "timing").length > 0 };
  });
}
