// The words of one slide as a list of fields. Slides place text too freely to type into them directly.
import { send } from "../host";
import { el } from "../view";
import { replaceParagraphText, scanParagraphs } from "./wordEdit";

export class SlideWords {
  private panel = el("form", { className: "slide-words" });
  private index = -1;
  private before = "";
  private xml = "";

  constructor(
    private root: HTMLElement,
    private changed: (index: number, xml: string) => void,
  ) {
    this.panel.dataset.noTap = "";
    this.panel.addEventListener("submit", () => this.close());
  }

  /** `near` is what was tapped, so the cursor can start there. */
  open(index: number, xml: string, near: string) {
    this.close();
    this.index = index;
    this.before = this.xml = xml;
    // Some drawings are stored in two versions. Changing one of them would leave them saying different things.
    const twice = [...xml.matchAll(/<mc:AlternateContent\b[\s\S]*?<\/mc:AlternateContent>/g)].map((match) => [match.index, match.index + match[0].length] as const);
    const fields = scanParagraphs(xml, "a").flatMap((paragraph, at) => {
      if (!paragraph.text.trim() || twice.some(([from, to]) => paragraph.start >= from && paragraph.start < to)) return [];
      const field = el("textarea", { value: paragraph.text, rows: 1, disabled: !paragraph.editable, title: paragraph.editable ? "" : "This line has a break or a number that fills itself in" });
      field.setAttribute("aria-label", paragraph.text);
      const grow = () => {
        field.style.height = "0";
        field.style.height = `${field.scrollHeight}px`;
      };
      field.addEventListener("input", () => {
        // One field is one line of the slide.
        if (field.value.includes("\n")) field.value = field.value.replace(/\s*\n\s*/g, " ");
        grow();
        this.xml = replaceParagraphText(this.xml, at, field.value, "a");
        send({ type: "dirty", dirty: true });
      });
      field.addEventListener("keydown", (key) => {
        if (key.key !== "Enter" || key.isComposing) return;
        key.preventDefault();
        const rest = fields.slice(fields.findIndex((other) => other.field === field) + 1);
        (rest.find((next) => !next.field.disabled)?.field ?? field).focus();
      });
      return [{ field, grow, text: paragraph.text }];
    });
    const done = el("button", { type: "submit", textContent: "Done" });
    this.panel.replaceChildren(el("header", {}, el("span", { textContent: fields.length ? `Slide ${index + 1}` : `Slide ${index + 1} has no words` }), done), ...fields.map(({ field }) => field));
    this.root.append(this.panel);
    for (const { grow } of fields) grow();
    const tapped = near.trim() && fields.find(({ text, field }) => !field.disabled && (text.includes(near.trim()) || near.trim() === text.trim()));
    if (tapped) tapped.field.focus();
  }

  /** Hands over what was changed. */
  close() {
    if (!this.panel.isConnected) return;
    this.panel.remove();
    if (this.xml !== this.before) this.changed(this.index, this.xml);
  }
}
