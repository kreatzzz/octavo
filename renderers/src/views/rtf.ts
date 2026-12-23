import { EMFJS, RTFJS, WMFJS } from "rtf.js";
import { fitToWidth } from "../lib/fit";
import { type Opener, el, setPinchZoom } from "../view";

RTFJS.loggingEnabled(false);
WMFJS.loggingEnabled(false);
EMFJS.loggingEnabled(false);

export const open: Opener = async ({ bytes }, root) => {
  const doc = new RTFJS.Document(bytes.slice().buffer, {});
  const parts = await doc.render();
  const sheet = el("section", { className: "paper rtf" }, ...parts);
  sheet.dataset.page = "1";
  for (const link of sheet.querySelectorAll("a")) if (!/^(https?|mailto|tel):/i.test(link.getAttribute("href") ?? "")) link.removeAttribute("href");
  const host = el("div", {}, sheet);
  root.append(host);
  setPinchZoom(true);
  fitToWidth(host);
  // One long sheet has no useful page number.
  delete sheet.dataset.page;
  return { title: (doc.metadata() as { title?: string }).title, notes: ["Shown as one long page. Some layout may differ from Word."] };
};
