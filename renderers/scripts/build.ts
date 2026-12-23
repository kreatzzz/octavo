// Bundles the renderers into dist/, which both apps copy in as assets.
import { cp, readdir, rm } from "node:fs/promises";

const out = "dist";
await rm(out, { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: ["src/main.ts"],
  outdir: out,
  target: "browser",
  format: "esm",
  splitting: true,
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  naming: { chunk: "[name]-[hash].js" },
  plugins: [
    {
      name: "leave-out",
      setup(build) {
        // The e-book reader can also open PDFs. Both apps have a better PDF reader of their own.
        build.onLoad({ filter: /foliate-js\/pdf\.js$/ }, () => ({ contents: "export const makePDF = undefined", loader: "js" }));
      },
    },
  ],
});
if (!result.success) {
  console.error(...result.logs);
  process.exit(1);
}

await cp("src/index.html", `${out}/index.html`);
await cp("src/style.css", `${out}/style.css`);
await cp("src/formats.json", `${out}/formats.json`);
await cp("node_modules/jxl-oxide-wasm/jxl_oxide_wasm_bg.wasm", `${out}/jxl_oxide_wasm_bg.wasm`);
await cp("node_modules/sql.js/dist/sql-wasm-browser.wasm", `${out}/sql-wasm.wasm`);

// Free fonts with the same letter widths as the ones Office documents ask for, so lines break in the same places.
const FONTS = {
  carlito: ["Carlito", "Calibri"],
  caladea: ["Caladea", "Cambria"],
  arimo: ["Arimo", "Arial", "Helvetica", "Liberation Sans"],
  tinos: ["Tinos", "Times New Roman", "Times", "Liberation Serif"],
  cousine: ["Cousine", "Courier New", "Courier", "Liberation Mono"],
};
let css = "";
for (const [font, names] of Object.entries(FONTS)) {
  const folder = `node_modules/@fontsource/${font}`;
  for (const file of ["400.css", "400-italic.css", "700.css", "700-italic.css"]) {
    const source = await Bun.file(`${folder}/${file}`).text();
    for (const [face] of source.matchAll(/@font-face\s*{[^}]*}/g)) {
      const woff2 = /files\/([\w-]+\.woff2)/.exec(face)![1]!;
      if (/vietnamese/.test(woff2)) continue;
      const pick = (key: string) => new RegExp(`${key}:\\s*([^;]+);`).exec(face)?.[1];
      for (const name of names) {
        const local = name === names[0] ? "" : `local("${name}"),`;
        css += `@font-face{font-family:"${name}";font-style:${pick("font-style")};font-weight:${pick("font-weight")};font-display:swap;src:${local}url(fonts/${woff2}) format("woff2");unicode-range:${pick("unicode-range") ?? "U+0-10FFFF"}}\n`;
      }
      await cp(`${folder}/files/${woff2}`, `${out}/fonts/${woff2}`);
    }
  }
}
await Bun.write(`${out}/fonts.css`, css);

// The licences of everything inside, shown in both apps' settings.
const seen = new Map<string, string>();
async function collect(name: string, from: string) {
  const nested = `${from}/node_modules/${name}`;
  const folder = (await Bun.file(`${nested}/package.json`).exists()) ? nested : `node_modules/${name}`;
  const about = Bun.file(`${folder}/package.json`);
  // Type packages and optional parts that aren't installed don't end up in the bundle.
  if (seen.has(folder) || name.startsWith("@types/") || !(await about.exists())) return;
  const { version, license, dependencies = {} } = await about.json();
  const file = (await readdir(folder, { withFileTypes: true })).find((f) => f.isFile() && /^(licen[cs]e|copying)/i.test(f.name))?.name;
  seen.set(folder, `${name} ${version}${license ? `, ${typeof license === "string" ? license : license.type}` : ""}\n\n${file ? (await Bun.file(`${folder}/${file}`).text()).trim() : "No licence text comes with this package."}`);
  for (const next of Object.keys(dependencies)) await collect(next, folder);
}
for (const name of Object.keys((await Bun.file("package.json").json()).dependencies)) await collect(name, ".");
const texts = [
  (await Bun.file("../licences/apps.md").text()).trim(),
  ...(await Promise.all(["GoogleSansFlex", "ZIPFoundation", "SWCompression"].map(async (f) => `${f}\n\n${(await Bun.file(`../licences/${f}.txt`).text()).trim()}`))),
  "Used to draw documents in both apps",
  ...seen.values(),
];
await Bun.write(`${out}/licences.txt`, texts.join("\n\n----\n\n"));

const size = async (folder: string) => (await Promise.all((await readdir(folder, { recursive: true })).map((f) => Bun.file(`${folder}/${f}`).size))).reduce((a, b) => a + b, 0);
console.log(`Built dist, ${(await size(out) / 1e6).toFixed(1)} MB`);
