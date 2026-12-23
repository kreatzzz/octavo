// Opens Word, Excel and PowerPoint files that need a password, as described in Microsoft's [MS-OFFCRYPTO]:
// "agile" encryption from Office 2010 on, and "standard" encryption from Office 2007.
import { cbc, ecb } from "@noble/ciphers/aes.js";
import { sha1 } from "@noble/hashes/legacy.js";
import { sha256, sha384, sha512 } from "@noble/hashes/sha2.js";
import { CFB } from "xlsx";
import { OpenError } from "../view";
import { readContainer } from "./legacy";
import { attr, descendants, parseXml } from "./zip";

type Hash = (data: Uint8Array) => Uint8Array;
const hashes: Record<string, Hash> = { SHA1: sha1, SHA256: sha256, SHA384: sha384, SHA512: sha512 };

/** The unlocked file, or undefined when the password is wrong. */
export function unlock(bytes: Uint8Array, password: string): Uint8Array | undefined {
  const container = readContainer(bytes);
  const part = (name: string) => {
    const content = CFB.find(container, name)?.content;
    if (!content) throw new OpenError("damaged", "Part of the document is missing.");
    return Uint8Array.from(content as ArrayLike<number>);
  };
  const info = part("EncryptionInfo");
  const locked = part("EncryptedPackage");
  const version = new DataView(info.buffer).getUint32(0, true);
  if (version === 0x00040004) return agile(info, locked, password);
  if (version >>> 16 === 2 && (version & 0xffff) >= 2 && (version & 0xffff) <= 4) return standard(info, locked, password);
  throw new OpenError("unsupported", "This document is locked in a way Octavo doesn't know.");
}

function agile(info: Uint8Array, locked: Uint8Array, password: string) {
  const xml = parseXml(new TextDecoder().decode(info.subarray(8)));
  const data = descendants(xml, "keyData")[0];
  const key = descendants(xml, "encryptedKey")[0];
  if (!data || !key) throw new OpenError("unsupported", "This document is locked with a certificate, not a password.");
  const number = (node: Element, name: string) => Number(attr(node, name));
  const binary = (node: Element, name: string) => Uint8Array.from(atob(attr(node, name) ?? ""), (c) => c.charCodeAt(0));
  const hashOf = (node: Element) => {
    const hash = hashes[(attr(node, "hashAlgorithm") ?? "").replace("-", "")];
    if (!hash || attr(node, "cipherAlgorithm") !== "AES" || attr(node, "cipherChaining") !== "ChainingModeCBC") throw new OpenError("unsupported", "This document is locked in a way Octavo doesn't know.");
    return hash;
  };

  const hash = hashOf(key);
  const salt = binary(key, "saltValue");
  const spun = spin(hash, salt, password, number(key, "spinCount"));
  const decrypt = (name: string, purpose: number[]) => {
    const made = fit(hash(join(spun, Uint8Array.from(purpose))), number(key, "keyBits") / 8);
    return cbc(made, fit(salt, number(key, "blockSize")), { disablePadding: true }).decrypt(binary(key, name));
  };
  const check = hash(decrypt("encryptedVerifierHashInput", [0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79]));
  if (!startsWith(decrypt("encryptedVerifierHashValue", [0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e]), check)) return undefined;
  const secret = decrypt("encryptedKeyValue", [0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6]).subarray(0, number(key, "keyBits") / 8);

  // The file itself is locked in pieces of 4096 bytes, each with its own starting value.
  const dataHash = hashOf(data);
  const dataSalt = binary(data, "saltValue");
  const block = number(data, "blockSize");
  const out = new Uint8Array(locked.length - 8);
  for (let at = 8, piece = 0; at + block <= locked.length; at += 4096, piece++) {
    const chunk = locked.subarray(at, at + 4096);
    const whole = chunk.subarray(0, chunk.length - (chunk.length % block));
    out.set(cbc(secret, fit(dataHash(join(dataSalt, little(piece))), block), { disablePadding: true }).decrypt(whole), at - 8);
  }
  return out.subarray(0, sizeOf(locked));
}

function standard(info: Uint8Array, locked: Uint8Array, password: string) {
  const view = new DataView(info.buffer);
  const header = 12;
  const algorithm = view.getUint32(header + 8, true);
  const keyBytes = view.getUint32(header + 16, true) / 8;
  if (![0x660e, 0x660f, 0x6610].includes(algorithm)) throw new OpenError("unsupported", "This document is locked in a way Octavo doesn't know.");
  const verifier = header + view.getUint32(8, true);
  const salt = info.subarray(verifier + 4, verifier + 20);
  const last = sha1(join(spin(sha1, salt, password, 50000), little(0)));
  const half = (fill: number) => sha1(Uint8Array.from({ length: 64 }, (_, i) => fill ^ (last[i] ?? 0)));
  const cipher = ecb(join(half(0x36), half(0x5c)).slice(0, keyBytes), { disablePadding: true });
  const check = sha1(cipher.decrypt(info.slice(verifier + 20, verifier + 36)));
  if (!startsWith(cipher.decrypt(info.slice(verifier + 40, verifier + 72)), check)) return undefined;
  const whole = locked.length - 8 - ((locked.length - 8) % 16);
  return cipher.decrypt(locked.slice(8, 8 + whole)).subarray(0, sizeOf(locked));
}

/** Office hashes a password tens of thousands of times over, so guessing is slow. */
function spin(hash: Hash, salt: Uint8Array, password: string, count: number) {
  // A made-up file could ask for hours of work. Office never asks for more than this.
  if (!(count >= 0 && count <= 10_000_000)) throw new OpenError("damaged", "The document is damaged.");
  let now = hash(join(salt, utf16(password)));
  const next = new Uint8Array(4 + now.length);
  const counter = new DataView(next.buffer);
  for (let i = 0; i < count; i++) {
    counter.setUint32(0, i, true);
    next.set(now, 4);
    now = hash(next);
  }
  return now;
}

const sizeOf = (locked: Uint8Array) => Number(new DataView(locked.buffer).getBigUint64(0, true));
const utf16 = (text: string) => new Uint8Array(Uint16Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)).buffer);
const little = (value: number) => new Uint8Array(new Uint32Array([value]).buffer);
const join = (a: Uint8Array, b: Uint8Array) => {
  const both = new Uint8Array(a.length + b.length);
  both.set(a);
  both.set(b, a.length);
  return both;
};
/** Cut to length, or filled up the way the format asks for. */
const fit = (bytes: Uint8Array, length: number) => (bytes.length >= length ? bytes.slice(0, length) : join(bytes, new Uint8Array(length - bytes.length).fill(0x36)));
const startsWith = (bytes: Uint8Array, start: Uint8Array) => start.every((byte, i) => bytes[i] === byte);
