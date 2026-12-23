import { analyse } from "chardet";

/** Decodes a text file of unknown encoding. UTF-8 first, then marks and patterns, then a statistical guess. */
export function decodeText(bytes: Uint8Array): { text: string; encoding: string } {
  const decode = (encoding: string) => ({ text: new TextDecoder(encoding).decode(bytes), encoding });
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return decode("utf-16le");
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return decode("utf-16be");
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    // Not UTF-8.
  }
  const sample = bytes.subarray(0, 65536);
  const zeros = [0, 0];
  sample.forEach((byte, i) => byte === 0 && zeros[i % 2]!++);
  if (zeros[1]! > sample.length / 5) return decode("utf-16le");
  if (zeros[0]! > sample.length / 5) return decode("utf-16be");
  for (const guess of analyse(sample)) {
    try {
      return decode(guess.name);
    } catch {
      // The browser doesn't know this one. Try the next guess.
    }
  }
  return decode("windows-1252");
}

export function looksBinary(bytes: Uint8Array) {
  const sample = bytes.subarray(0, 4096);
  if ((sample[0] === 0xff && sample[1] === 0xfe) || (sample[0] === 0xfe && sample[1] === 0xff)) return false;
  let odd = 0;
  for (const byte of sample) if (byte < 9 || (byte > 13 && byte < 32 && byte !== 27)) odd++;
  return odd > sample.length / 10;
}
