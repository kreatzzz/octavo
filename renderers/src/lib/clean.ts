import DOMPurify from "dompurify";

/** Strips scripts, forms and anything that would reach outside the app. Images only survive when they are embedded. */
export function clean(html: string): DocumentFragment {
  return DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ["style", "form", "iframe", "object", "embed", "meta", "link", "base"],
    FORBID_ATTR: ["style", "srcset", "autofocus"],
    ADD_ATTR: ["target"],
    // Names from the file get a prefix. Without it, headings called "links" or "images" would lose theirs.
    SANITIZE_NAMED_PROPS: true,
  })!;
}

/** Swaps remote pictures for their description, so there are no broken-image boxes. Returns how many there were. */
export function dropRemoteImages(root: ParentNode, resolve: (src: string) => string | undefined = () => undefined) {
  let count = 0;
  for (const image of root.querySelectorAll("img")) {
    const src = image.getAttribute("src") ?? "";
    if (/^(data|blob):/i.test(src)) continue;
    const local = resolve(src);
    if (local) image.src = local;
    else {
      count++;
      image.replaceWith(image.alt ? `[${image.alt}]` : "");
    }
  }
  return count;
}

/** Gives every heading an id and lists them as the document's contents. */
export function headings(root: ParentNode) {
  return [...root.querySelectorAll<HTMLElement>("h1, h2, h3, h4")]
    .filter((node) => node.textContent?.trim())
    .map((node, i) => {
      node.id ||= `heading-${i}`;
      return { id: node.id, title: node.textContent!.trim(), level: Number(node.tagName[1]) - 1 };
    });
}
