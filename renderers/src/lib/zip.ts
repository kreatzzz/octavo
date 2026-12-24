// A small zip reader that can also replace single entries.
// Everything not replaced keeps its original compressed bytes, so an edit can't disturb the rest of a document.
import { deflateSync, inflateSync } from "fflate";
import { OpenError } from "../view";

const MAX_ENTRY = 400 * 1024 * 1024;
const MAX_TOTAL = 1024 * 1024 * 1024;

type Entry = { name: string; method: number; packed: number; size: number; offset: number; flags: number; header: Uint8Array };

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
export const crc32 = (data: Uint8Array) => {
  let crc = 0xffffffff;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 255]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

export class Zip {
  readonly entries = new Map<string, Entry>();
  private view: DataView;
  private unpacked = 0;

  get whole() {
    return this.bytes;
  }

  constructor(private bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const end = this.findEnd();
    const count = this.view.getUint16(end + 10, true);
    let at = this.view.getUint32(end + 16, true);
    if (at === 0xffffffff) throw new OpenError("too-big", "This file uses a zip format for very large files.");
    const decoder = new TextDecoder();
    for (let i = 0; i < count; i++) {
      if (at + 46 > bytes.length || this.view.getUint32(at, true) !== 0x02014b50) throw new OpenError("damaged", "The file's index is damaged.");
      const nameLength = this.view.getUint16(at + 28, true);
      const length = 46 + nameLength + this.view.getUint16(at + 30, true) + this.view.getUint16(at + 32, true);
      const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)).replaceAll("\\", "/");
      this.entries.set(name, {
        name,
        flags: this.view.getUint16(at + 8, true),
        method: this.view.getUint16(at + 10, true),
        packed: this.view.getUint32(at + 20, true),
        size: this.view.getUint32(at + 24, true),
        offset: this.view.getUint32(at + 42, true),
        header: bytes.subarray(at, at + length),
      });
      at += length;
    }
  }

  private findEnd() {
    for (let at = this.bytes.length - 22; at >= Math.max(0, this.bytes.length - 65557); at--)
      if (this.view.getUint32(at, true) === 0x06054b50) return at;
    throw new OpenError("damaged", "The end of the file is missing. It may not have finished downloading.");
  }

  has(name: string) {
    return this.entries.has(name);
  }

  read(name: string): Uint8Array | undefined {
    const entry = this.entries.get(name);
    if (!entry) return;
    if (entry.flags & 1) throw new OpenError("password", "This file is locked with a password.");
    this.unpacked += entry.size;
    if (entry.size > MAX_ENTRY || this.unpacked > MAX_TOTAL) throw new OpenError("too-big", "This file unpacks to more than Octavo can safely open.");
    const start = this.dataStart(entry);
    const packed = this.bytes.subarray(start, start + entry.packed);
    if (entry.method === 0) return packed;
    if (entry.method !== 8) throw new OpenError("unsupported", "This file is packed in a way Octavo can't read.");
    // A fixed output size also stops an entry that lies about how big it is.
    try {
      return inflateSync(packed, { out: new Uint8Array(entry.size) });
    } catch {
      throw new OpenError("damaged", `Part of the file is damaged (${name}).`);
    }
  }

  text(name: string): string | undefined {
    const bytes = this.read(name);
    // Byte-order marks are kept so an unchanged part can be written back exactly.
    return bytes && new TextDecoder(bytes[0] === 0xff || bytes[0] === 0xfe ? "utf-16" : "utf-8", { ignoreBOM: true }).decode(bytes);
  }

  xml(name: string): Document | undefined {
    const text = this.text(name);
    return text === undefined ? undefined : parseXml(text);
  }

  private dataStart(entry: Entry) {
    if (entry.offset + 30 > this.bytes.length || this.view.getUint32(entry.offset, true) !== 0x04034b50) throw new OpenError("damaged", "Part of the file is missing.");
    return entry.offset + 30 + this.view.getUint16(entry.offset + 26, true) + this.view.getUint16(entry.offset + 28, true);
  }

  /** Returns a new file in which only the given entries differ. An entry given as null is left out. */
  replace(changes: Map<string, Uint8Array | null>): Uint8Array<ArrayBuffer> {
    const parts: Uint8Array[] = [];
    const index: Uint8Array[] = [];
    let at = 0;
    const push = (part: Uint8Array) => {
      parts.push(part);
      at += part.length;
    };
    for (const entry of this.entries.values()) {
      if (changes.get(entry.name) === null) continue;
      const start = this.dataStart(entry);
      const local = this.bytes.slice(entry.offset, start);
      const header = entry.header.slice();
      const localView = new DataView(local.buffer);
      const headerView = new DataView(header.buffer);
      headerView.setUint32(42, at, true);
      const change = changes.get(entry.name);
      let data = this.bytes.subarray(start, start + entry.packed);
      let crc = headerView.getUint32(16, true);
      let size = entry.size;
      if (change) {
        data = deflateSync(change);
        crc = crc32(change);
        size = change.length;
      }
      // Sizes go in the header, so the trailing descriptor some writers add is no longer needed.
      const flags = entry.flags & ~8;
      localView.setUint16(6, flags, true);
      headerView.setUint16(8, flags, true);
      const method = change ? 8 : entry.method;
      localView.setUint16(8, method, true);
      headerView.setUint16(10, method, true);
      for (const [view, base] of [[localView, 14], [headerView, 16]] as const) {
        view.setUint32(base, crc, true);
        view.setUint32(base + 4, data.length, true);
        view.setUint32(base + 8, size, true);
      }
      push(local);
      push(data);
      index.push(header);
    }
    const indexStart = at;
    index.forEach(push);
    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true);
    endView.setUint16(8, index.length, true);
    endView.setUint16(10, index.length, true);
    endView.setUint32(12, at - indexStart, true);
    endView.setUint32(16, indexStart, true);
    push(end);
    const out = new Uint8Array(at);
    let to = 0;
    for (const part of parts) {
      out.set(part, to);
      to += part.length;
    }
    return out;
  }
}

export function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text.replace(/^\uFEFF/, ""), "application/xml");
  if (doc.querySelector("parsererror")) throw new OpenError("damaged", "Part of the document is damaged.");
  return doc;
}

/** Office files locked with a password aren't zips at all, but the older container format. */
export function isLockedOffice(bytes: Uint8Array) {
  if (bytes[0] !== 0xd0 || bytes[1] !== 0xcf) return false;
  const marker = "EncryptedPackage";
  const text = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 1 << 20))) + new TextDecoder("latin1").decode(bytes.subarray(-65536));
  return text.includes([...marker].join("\0"));
}

export const children = (node: Element | Document | null | undefined, name: string) =>
  node ? [...(node instanceof Document ? node.documentElement : node).children].filter((child) => child.localName === name) : [];
export const child = (node: Element | Document | null | undefined, name: string) => children(node, name)[0];
export const descendants = (node: Element | Document | null | undefined, name: string) => (node ? [...node.getElementsByTagNameNS("*", name)] : []);
/** Reads an attribute whatever its namespace prefix. */
export const attr = (node: Element | null | undefined, name: string) =>
  node?.getAttribute(name) ?? [...(node?.attributes ?? [])].find((a) => a.localName === name)?.value;

export function relations(zip: Zip, part: string): Map<string, { target: string; type: string; external: boolean }> {
  const folder = part.slice(0, part.lastIndexOf("/") + 1);
  const file = part.slice(folder.length);
  const map = new Map<string, { target: string; type: string; external: boolean }>();
  for (const node of children(zip.xml(`${folder}_rels/${file}.rels`), "Relationship")) {
    const target = node.getAttribute("Target") ?? "";
    const external = node.getAttribute("TargetMode") === "External";
    map.set(node.getAttribute("Id") ?? "", { target: external ? target : resolve(folder, target), type: node.getAttribute("Type") ?? "", external });
  }
  return map;
}

function resolve(folder: string, target: string) {
  const parts = target.startsWith("/") ? [] : folder.split("/").filter(Boolean);
  for (const piece of target.split("/")) {
    if (piece === "..") parts.pop();
    else if (piece && piece !== ".") parts.push(piece);
  }
  return parts.join("/");
}
