// Pictures the phone can't decode itself: SVG, JPEG XL, Photoshop and TIFF files, and AVIF on older Android.
import { gunzipSync } from "fflate";
import { OpenError, type Opener, el, setPinchZoom } from "../view";

export const open: Opener = async ({ bytes, ext }, root) => {
  const image = await decode(bytes, ext);
  image.classList.add("picture");
  root.append(image);
  setPinchZoom(true);
  return { can: { search: false }, notes: ext === "psd" || ext === "psb" ? ["Shown as the finished picture, without its layers."] : [] };
};

async function decode(bytes: Uint8Array, ext: string): Promise<HTMLElement> {
  if (ext === "jxl") {
    const { default: init, JxlImage } = await import("jxl-oxide-wasm");
    await init({ module_or_path: "jxl_oxide_wasm_bg.wasm" });
    const jxl = new JxlImage();
    jxl.feedBytes(bytes);
    if (!jxl.tryInit()) throw new OpenError("damaged", "This picture is incomplete.");
    const png = jxl.render().encodeToPng();
    return picture(png, "image/png");
  }
  if (ext === "psd" || ext === "psb") {
    const { readPsd } = await import("ag-psd");
    const psd = readPsd(bytes, { skipLayerImageData: true, skipThumbnail: true, useImageData: true });
    if (!psd.imageData) throw new OpenError("unsupported", "This Photoshop file was saved without a finished picture.");
    return canvas(psd.width, psd.height, psd.imageData.data);
  }
  if (ext === "tif" || ext === "tiff") {
    const { default: UTIF } = await import("utif2");
    const buffer = bytes.slice().buffer;
    const pages = UTIF.decode(buffer).filter((page) => page.t256);
    if (!pages.length) throw new OpenError("damaged", "This picture could not be read.");
    const box = el("div");
    for (const page of pages.slice(0, 50)) {
      UTIF.decodeImage(buffer, page);
      const node = canvas(page.width, page.height, UTIF.toRGBA8(page));
      node.className = "picture";
      if (pages.length > 1) node.dataset.page = String(box.childElementCount + 1);
      box.append(node);
    }
    return box;
  }
  // An SVG inside an <img> can't run scripts or load anything else.
  if (ext === "svg" || ext === "svgz") return shown(picture(bytes[0] === 0x1f ? gunzipSync(bytes) : bytes, "image/svg+xml"));
  return shown(picture(bytes, `image/${ext}`));
}

const picture = (data: Uint8Array, type: string) => el("img", { alt: "", src: URL.createObjectURL(new Blob([data.slice()], { type })) });

async function shown(image: HTMLImageElement) {
  await image.decode().catch(() => {
    throw new OpenError("damaged", "This picture is damaged, or of a kind that can't be shown here.");
  });
  // A drawing without a size of its own fills the width.
  if (!image.naturalWidth || image.naturalWidth < 600) image.style.width = "100%";
  return image;
}

function canvas(width: number, height: number, rgba: ArrayLike<number>) {
  const node = el("canvas", { width, height });
  node.getContext("2d")!.putImageData(new ImageData(Uint8ClampedArray.from(rgba), width, height), 0, 0);
  return node;
}
