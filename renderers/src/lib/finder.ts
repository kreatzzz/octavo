// Finds text across the page and marks it with the CSS highlight API, so the document's own markup is never touched.
import { send } from "../host";

export class Finder {
  private ranges: Range[] = [];
  private current = -1;

  constructor(private root: () => (Node | null)[]) {}

  find(query: string) {
    this.clear();
    const needle = query.toLocaleLowerCase();
    if (needle) for (const root of this.root()) if (root) this.search(root, needle);
    this.current = this.ranges.length ? this.nearest() : -1;
    this.show();
  }

  step(by: 1 | -1) {
    if (!this.ranges.length) return;
    this.current = (this.current + by + this.ranges.length) % this.ranges.length;
    this.show();
  }

  private clear() {
    this.ranges = [];
    this.current = -1;
  }

  private search(root: Node, needle: string) {
    // Text is joined per block, so a match can run across bold or linked words but not across paragraphs.
    let nodes: { node: Text; start: number }[] = [];
    let text = "";
    let block: Element | null = null;
    const flush = () => {
      const hay = text.toLocaleLowerCase();
      // Lowercasing changes the length of a few characters. Skip those rather than mark the wrong place.
      if (hay.length === text.length)
        for (let at = hay.indexOf(needle); at >= 0 && this.ranges.length < 5000; at = hay.indexOf(needle, at + needle.length)) {
          const range = new Range();
          const place = (offset: number) => nodes.findLast((n) => n.start <= offset)!;
          const from = place(at);
          const to = place(at + needle.length - 1);
          range.setStart(from.node, at - from.start);
          range.setEnd(to.node, at + needle.length - to.start);
          this.ranges.push(range);
        }
      nodes = [];
      text = "";
    };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, (node) =>
      node.parentElement?.closest("style, script, title, [data-no-find]") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    );
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const owner = node.parentElement?.closest("p, li, td, th, h1, h2, h3, h4, h5, h6, pre, div, section, dd, dt, text") ?? null;
      if (owner !== block) flush();
      block = owner;
      nodes.push({ node, start: text.length });
      text += node.data;
    }
    flush();
  }

  /** The first match at or below the top of the screen. */
  private nearest() {
    const at = this.ranges.findIndex((range) => range.getBoundingClientRect().bottom > 0);
    return Math.max(at, 0);
  }

  private show() {
    send({ type: "found", current: this.current + 1, count: this.ranges.length });
    const range = this.ranges[this.current];
    if (typeof Highlight !== "undefined") {
      CSS.highlights.set("found", new Highlight(...this.ranges));
      if (range) CSS.highlights.set("found-now", new Highlight(range));
      else CSS.highlights.delete("found-now");
    } else if (range) {
      const selection = getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    if (!range) return;
    // Far-off blocks may be skipped by the browser until they are near, so bring the element in first.
    const owner = range.startContainer.parentElement;
    owner?.scrollIntoView({ block: "center", inline: "nearest" });
    const box = range.getBoundingClientRect();
    if (box.height && (box.top < 80 || box.bottom > innerHeight - 160)) scrollBy(0, box.top - innerHeight / 3);
  }
}
