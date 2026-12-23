import { clean, dropRemoteImages, headings } from "../lib/clean";
import { decodeText } from "../lib/text";
import { type Opener, el } from "../view";

export const open: Opener = async ({ bytes }, root) => {
  const { text } = decodeText(bytes);
  const title = new DOMParser().parseFromString(text, "text/html").title;
  const prose = el("article", { className: "prose" });
  prose.append(clean(text));
  dropRemoteImages(prose);
  root.append(prose);
  return {
    title,
    outline: headings(prose),
    can: { textSize: true },
    notes: ["Shown as a clean reading page. Scripts, page styles and anything stored online are left out."],
  };
};
