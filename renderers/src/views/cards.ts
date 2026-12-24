// Calendar events and contacts share one simple text format, so they share a reader.
import { linked } from "../lib/links";
import { decodeText } from "../lib/text";
import { OpenError, type Opener, el } from "../view";

type Line = { name: string; params: Record<string, string>; value: string };

function parseLines(text: string): Line[] {
  return text
    .replace(/\r?\n[ \t]/g, "")
    .split(/\r?\n/)
    .flatMap((line) => {
      const match = /^(?:[\w-]+\.)?([\w-]+)((?:;(?:"[^"]*"|[^":])*)*):(.*)$/.exec(line);
      if (!match) return [];
      const params = Object.fromEntries((match[2] ?? "").split(";").filter(Boolean).map((part) => [part.split("=")[0]!.toUpperCase(), (part.split("=")[1] ?? part).replace(/"/g, "")]));
      return [{ name: match[1]!.toUpperCase(), params, value: match[3]! }];
    });
}

/** What it is, what it says, and where a tap on it leads. */
type Fact = [label: string, value: string | undefined, href?: string];

const plain = (value: string) => value.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
const blocks = (lines: Line[], kind: string) => {
  const found: Line[][] = [];
  let open: Line[] | undefined;
  for (const line of lines) {
    if (line.name === "BEGIN" && line.value.toUpperCase() === kind) open = [];
    else if (line.name === "END" && line.value.toUpperCase() === kind && open) {
      found.push(open);
      open = undefined;
    } else open?.push(line);
  }
  return found;
};

export const open: Opener = async ({ bytes, ext }, root) => {
  const lines = parseLines(decodeText(bytes).text);
  const isContact = ext === "vcf" || ext === "vcard";
  const items = isContact ? blocks(lines, "VCARD").map(contact) : blocks(lines, "VEVENT").map(event).sort((a, b) => a.order - b.order);
  if (!items.length) throw new OpenError("empty", isContact ? "There are no contacts in this file." : "There are no events in this file.");
  const prose = el("article", { className: "prose" });
  items.forEach(({ title, facts }, i) => {
    const list = el("dl", { className: "facts" });
    for (const [label, value, href] of facts) if (value) list.append(el("dt", { textContent: label }), el("dd", { style: "white-space:pre-wrap" }, ...(href ? [el("a", { href, textContent: value })] : linked(value))));
    prose.append(el("h2", { textContent: title, id: `item-${i}` }), list);
  });
  root.append(prose);
  return { outline: items.length > 1 ? items.map(({ title }, i) => ({ id: `item-${i}`, title, level: 0 })) : [], can: { textSize: true } };
};

function contact(lines: Line[]) {
  const get = (name: string) => lines.find((line) => line.name === name)?.value;
  const kind = (line: Line) => {
    const type = (line.params.TYPE ?? Object.keys(line.params).join(",")).toLowerCase();
    return type.includes("work") ? "Work" : type.includes("home") ? "Home" : type.includes("cell") ? "Mobile" : undefined;
  };
  const all = (name: string, label: string, scheme?: string) =>
    lines.filter((line) => line.name === name).map((line): Fact => {
      const value = plain(line.value).replace(/^(tel|mailto):/i, "").split(";").filter(Boolean).join(", ");
      return [kind(line) ?? label, value, scheme && `${scheme}:${value.replace(/\s/g, "")}`];
    });
  return {
    title: plain(get("FN") ?? get("N")?.split(";").slice(0, 2).reverse().join(" ") ?? "Unnamed"),
    order: 0,
    facts: [
      ["Company", get("ORG") && plain(get("ORG")!).split(";").filter(Boolean).join(", ")],
      ["Role", get("TITLE") && plain(get("TITLE")!)],
      ...all("TEL", "Phone", "tel"),
      ...all("EMAIL", "Email", "mailto"),
      ...all("ADR", "Address"),
      ...all("URL", "Web"),
      ["Birthday", get("BDAY")],
      ["Note", get("NOTE") && plain(get("NOTE")!)],
    ] as Fact[],
  };
}

function event(lines: Line[]) {
  const line = (name: string) => lines.find((l) => l.name === name);
  const get = (name: string) => line(name) && plain(line(name)!.value);
  const start = date(line("DTSTART"));
  const end = date(line("DTEND"));
  const zone = line("DTSTART")?.params.TZID;
  return {
    title: get("SUMMARY") || "Untitled event",
    order: start?.at.getTime() ?? 0,
    facts: [
      ["Starts", start?.text],
      ["Ends", end?.text],
      ["Time zone", zone],
      ["Repeats", line("RRULE") && repeat(line("RRULE")!.value)],
      ["Where", get("LOCATION")],
      ["Organiser", line("ORGANIZER")?.params.CN ?? get("ORGANIZER")?.replace(/^mailto:/i, "")],
      ["Guests", lines.filter((l) => l.name === "ATTENDEE").map((l) => l.params.CN ?? l.value.replace(/^mailto:/i, "")).join(", ")],
      ["Web", get("URL")],
      ["Notes", get("DESCRIPTION")],
    ] as Fact[],
  };
}

function date(line: Line | undefined) {
  const match = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?/.exec(line?.value ?? "");
  if (!match) return;
  const [, y, m, d, h, min, , utc] = match;
  if (!h) {
    const at = new Date(Number(y), Number(m) - 1, Number(d));
    return { at, text: at.toLocaleDateString(undefined, { dateStyle: "full" }) };
  }
  // Times marked Z are shown in the reader's zone. Others are shown as written, next to their zone.
  const parts = [Number(y), Number(m) - 1, Number(d), Number(h), Number(min)] as const;
  const at = utc ? new Date(Date.UTC(...parts)) : new Date(...parts);
  return { at, text: at.toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" }) };
}

function repeat(rule: string) {
  const parts = Object.fromEntries(rule.split(";").map((part) => part.split("=") as [string, string]));
  const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[parts.FREQ ?? ""];
  if (!unit) return rule;
  const every = Number(parts.INTERVAL ?? 1);
  return `Every ${every > 1 ? `${every} ${unit}s` : unit}${parts.COUNT ? `, ${parts.COUNT} times` : ""}`;
}
