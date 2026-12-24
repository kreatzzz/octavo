// Old Office files hold pictures in Windows' own drawing formats, which no browser knows. They are redrawn as SVG when needed.

type Holder = HTMLImageElement | SVGImageElement;

/** Watches for pictures that fail to load, and redraws the ones that can be. The others leave no broken mark behind. */
export function mendPictures(root: HTMLElement) {
  root.addEventListener("error", (event) => mend(event.target), true);
}

/** The same for pictures that may have failed before they were on the page. */
export const mendAll = (root: HTMLElement) => Promise.all([...root.querySelectorAll<Holder>("img, image")].map((image) => (image instanceof HTMLImageElement && image.complete && image.naturalWidth ? undefined : mend(image))));

async function mend(image: EventTarget | null) {
  if (!(image instanceof HTMLImageElement || image instanceof SVGImageElement) || image.dataset.mended) return;
  image.dataset.mended = "yes";
  const address = image instanceof HTMLImageElement ? image.src : image.href.baseVal;
  if (!/^(blob|data):/.test(address)) return;
  const bytes = new Uint8Array(await (await fetch(address)).arrayBuffer());
  try {
    const drawn = await redraw(bytes);
    if (image instanceof HTMLImageElement) image.src = drawn;
    else image.setAttribute("href", drawn);
  } catch {
    // Not a drawing. Either the browser is still busy with a good picture, or it is one nobody can show.
    if (image instanceof HTMLImageElement) await image.decode().catch(() => (image.style.visibility = "hidden"));
  }
}

async function redraw(bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.length < 44) throw new Error("not a metafile");
  const view = new DataView(bytes.buffer);
  const { EMFJS, WMFJS } = await import("rtf.js");
  WMFJS.loggingEnabled(false);
  EMFJS.loggingEnabled(false);
  let drawing: SVGElement;
  if (view.getUint32(0, true) === 1 && view.getUint32(40, true) === 0x464d4520) {
    // The frame is in hundredths of a millimetre.
    const [left, top, right, bottom] = [24, 28, 32, 36].map((at) => view.getInt32(at, true)) as [number, number, number, number];
    const [width, height] = [right - left, bottom - top];
    drawing = new EMFJS.Renderer(bytes.buffer).render({ width: `${width / 26.46}`, height: `${height / 26.46}`, wExt: width, hExt: height, xExt: width, yExt: height, mapMode: 8 }) as unknown as SVGElement;
  } else if (view.getUint32(0, true) === 0x9ac6cdd7) {
    const [left, top, right, bottom, inch] = [6, 8, 10, 12, 14].map((at) => view.getInt16(at, true)) as [number, number, number, number, number];
    const size = (length: number) => (Math.abs(length) / (inch || 1440)) * 96;
    const [width, height] = [size(right - left), size(bottom - top)];
    drawing = new WMFJS.Renderer(bytes.buffer).render({ width: `${width}`, height: `${height}`, xExt: Math.round(width * 26.46), yExt: Math.round(height * 26.46), mapMode: 8 }) as unknown as SVGElement;
  } else throw new Error("not a metafile");
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(drawing))}`;
}
