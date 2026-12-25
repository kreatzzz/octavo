// The messages between the renderers and the native app around them.

export type OutlineItem = { id: string; title: string; level: number };

export type Theme = {
  dark: boolean;
  canvas: string;
  surface: string;
  ink: string;
  ink2: string;
  accent: string;
  /** Space the floating controls take, in CSS pixels. */
  top: number;
  bottom: number;
  /** The system's text size, 1 is normal. */
  textScale: number;
};

export type Place = { index: number; count: number; label: string; fraction: number };

/** What the open document can do, so the app only shows controls that work. */
export type Abilities = {
  search?: boolean;
  textSize?: boolean;
  reflow?: boolean;
  edit?: boolean;
};

export type Failure = "damaged" | "password" | "unsupported" | "too-big" | "empty";

export type ToHost =
  | { type: "ready" }
  | { type: "opened"; title?: string; outline: OutlineItem[]; can: Abilities; notes: string[] }
  | { type: "failed"; reason: Failure; detail: string; /** The right password would open it. */ unlock?: boolean }
  | ({ type: "place" } & Place)
  | { type: "found"; current: number; count: number }
  | { type: "tap" }
  | { type: "link"; url: string }
  | { type: "dirty"; dirty: boolean }
  /** One part of a saved file. `id` is the one the app gave when it asked. */
  | { type: "saved"; id: number; part: string; last: boolean }
  | { type: "saveFailed"; id: number }
  /** The page is ready for the system's print dialog. */
  | { type: "printable" };

export type OpenRequest = {
  url: string;
  name: string;
  kind: string;
  theme: Theme;
  /** Where the reader stopped last time, as given in an earlier `place`. */
  fraction?: number;
  options?: Options;
  password?: string;
};

export type Options = { reflow?: boolean; textSize?: number };

export type FromHost =
  | ({ type: "open" } & OpenRequest)
  | { type: "unlock"; password: string }
  | { type: "theme"; theme: Theme }
  | { type: "options"; options: Options }
  | { type: "find"; query: string }
  | { type: "findStep"; by: 1 | -1 }
  | { type: "goTo"; id: string }
  | { type: "goToIndex"; index: number }
  | { type: "edit"; on: boolean }
  | { type: "save"; id: number }
  | { type: "print" };

declare global {
  interface Window {
    OctavoHost?: { postMessage(message: string): void };
    webkit?: { messageHandlers?: { octavo?: { postMessage(message: string): void } } };
    octavo: { receive(message: FromHost | string): void };
  }
}

export function send(message: ToHost) {
  const json = JSON.stringify(message);
  if (window.OctavoHost) window.OctavoHost.postMessage(json);
  else if (window.webkit?.messageHandlers?.octavo) window.webkit.messageHandlers.octavo.postMessage(json);
  else window.dispatchEvent(new CustomEvent("octavo", { detail: message }));
}

/** Sends a saved file back in base64 parts, small enough for every web view's message limit. */
export function sendFile(id: number, bytes: Uint8Array) {
  const size = 3 * 256 * 1024;
  for (let at = 0; at === 0 || at < bytes.length; at += size) {
    const chunk = bytes.subarray(at, at + size);
    let binary = "";
    for (let i = 0; i < chunk.length; i += 8192) binary += String.fromCharCode(...chunk.subarray(i, i + 8192));
    send({ type: "saved", id, part: btoa(binary), last: at + size >= bytes.length });
  }
}
