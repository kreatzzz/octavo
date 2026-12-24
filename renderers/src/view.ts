import type { Abilities, Failure, OpenRequest, Options, OutlineItem, Theme } from "./host";

/** One open document. Everything optional falls back to plain page behaviour in main.ts. */
export type View = {
  title?: string;
  outline?: OutlineItem[];
  can?: Abilities;
  /** Plain sentences about what is missing or simplified, shown in the file's details. */
  notes?: string[];
  goTo?(id: string): void;
  goToIndex?(index: number): void;
  /** Goes to a place a link inside the file names. False when there is no such place. */
  jump?(name: string): boolean;
  setOptions?(options: Options): void;
  setTheme?(theme: Theme): void;
  find?(query: string): void;
  findStep?(by: 1 | -1): void;
  setEditing?(on: boolean): void;
  save?(): Promise<Uint8Array>;
  /** A complete version for paper, for views that only draw what is on screen. */
  print?(): HTMLElement;
  /** Restores the reading place when a scroll fraction isn't enough. */
  restore?(fraction: number): void;
  /** True when the view reports its own place instead of the page's scroll position. */
  ownPlace?: boolean;
};

export type Opener = (file: OpenFile, root: HTMLElement) => Promise<View>;

export type OpenFile = { bytes: Uint8Array; name: string; ext: string; request: OpenRequest };

export class OpenError extends Error {
  constructor(
    public reason: Failure,
    detail: string,
    readonly unlock = false,
  ) {
    super(detail);
  }
}

/** The width of a printed page in CSS pixels: A4 or Letter with ordinary margins. */
export const PAGE_WIDTH = 680;

export const px = (value: number) => `${value}px`;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Omit<HTMLElementTagNameMap[K], "style">> & { style?: string } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const { style, ...rest } = props;
  Object.assign(node, rest);
  if (style) node.style.cssText = style;
  node.append(...children);
  return node;
}

/** Lets the reader pinch into fixed-size pages, or keeps the page still for text and grids. */
export function setPinchZoom(on: boolean) {
  document
    .querySelector("meta[name=viewport]")!
    .setAttribute("content", `width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=${on ? 6 : 1}, viewport-fit=cover`);
}
