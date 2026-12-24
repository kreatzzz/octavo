import { EMFJS, RTFJS, WMFJS } from "rtf.js";
import { fitToWidth } from "../lib/fit";
import { type Opener, el, setPinchZoom } from "../view";

RTFJS.loggingEnabled(false);
WMFJS.loggingEnabled(false);
EMFJS.loggingEnabled(false);

const PLACE = "place:";
/** The library skips the places that links inside a letter point to. Written as empty links they come through. */
function withPlaces(bytes: Uint8Array) {
  const text = Array.from({ length: Math.ceil(bytes.length / 8192) }, (_, i) => String.fromCharCode(...bytes.subarray(i * 8192, (i + 1) * 8192))).join("");
  if (!/\\l\s+"/.test(text)) return bytes;
  const next = text.replace(/\{\\\*\\bkmkstart ([^{}\\]+)\}/g, (_, name: string) => `{\\field{\\*\\fldinst HYPERLINK "${PLACE}${name.trim()}"}{\\fldrslt \\u8203?}}`);
  return Uint8Array.from(next, (char) => char.charCodeAt(0));
}

export const open: Opener = async ({ bytes }, root) => {
  const doc = new RTFJS.Document(withPlaces(bytes).slice().buffer, {});
  const parts = await doc.render();
  const sheet = el("section", { className: "paper rtf" }, ...parts);
  sheet.dataset.page = "1";
  for (const link of sheet.querySelectorAll("a")) {
    const href = link.getAttribute("href") ?? "";
    const inside = /^\\+l\s+"?([^"]+)"?/.exec(href)?.[1];
    if (inside) link.setAttribute("href", `#${inside}`);
    if (href.startsWith(PLACE)) link.replaceWith(el("span", { id: href.slice(PLACE.length) }));
  }
  const host = el("div", {}, sheet);
  root.append(host);
  setPinchZoom(true);
  fitToWidth(host);
  // One long sheet has no useful page number.
  delete sheet.dataset.page;
  return { title: (doc.metadata() as { title?: string }).title, notes: ["Shown as one long page. Some layout may differ from Word."] };
};
