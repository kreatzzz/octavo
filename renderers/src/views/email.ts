import PostalMime from "postal-mime";
import { clean, dropRemoteImages } from "../lib/clean";
import { linked } from "../lib/links";
import { type Opener, el } from "../view";

type Person = { name?: string; address?: string };

export const open: Opener = async ({ bytes }, root) => {
  const mail = await PostalMime.parse(bytes.slice().buffer);
  const people = (list: Person[] | undefined) => list?.map(({ name, address }) => (name && address ? `${name} <${address}>` : name || address || "")).join(", ");
  const facts = el("dl", { className: "facts" });
  const add = (label: string, value: string | undefined) => value && facts.append(el("dt", { textContent: label }), el("dd", {}, ...linked(value)));
  add("From", people(mail.from ? [mail.from as Person] : undefined));
  add("To", people(mail.to as Person[] | undefined));
  add("Copy", people(mail.cc as Person[] | undefined));
  add("Date", mail.date && !Number.isNaN(Date.parse(mail.date)) ? new Date(mail.date).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" }) : mail.date);
  const files = mail.attachments.filter((file) => file.disposition !== "inline" || !file.contentId);
  add("Files", files.map((file) => file.filename ?? "Unnamed").join(", "));

  const body = el("div", { className: "mail" });
  const notes: string[] = [];
  if (mail.html) {
    body.append(clean(mail.html));
    // Pictures stored in the message are shown. Remote ones tell the sender you opened it, so they never load.
    const inline = new Map(mail.attachments.filter((file) => file.contentId).map((file) => [file.contentId!.replace(/[<>]/g, ""), file]));
    const missing = dropRemoteImages(body, (src) => {
      const file = src.startsWith("cid:") ? inline.get(decodeURIComponent(src.slice(4))) : undefined;
      return file && URL.createObjectURL(new Blob([file.content as ArrayBuffer], { type: file.mimeType }));
    });
    if (missing) notes.push("Pictures stored online are left out, so the sender can't tell you opened this.");
  } else body.append(el("div", { style: "white-space:pre-wrap" }, ...linked(mail.text ?? "")));
  root.append(el("article", { className: "prose" }, el("h1", { textContent: mail.subject || "No subject" }), facts, body));
  return { title: mail.subject, can: { textSize: true }, notes };
};
