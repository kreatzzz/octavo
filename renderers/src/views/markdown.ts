import hljs from "highlight.js/lib/common";
import MarkdownIt from "markdown-it";
import { clean, dropRemoteImages, headings } from "../lib/clean";
import { decodeText } from "../lib/text";
import { textEditing } from "../lib/textEdit";
import { type Opener, el } from "../view";

export const open: Opener = async ({ bytes }, root) => {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    highlight: (code, language) => (hljs.getLanguage(language) ? hljs.highlight(code, { language }).value : ""),
  });
  let { text } = decodeText(bytes);
  // Front matter is for site generators, not readers.
  text = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
  const prose = el("article", { className: "prose" });
  prose.append(clean(md.render(text)));
  nameHeadings(prose);
  for (const item of prose.querySelectorAll("li")) {
    const first = item.firstChild instanceof HTMLParagraphElement ? item.firstChild.firstChild : item.firstChild;
    const box = first instanceof Text && /^\[([ xX])\]\s/.exec(first.data);
    if (!box) continue;
    (first as Text).data = (first as Text).data.slice(4);
    first!.before(el("input", { type: "checkbox", checked: box[1] !== " ", disabled: true }), " ");
    item.style.listStyle = "none";
  }
  const missing = dropRemoteImages(prose);
  root.append(prose);
  const outline = headings(prose);
  const editing = textEditing(bytes, root);
  return {
    title: outline[0]?.level === 0 ? outline[0].title : undefined,
    outline,
    can: { textSize: true, edit: editing !== undefined },
    ...editing,
    notes: missing ? ["Pictures stored outside this file are not shown."] : [],
  };
};

/** Headings get the names GitHub gives them, which is what links inside Markdown files point to. */
function nameHeadings(root: ParentNode) {
  const used = new Map<string, number>();
  for (const heading of root.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    const name = heading.textContent!.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replaceAll(" ", "-");
    const times = used.get(name) ?? 0;
    used.set(name, times + 1);
    heading.id ||= `user-content-${name}${times ? `-${times}` : ""}`;
  }
}
