// Every tapped link ends up here, whatever kind of file it is in.
import { send } from "../host";
import { el } from "../view";

let note: HTMLElement | undefined;

/** Puts a sentence or a footnote at the bottom of the screen. The next tap takes it away. */
export function say(text: string) {
  quiet();
  note = el("div", { className: "cell-bar note" }, el("div", { className: "value", textContent: text }));
  note.setAttribute("role", "status");
  document.body.append(note);
}
/** True when there was something to take away. */
export function quiet() {
  const shown = note !== undefined;
  note?.remove();
  note = undefined;
  return shown;
}

/** Web, mail and phone links go to the app, which asks before leaving. Links inside the file jump. The rest say why they don't work. */
export function follow(target: string, root: ParentNode, jump?: (name: string) => boolean) {
  const href = /^www\./i.test(target.trim()) ? `https://${target.trim()}` : target.trim();
  if (/^(https?|mailto|tel|sms):/i.test(href)) return send({ type: "link", url: href });
  if (!href.startsWith("#")) return say("This link leads to another file or app, so Octavo can’t follow it.");
  let name = href.slice(1);
  try {
    name = decodeURIComponent(name);
  } catch {
    // Some names have a % of their own.
  }
  if (jump?.(name)) return;
  const place = name === "" || name.toLowerCase() === "top" ? root.querySelector("*") : placeCalled(name, root);
  if (place) place.scrollIntoView({ block: "start" });
  else say("This link leads to a place that isn’t in this file.");
}

const placeCalled = (name: string, root: ParentNode) => {
  const quoted = CSS.escape(name);
  // The cleaner puts its own words before names that come from the file, so they can't pose as something else.
  return root.querySelector(`#${quoted}, #${CSS.escape(`user-content-${name}`)}, [name="${quoted}"], [name="user-content-${quoted}"]`);
};

const ADDRESS = /\b(?:https?:\/\/|www\.)[^\s<>"“”]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi;

/** Plain text with the web and mail addresses in it made into links. */
export function linked(text: string): (string | HTMLAnchorElement)[] {
  const parts: (string | HTMLAnchorElement)[] = [];
  let from = 0;
  for (const match of text.matchAll(ADDRESS)) {
    // The full stop after an address belongs to the sentence, and so does a bracket that was opened before it.
    let address = match[0].replace(/[.,;:!?'’*_]+$/, "");
    if (address.endsWith(")") && !address.includes("(")) address = address.replace(/\)[.,;:!?)]*$/, "");
    if (from < match.index) parts.push(text.slice(from, match.index));
    parts.push(el("a", { href: /^https?:/i.test(address) ? address : /^www\./i.test(address) ? `https://${address}` : `mailto:${address}`, textContent: address }));
    from = match.index + address.length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}
