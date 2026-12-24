// Opens every file in a folder of real documents and notes which fail, throw or are slow. The files stay out of the repo.
//   bun run build && bun scripts/sweep.ts FOLDER OUT [name filter]
import { chromium } from "playwright";
import type { FromHost, ToHost } from "../src/host";
import formats from "../src/formats.json";

const [folder, out, filter] = process.argv.slice(2);
if (!folder || !out) throw new Error("usage: sweep.ts FOLDER OUT [filter]");
const dist = `${import.meta.dir}/../dist`;
const types: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css", wasm: "application/wasm", woff2: "font/woff2" };
const kinds = new Map(Object.entries(formats).flatMap(([kind, row]) => row.ext.map((ext) => [ext, kind] as const)).reverse());
const native = new Set(["pdf", "photo", "video", "audio", "archive", "iwork", "text"]);
const theme = { dark: false, top: 64, bottom: 88, textScale: 1, canvas: "#E8E8ED", surface: "#FFFFFF", ink: "#1D1D1F", ink2: "#6E6E73", accent: "#007AFF" };

const kindOf = (name: string) => kinds.get(name.split(".").pop()!.toLowerCase());
const files = [...new Bun.Glob("**/*").scanSync(folder)].filter((name) => { const kind = kindOf(name); return kind && !native.has(kind) && (!filter || name.includes(filter)); }).sort();
const lines: string[] = [];
const browser = await chromium.launch();

async function open(name: string) {
  const context = await browser.newContext({ viewport: { width: 412, height: 892 }, deviceScaleFactor: 1, isMobile: true });
  const page = await context.newPage();
  const messages: ToHost[] = [];
  const problems: string[] = [];
  await page.exposeFunction("fromPage", (json: string) => void messages.push(JSON.parse(json) as ToHost));
  await page.addInitScript(() => { window.OctavoHost = { postMessage: (json) => (window as unknown as { fromPage(json: string): void }).fromPage(json) }; });
  page.on("console", (line) => { if (line.type() === "error" && process.env.LOUD) console.log(name, line.text().slice(0, 600)); });
  page.on("pageerror", (error) => problems.push(`threw ${error.message.split("\n")[0]}`));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "blob:" || url.protocol === "data:") return route.continue();
    if (url.host !== "app.octavo") { problems.push(`tried to reach ${url.host}`); return route.abort(); }
    const own = url.pathname === "/document";
    const path = own ? `${folder}/${name}` : dist + url.pathname;
    return route.fulfill({ path, contentType: own ? "application/octet-stream" : types[path.split(".").pop()!] }).catch(() => {});
  });
  const until = async (end: number, ...wanted: ToHost["type"][]) => {
    for (;;) {
      const found = messages.find((m) => wanted.includes(m.type));
      if (found || Date.now() > end) return found;
      await Bun.sleep(25);
    }
  };
  const tell = (message: FromHost) => page.evaluate((m) => window.octavo.receive(m), message);
  let state = "stuck";
  const started = Date.now();
  try {
    await page.goto("https://app.octavo/index.html");
    await until(started + 15_000, "ready");
    await tell({ type: "open", url: "document", name: name.split("/").pop()!, kind: kindOf(name)!, theme });
    const result = await until(started + 30_000, "opened", "failed");
    if (result) state = result.type === "failed" ? `failed ${result.reason}: ${result.detail}` : "ok";
    if (state === "ok") {
      await page.waitForTimeout(400);
      const seen = await page.evaluate(() => ({ words: document.body.innerText.trim().length, art: document.querySelectorAll("img, svg, canvas").length, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
      if (!seen.words && !seen.art) problems.push("nothing on the page");
      if (seen.wide > 1) problems.push(`${seen.wide}px too wide`);
      await page.screenshot({ path: `${out}/shots/${name.replaceAll("/", "__")}.png`, timeout: 10_000 });
    }
  } catch (error) { problems.push(`broke ${String(error).split("\n")[0]}`); }
  const time = Date.now() - started;
  if (time > 6000) problems.push(`slow`);
  lines.push([state === "ok" && problems.length ? "odd" : state === "ok" ? "ok" : state, name, `${time}ms`, ...problems].join("\t"));
  await context.close().catch(() => {});
}

const queue = [...files];
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    // A page that hangs its own thread can't be asked anything, so there is a limit from outside too.
    await Promise.race([open(next), Bun.sleep(45_000).then(() => {})]);
  }
}));
for (const name of files) if (!lines.some((line) => line.split("\t")[1] === name)) lines.push(`hung\t${name}`);
await Bun.write(`${out}/report.tsv`, lines.sort().join("\n"));
await browser.close();
const count = (test: (line: string) => boolean) => lines.filter(test).length;
console.log(`${files.length} files: ${count((l) => l.startsWith("ok"))} fine, ${count((l) => l.startsWith("odd"))} odd, ${count((l) => l.startsWith("failed"))} refused, ${count((l) => /^(stuck|hung)/.test(l))} stuck`);
process.exit(0);
