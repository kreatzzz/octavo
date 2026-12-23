declare module "sql.js/dist/sql-wasm-browser.js" {
  export { default } from "sql.js";
}
declare module "foliate-js/view.js";
declare module "utif2" {
  type Page = { width: number; height: number; t256?: number[] };
  const UTIF: { decode(buffer: ArrayBuffer): Page[]; decodeImage(buffer: ArrayBuffer, page: Page): void; toRGBA8(page: Page): Uint8Array };
  export default UTIF;
}
