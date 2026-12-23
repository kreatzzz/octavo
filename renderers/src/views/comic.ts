import { Zip } from "../lib/zip";
import { OpenError, type Opener, el, setPinchZoom } from "../view";

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp" };

export const open: Opener = async ({ bytes }, root) => {
  if (bytes[0] !== 0x50) throw new OpenError("unsupported", "This comic is packed in a format Octavo can't read yet.");
  const zip = new Zip(bytes);
  const pages = [...zip.entries.keys()]
    .filter((name) => TYPES[name.split(".").pop()!.toLowerCase()] && !/(^|\/)(__MACOSX|\.)/.test(name))
    .sort(new Intl.Collator(undefined, { numeric: true }).compare);
  if (!pages.length) throw new OpenError("empty", "There are no pages in this comic.");
  setPinchZoom(true);

  const box = el("div", { className: "comic" });
  // Only pages near the screen are unpacked, and they are let go again once they are far away.
  const watch = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const image = target as HTMLImageElement;
        const name = pages[Number(image.dataset.page) - 1]!;
        if (isIntersecting && !image.src) image.src = URL.createObjectURL(new Blob([zip.read(name)!.slice()], { type: TYPES[name.split(".").pop()!.toLowerCase()] }));
        else if (!isIntersecting && image.src && image.naturalWidth) {
          image.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`;
          URL.revokeObjectURL(image.src);
          image.removeAttribute("src");
        }
      }
    },
    { rootMargin: "200% 0px" },
  );
  pages.forEach((_, i) => {
    const image = el("img", { alt: `Page ${i + 1}` });
    image.dataset.page = String(i + 1);
    box.append(image);
    watch.observe(image);
  });
  root.append(box);
  return { can: { search: false } };
};
