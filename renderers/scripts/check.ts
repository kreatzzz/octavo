// Opens every test file in a phone-sized headless browser, checks what the renderer reports, and saves a screenshot.
//   bun run build && bun scripts/check.ts [name filter]
import { type Browser, type Page, chromium } from "playwright";
import type { FromHost, ToHost } from "../src/host";

const fixtures = `${import.meta.dir}/../../fixtures/out`;
const dist = `${import.meta.dir}/../dist`;
const shots = `${import.meta.dir}/../../screens/renderers`;
const theme = (dark: boolean) => ({
  dark, top: 64, bottom: 88, textScale: 1,
  canvas: dark ? "#161618" : "#E8E8ED", surface: dark ? "#000000" : "#FFFFFF", ink: dark ? "#F5F5F7" : "#1D1D1F", ink2: dark ? "#A1A1A6" : "#6E6E73", accent: dark ? "#0A84FF" : "#007AFF",
});

type Case = { file: string; kind: string; dark?: boolean; fails?: string; password?: string; find?: [string, number]; options?: { reflow?: boolean }; has?: string; outline?: number; width?: number; goTo?: number; look?: (page: Page) => Promise<string[]>; edit?: (page: Page) => Promise<void> };
const cases: Case[] = [
  { file: "history.docx", kind: "word", find: ["octavo", 5], outline: 11 },
  { file: "history.docx", kind: "word", options: { reflow: true }, has: "Duodecimo" },
  { file: "macros.docm", kind: "word", has: "Chapter 5" },
  { file: "damaged.docx", kind: "word", fails: "damaged" },
  { file: "locked.docx", kind: "word", fails: "password" },
  { file: "locked.docx", kind: "word", password: "wrong", fails: "password" },
  { file: "locked.docx", kind: "word", password: "octavo", has: "Chapter 5" },
  { file: "locked-2007.pptx", kind: "slides", password: "wrong", fails: "password" },
  { file: "locked-2007.pptx", kind: "slides", password: "octavo", outline: 5 },
  { file: "budget.xlsx", kind: "sheet", find: ["Year", 1], outline: 2 },
  { file: "budget.xlsx", kind: "sheet", dark: true },
  { file: "budget.xlsx", kind: "sheet", goTo: 1, has: "100" },
  { file: "formulas.xlsx", kind: "sheet", has: "Print more" },
  { file: "rules.xlsx", kind: "sheet", width: 1100, look: ruled },
  { file: "rules.xlsx", kind: "sheet", dark: true },
  { file: "charts.xlsx", kind: "sheet", has: "560" },
  { file: "chart.docx", kind: "word", has: "After the chart" },
  { file: "locked.xlsx", kind: "sheet", fails: "password" },
  { file: "locked.xlsx", kind: "sheet", password: "octavo", find: ["Year", 1] },
  { file: "old.xls", kind: "sheet", has: "R4" },
  { file: "paper.ods", kind: "sheet", has: "Row 4" },
  { file: "people.csv", kind: "sheet", dark: true, find: ["Zürich", 100] },
  { file: "semicolon.csv", kind: "sheet", has: "12,90 €" },
  { file: "slides.pptx", kind: "slides", outline: 5, find: ["octavo", 2] },
  { file: "slides.pptx", kind: "slides", goTo: 3, dark: true },
  { file: "history.odt", kind: "odt", outline: 6, find: ["paper", 5] },
  { file: "show.odp", kind: "odp", outline: 4 },
  { file: "letter.rtf", kind: "rtf", has: "Привет" },
  { file: "notes.txt", kind: "text", has: "天地玄黃" },
  { file: "latin1.txt", kind: "text", has: "garçon" },
  { file: "utf16.txt", kind: "text", has: "Русский" },
  { file: "empty.txt", kind: "text", fails: "empty" },
  { file: "fold.py", kind: "text", dark: true, find: ["folds", 4] },
  { file: "data.json", kind: "text", has: "quarto" },
  { file: "config.xml", kind: "text", has: "one shelf" },
  { file: "long.log", kind: "text", has: "worker 119999" },
  { file: "readme.md", kind: "markdown", outline: 3, has: "tracker" },
  { file: "readme.md", kind: "markdown", dark: true },
  { file: "page.html", kind: "html", has: "Second part" },
  { file: "book.epub", kind: "ebook", outline: 3 },
  { file: "book.epub", kind: "ebook", dark: true, goTo: 1, find: ["lectern", 6] },
  { file: "comic.cbz", kind: "comic" },
  { file: "mail.eml", kind: "email", has: "The new octavo – proofs" },
  { file: "fair.ics", kind: "calendar", has: "Hall 4, Frankfurt" },
  { file: "people.vcf", kind: "contact", outline: 2, dark: true },
  { file: "font.ttf", kind: "font" },
  { file: "library.sqlite", kind: "database", outline: 2, has: "Book 7" },
  { file: "photo.jxl", kind: "image" },
  { file: "drawing.svg", kind: "image" },
  { file: "photo.psd", kind: "image" },
  { file: "pages.tif", kind: "image" },
  { file: "history.doc", kind: "legacy", has: "Aldus Manutius" },
  { file: "slides.ppt", kind: "legacy" },
  { file: "mystery.qqq", kind: "bytes", has: "@ABCDEFG" },
  { file: "history.docx", kind: "word", width: 1100 },
  // Edits are saved to screens/renderers/edited, where check_edits.py opens them with other software.
  {
    file: "history.docx", kind: "word",
    edit: async (page) => {
      await page.locator(".word p", { hasText: "Aldus Manutius" }).first().click();
      await page.keyboard.press("Home");
      await page.keyboard.type("Changed & <kept>. ");
    },
  },
  {
    file: "budget.xlsx", kind: "sheet",
    edit: async (page) => {
      await page.locator(".grid").first().click({ position: { x: 90, y: 150 } });
      await page.getByRole("button", { name: "Change" }).click();
      await page.keyboard.type("Changed & kept");
    },
  },
  {
    file: "formulas.xlsx", kind: "sheet",
    edit: async (page) => {
      await page.getByText("1200", { exact: true }).click();
      await page.getByRole("button", { name: "Change" }).click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("100");
      await page.keyboard.press("Enter");
      await page.getByText("272.5", { exact: true }).waitFor({ timeout: 3000 });
      await page.getByText("Wait", { exact: true }).waitFor({ timeout: 3000 });
    },
  },
  { file: "notes.txt", kind: "text", edit: async (page) => page.locator("textarea").evaluate((area: HTMLTextAreaElement) => { area.setRangeText("Changed: ", 0, 0); area.dispatchEvent(new Event("input")); }) },
  { file: "utf16.txt", kind: "text", edit: async (page) => page.locator("textarea").evaluate((area: HTMLTextAreaElement) => { area.setRangeText("Changed: ", 0, 0); area.dispatchEvent(new Event("input")); }) },
  { file: "readme.md", kind: "markdown", edit: async (page) => page.locator("textarea").evaluate((area: HTMLTextAreaElement) => { area.setRangeText("Changed: ", 0, 0); area.dispatchEvent(new Event("input")); }) },
];

/** Which of the numbers 1 to 10 each rule should colour, worked out by hand. */
async function ruled(page: Page) {
  const [red, green] = ["rgb(255, 199, 206)", "rgb(198, 239, 206)"];
  const want: [string, string, number[]][] = [["A", red, [8, 9, 10]], ["B", green, [4, 5, 6]], ["C", green, [2, 4, 6, 8, 10]], ["D", green, [8, 9, 10]], ["E", red, [1, 2]], ["F", green, [6, 7, 8, 9, 10]], ["G", red, [2, 3, 4, 5, 6, 7, 8, 9]], ["H", "rgb(248, 105, 107)", [1]], ["H", "rgb(99, 190, 123)", [10]], ["J", green, [2, 6, 8, 10]], ["K", red, []]];
  const cells = await page.evaluate(() =>
    Object.fromEntries([...document.querySelectorAll<HTMLElement>(".cell")].map((cell) => {
      const css = getComputedStyle(cell);
      return [cell.getAttribute("aria-label")!.split(",")[0]!, { fill: css.backgroundColor, bar: css.backgroundImage, italic: css.fontStyle === "italic" }];
    })),
  );
  const problems = want.flatMap(([col, fill, numbers]) => {
    const got = Array.from({ length: 10 }, (_, i) => i + 1).filter((n) => cells[`${col}${n + 1}`]?.fill === fill);
    return got.join() === numbers.join() ? [] : [`column ${col} colours ${got.join() || "nothing"}, not ${numbers.join()}`];
  });
  if (!cells.J5?.italic) problems.push("the first rule should win in J5");
  if (!cells.I6?.bar.includes("50%")) problems.push(`the bar for 5 of 10 should be half: ${cells.I6?.bar}`);
  return problems;
}

const types: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css", wasm: "application/wasm", woff2: "font/woff2" };

async function run(browser: Browser, test: Case, index: number): Promise<string[]> {
  const problems: string[] = [];
  const context = await browser.newContext({ viewport: { width: test.width ?? 412, height: test.width ? 800 : 892 }, deviceScaleFactor: 1.5, hasTouch: true, isMobile: !test.width });
  const page = await context.newPage();
  const messages: ToHost[] = [];
  await page.exposeFunction("fromPage", (json: string) => void messages.push(JSON.parse(json) as ToHost));
  await page.addInitScript(() => {
    window.OctavoHost = { postMessage: (json) => (window as unknown as { fromPage(json: string): void }).fromPage(json) };
  });
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "blob:" || url.protocol === "data:") return route.continue();
    if (url.host !== "app.octavo") {
      problems.push(`tried to reach ${url.host}`);
      return route.abort();
    }
    const path = url.pathname === "/document" ? `${fixtures}/${test.file}` : dist + url.pathname;
    return route.fulfill({ path, contentType: url.pathname === "/document" ? "application/octet-stream" : types[path.split(".").pop()!] });
  });
  const until = async <T extends ToHost["type"]>(...wanted: T[]) => {
    const end = Date.now() + 20_000;
    for (;;) {
      const found = messages.find((m) => (wanted as string[]).includes(m.type));
      if (found) return found as Extract<ToHost, { type: T }>;
      if (Date.now() > end) throw new Error(`no ${wanted.join(" or ")} message`);
      await Bun.sleep(30);
    }
  };
  const tell = (message: FromHost) => page.evaluate((m) => window.octavo.receive(m), message);
  const started = performance.now();
  try {
    await page.goto("https://app.octavo/index.html");
    await until("ready");
    await tell({ type: "open", url: "document", name: test.file, kind: test.kind, theme: theme(test.dark ?? false), options: test.options });
    let result = await until("opened", "failed");
    if (test.password) {
      if (result.type !== "failed" || !result.unlock) problems.push("should ask for a password");
      messages.length = 0;
      await tell({ type: "unlock", password: test.password });
      result = await until("opened", "failed");
    }
    const time = Math.round(performance.now() - started);
    if (result.type === "failed") {
      if (result.reason !== test.fails) problems.push(`failed: ${result.reason}: ${result.detail}`);
    } else {
      if (test.fails) problems.push(`should fail with "${test.fails}"`);
      if (test.outline !== undefined && result.outline.length !== test.outline) problems.push(`outline has ${result.outline.length} entries, not ${test.outline}`);
      if (test.goTo !== undefined) await tell({ type: "goTo", id: result.outline[test.goTo]!.id });
      await page.waitForTimeout(500);
      const text = await page.evaluate(() => document.body.textContent ?? "");
      if (test.has && !text.includes(test.has)) problems.push(`"${test.has}" is not on the page`);
      if (text.includes("scripts ran")) problems.push("a script from the document ran");
      if (test.find) {
        messages.length = 0;
        await tell({ type: "find", query: test.find[0] });
        await page.waitForTimeout(700);
        const found = messages.findLast((m) => m.type === "found");
        if (!found || found.count < test.find[1]) problems.push(`found "${test.find[0]}" ${found?.count ?? "never"} times, expected at least ${test.find[1]}`);
      }
      if (test.look) problems.push(...(await test.look(page)));
      // What the system's print dialog would get, as a PDF.
      if (!test.dark && !test.goTo && !test.edit && !test.width && !["ebook", "comic", "database", "bytes"].includes(test.kind)) {
        await tell({ type: "print" });
        await until("printable");
        await page.pdf({ path: `${shots}/print/${test.file}.pdf`, format: "A4", printBackground: true, preferCSSPageSize: false, margin: test.kind.match(/word|odt|odp|rtf/) ? {} : { top: "15mm", bottom: "15mm", left: "15mm", right: "15mm" } });
      }
      if (test.edit) {
        messages.length = 0;
        await tell({ type: "edit", on: true });
        await test.edit(page);
        await page.waitForTimeout(300);
        if (!messages.some((m) => m.type === "dirty" && m.dirty)) problems.push("the change wasn't noticed");
        await page.screenshot({ path: `${shots}/edit-${test.file}.png` });
        await tell({ type: "save" });
        await until("saved");
        const parts = messages.filter((m) => m.type === "saved").map((m) => Buffer.from(m.part, "base64"));
        await Bun.write(`${shots}/edited/${test.file}`, Buffer.concat(parts));
      }
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 1) problems.push(`the page is ${wide}px too wide`);
    }
    await page.screenshot({ path: `${shots}/${String(index).padStart(2, "0")}-${test.file}${test.dark ? "-dark" : ""}.png` });
    console.log(`${problems.length ? "FAIL" : "ok  "} ${test.file} ${test.dark ? "dark " : ""}${time} ms${problems.map((p) => `\n       ${p}`).join("")}`);
  } catch (error) {
    problems.push(String(error));
    console.log(`FAIL ${test.file}\n       ${problems.join("\n       ")}`);
  }
  await context.close();
  return problems;
}

const filter = process.argv[2];
const browser = await chromium.launch();
const queue = cases.map((test, i) => [test, i] as const).filter(([test]) => !filter || test.file.includes(filter));
let failed = 0;
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) if ((await run(browser, ...next)).length) failed++;
  }),
);
await browser.close();
console.log(failed ? `${failed} failed` : "All good");
process.exit(failed ? 1 : 0);
