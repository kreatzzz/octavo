// Opens every test file in a phone-sized headless browser, checks what the renderer reports, and saves a screenshot.
//   bun run build && bun scripts/check.ts [name filter]
import { existsSync } from "node:fs";
import { type Browser, type Page, chromium } from "playwright";
import type { FromHost, ToHost } from "../src/host";

const fixtures = `${import.meta.dir}/../../fixtures/out`;
const dist = `${import.meta.dir}/../dist`;
const shots = `${import.meta.dir}/../../screens/renderers`;
const theme = (dark: boolean) => ({
  dark, top: 64, bottom: 88, textScale: 1,
  canvas: dark ? "#161618" : "#E8E8ED", surface: dark ? "#000000" : "#FFFFFF", ink: dark ? "#F5F5F7" : "#1D1D1F", ink2: dark ? "#A1A1A6" : "#6E6E73", accent: dark ? "#0A84FF" : "#007AFF",
});

type Case = { file: string; /** Its author protected it against changes. */ guarded?: boolean; kind: string; dark?: boolean; fails?: string; password?: string; find?: [string, number]; options?: { reflow?: boolean }; has?: string; outline?: number; width?: number; goTo?: number; look?: (page: Page) => Promise<string[]>; taps?: [words: string, leadsTo: string][]; edit?: (page: Page) => Promise<void>; saveAs?: string };
const WEB = "https://example.com/paper?a=1&b=2";
const FAR = "#The far place";
const cases: Case[] = [
  { file: "history.docx", kind: "word", find: ["octavo", 5], outline: 11 },
  { file: "history.docx", kind: "word", options: { reflow: true }, has: "Duodecimo" },
  { file: "macros.docm", kind: "word", has: "Chapter 5" },
  { file: "protected.docx", kind: "word", guarded: true, has: "Chapter 5" },
  { file: "damaged.docx", kind: "word", fails: "damaged" },
  { file: "damaged.xlsx", kind: "sheet", fails: "damaged" },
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
  // Taps on links: an address goes to the app, "#words" have to come into view, and "!words" have to be said.
  // From fixtures/long.py: more than a hundred pages, all of them the size of a page.
  { file: "long.docx", kind: "word", outline: 120, look: async (page) => {
    const [count, tallest, lowest] = await page.evaluate(() => {
      const all = [...document.querySelectorAll<HTMLElement>("section.docx")].map((sheet) => sheet.offsetHeight);
      return [all.length, Math.max(...all), Math.min(...all)] as const;
    });
    return count > 100 && tallest - lowest < 4 ? [] : [`${count} pages, ${lowest} to ${tallest} px tall`];
  } },
  { file: "links.docx", kind: "word", taps: [["Web link", WEB], ["Web field", WEB], ["Jump link", FAR], ["Jump field", FAR], ["Reference", FAR], ["Lost link", "!isn’t in this file"], ["File link", "!another file"]] },
  { file: "links.docx", kind: "word", options: { reflow: true }, taps: [["Jump link", FAR]] },
  { file: "links.xlsx", kind: "sheet", taps: [["Web link>Open link", WEB], [`${WEB}>Open link`, WEB], ["Jump link>Go there", FAR], ["Name link>Go there", FAR]] },
  { file: "links.ods", kind: "sheet", taps: [["Jump link>Go there", FAR]] },
  { file: "links.pptx", kind: "slides", taps: [["Web link", WEB], ["Web shape", WEB], ["Mail link", "mailto:aldus@example.com"], ["Jump link", FAR]] },
  { file: "links.odt", kind: "odt", taps: [["Web link", WEB], ["Jump link", FAR], ["Heading link", FAR], ["1", "!Said in the margin"]] },
  { file: "links.odp", kind: "odp", taps: [["Web link", WEB], ["Jump link", FAR]] },
  { file: "links.rtf", kind: "rtf", taps: [["Web link", WEB], ["Jump link", FAR]] },
  { file: "links.md", kind: "markdown", taps: [["Web link", WEB], ["Jump link", FAR], ["Second one", "#The second of two"], ["File link", "!another file"], ["Broken name", "!isn’t in this file"]] },
  { file: "links.html", kind: "html", taps: [["Web link", WEB], ["Jump link", FAR], ["Old link", FAR]] },
  { file: "links.txt", kind: "text", taps: [[WEB, WEB], ["www.example.com/folds", "https://www.example.com/folds"], ["aldus@example.com", "mailto:aldus@example.com"]] },
  { file: "links.eml", kind: "email", taps: [[WEB, WEB], ["erasmus@example.com", "mailto:erasmus@example.com"]] },
  { file: "people.vcf", kind: "contact", taps: [["+39 041 000 000", "tel:+39041000000"], ["aldus@example.com", "mailto:aldus@example.com"], ["https://example.com/press", "https://example.com/press"]] },
  { file: "links.epub", kind: "ebook", look: bookLinks },
  // These ask for pictures, styles, fonts and films from the internet. Any request that gets out is reported.
  ...Object.entries({ html: "html", md: "markdown", eml: "email", svg: "image", epub: "ebook", docx: "word", pptx: "slides", rtf: "rtf", odt: "odt" }).map(([ext, kind]) => ({ file: `remote.${ext}`, kind })),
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
    // A new paragraph after a heading, words in bold, one paragraph turned into a heading, and an empty one taken out again.
    file: "history.docx", kind: "word", saveAs: "history-styled.docx",
    edit: async (page) => {
      await page.locator(".word p", { hasText: /^Chapter 1$/ }).first().click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("A new paragraph");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Shift+ControlOrMeta+ArrowLeft");
      await page.getByRole("button", { name: "Bold" }).click();
      await page.waitForTimeout(700);
      await page.locator(".word p", { hasText: "Aldus Manutius" }).first().click();
      await page.getByLabel("Paragraph style").selectOption({ label: "Heading 2" });
      await page.waitForTimeout(700);
    },
  },
  {
    // In a long document only the changed paragraph is drawn again, and it looks as it does when everything is.
    file: "long.docx", kind: "word", saveAs: "long-changed.docx",
    edit: async (page) => {
      const block = page.locator(".word p:not([class*=eading])").nth(300);
      const at = await block.getAttribute("data-at");
      const same = page.locator(`.word p[data-at="${at}"]`);
      await block.scrollIntoViewIfNeeded();
      await block.click();
      await page.keyboard.press("Home");
      await page.keyboard.type("Changed: ");
      const start = Date.now();
      await page.getByRole("button", { name: "Bold" }).click();
      await same.locator("span", { hasText: "Changed: " }).first().waitFor();
      await page.waitForFunction((at) => getComputedStyle(document.querySelector(`.word p[data-at="${at}"] span:not(:empty)`)!).fontWeight === "700", at);
      const time = Date.now() - start;
      const look = () => same.evaluate((node: HTMLElement) => { node.classList.remove("active"); return node.outerHTML.replace(` class=""`, ""); });
      const once = await look();
      await page.evaluate(() => window.octavo.receive({ type: "edit", on: false }));
      await page.waitForTimeout(4000);
      if ((await look()) !== once) throw new Error(`The paragraph looks different once all is drawn again:\n${once}\n${await look()}`);
      console.log(`     bold in a long document: ${time} ms`);
      if (time > 1500) throw new Error(`Bold took ${time} ms`);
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
  {
    // A formula typed in, one in bold, one swapped for a number, and one that would go round in circles.
    file: "formulas.xlsx", kind: "sheet", saveAs: "formulas-typed.xlsx",
    edit: async (page) => {
      const put = async (cell: string, value: string) => {
        await page.locator(`[aria-label^="${cell},"], [aria-label="${cell}"]`).first().click();
        // A second tap on the same cell opens it straight away.
        if (!(await page.locator(".cell-bar input").count())) await page.getByRole("button", { name: "Change" }).click();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type(value);
        await page.keyboard.press("Enter");
      };
      await put("B3", "=sum(b1:b2)*2");
      await page.locator('[aria-label="B3, 2405"]').waitFor({ timeout: 3000 });
      for (const name of ["Bold", "Italic", "Underline", "Underline"]) await page.getByRole("button", { name }).click();
      await put("B3", "=B3+1");
      await page.locator(".note", { hasText: "its own result" }).waitFor({ timeout: 3000 });
      // The same the long way round: B4 uses B3.
      await put("B1", "=B4");
      await page.locator(".note", { hasText: "its own result" }).waitFor({ timeout: 3000 });
      await put("B3", "=NOSUCH(1)");
      await page.locator(".note", { hasText: "can’t work out" }).waitFor({ timeout: 3000 });
      await put("A1", "1,5");
    },
  },
  {
    file: "people.csv", kind: "sheet",
    edit: async (page) => {
      await page.getByText("Reader 1, Esq.", { exact: true }).click();
      await page.getByRole("button", { name: "Change" }).click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type('Aldus "the elder", printer');
      await page.keyboard.press("Enter");
      await page.getByText('Aldus "the elder", printer', { exact: true }).first().waitFor({ timeout: 3000 });
    },
  },
  {
    file: "slides.pptx", kind: "slides",
    edit: async (page) => {
      await page.getByText("How it is folded", { exact: true }).click();
      const field = page.locator(".slide-words textarea:focus");
      await field.waitFor({ timeout: 3000 });
      await field.fill("Changed & <kept>");
      await page.screenshot({ path: `${shots}/slide-words.png` });
      await page.keyboard.press("Enter");
      await page.getByRole("button", { name: "Done" }).click();
      await page.locator("[data-slide-index='1']").getByText("Changed & <kept>", { exact: true }).waitFor({ timeout: 5000 });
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

/** The book keeps its pages in a closed frame, so its links are tapped from the inside. */
async function bookLinks(page: Page) {
  const tap = (words: string) =>
    page.evaluate((text) => {
      const { renderer } = document.querySelector("foliate-view") as unknown as { renderer: { getContents(): { doc: Document }[] } };
      [...renderer.getContents()[0]!.doc.querySelectorAll("a")].find((a) => a.textContent === text)!.click();
    }, words);
  const problems: string[] = [];
  const links: string[] = [];
  await page.evaluate(() => {
    const host = window.OctavoHost!;
    const before = host.postMessage.bind(host);
    window.OctavoHost = { postMessage: (json) => { (window as unknown as { told: string[] }).told.push(json); before(json); } };
    (window as unknown as { told: string[] }).told = [];
  });
  await tap("Web link");
  await tap("1");
  await page.locator(".note", { hasText: "Said in the margin" }).waitFor({ timeout: 3000 }).catch(() => problems.push("the footnote isn't shown"));
  await tap("Jump link");
  await page.waitForTimeout(1200);
  links.push(...(await page.evaluate(() => (window as unknown as { told: string[] }).told)));
  if (!links.some((json) => json.includes('"link"') && json.includes("example.com/paper?a=1&b=2"))) problems.push("the web link wasn't passed on");
  const last = links.map((json) => JSON.parse(json) as ToHost).findLast((m) => m.type === "place");
  if (last?.type !== "place" || last.fraction < 0.9) problems.push(`the jump should end near the end of the book, not at ${last?.type === "place" ? last.fraction : "nowhere"}`);
  return problems;
}

/** Taps each link by its words, from the top of the file, and says which ones don't do what they should. */
async function tapLinks(page: Page, test: Case, messages: ToHost[], tell: (message: FromHost) => Promise<void>) {
  const problems: string[] = [];
  for (const [path, want] of test.taps!) {
    messages.length = 0;
    try {
      for (const words of path.split(">")) await page.getByText(words, { exact: true }).first().click({ force: true, position: { x: 4, y: 4 } });
      await page.waitForTimeout(900);
      const said = await page.locator(".note").allTextContents();
      const sent = messages.flatMap((m) => (m.type === "link" ? [m.url] : []));
      const ok = want.startsWith("!")
        ? said.join().includes(want.slice(1))
        : want.startsWith("#")
          ? await page.evaluate((text) => [...document.querySelectorAll("#root *")].some((node) => node.textContent?.trim() === text && ((box) => box.height > 0 && box.top >= -4 && box.bottom <= innerHeight + 4)(node.getBoundingClientRect())), want.slice(1))
          : sent.join() === want;
      if (!ok) problems.push(`"${path}" should lead to ${want}; sent ${sent.join() || "nothing"}, said ${said.join() || "nothing"}`);
      if (messages.some((m) => m.type === "tap")) problems.push(`"${path}" also counted as a plain tap`);
    } catch (error) {
      problems.push(`"${path}": ${String(error).split("\n")[0]}`);
    }
    await tell({ type: "goToIndex", index: 0 });
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(500);
  }
  return problems;
}

const types: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css", wasm: "application/wasm", woff2: "font/woff2" };

async function run(browser: Browser, test: Case, index: number): Promise<string[]> {
  const problems: string[] = [];
  const context = await browser.newContext({ viewport: { width: test.width ?? 412, height: test.width ? 800 : 892 }, deviceScaleFactor: 1.5, hasTouch: true, isMobile: !test.width });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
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
    if (!existsSync(path)) return route.fulfill({ status: 403 });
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
      if (test.guarded && result.can.edit) problems.push("should not offer to change it");
      if (test.outline !== undefined && result.outline.length !== test.outline) problems.push(`outline has ${result.outline.length} entries, not ${test.outline}`);
      if (test.goTo !== undefined) await tell({ type: "goTo", id: result.outline[test.goTo]!.id });
      await page.waitForTimeout(500);
      // Below the last page there is only room for the floating controls.
      const { empty, sizes } = await page.evaluate(() => {
        const last = [...document.querySelectorAll("[data-page]")].at(-1);
        const all = document.documentElement.scrollHeight;
        const sizes = [...document.querySelectorAll("#root, #root .fitted, #root .fitted > *")].map((node) => `${node.className || node.id} ${Math.round(node.getBoundingClientRect().bottom + scrollY)}`).slice(0, 8);
        return { sizes, empty: last && all > innerHeight ? Math.round(all - scrollY - last.getBoundingClientRect().bottom) : 0 };
      });
      if (empty > 160) problems.push(`${empty}px of nothing below the last page: ${sizes.join(", ")}`);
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
      if (test.taps) problems.push(...(await tapLinks(page, test, messages, tell)));
      if (test.look) problems.push(...(await test.look(page)));
      // What the system's print dialog would get, as a PDF.
      if (!test.dark && !test.goTo && !test.edit && !test.width && !test.taps && !["ebook", "comic", "database", "bytes"].includes(test.kind)) {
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
        await page.screenshot({ path: `${shots}/edit-${test.saveAs ?? test.file}.png` });
        await tell({ type: "save", id: 1 });
        if ((await until("saved", "saveFailed")).type === "saveFailed") throw new Error("saving failed");
        const parts = messages.filter((m) => m.type === "saved").map((m) => Buffer.from(m.part, "base64"));
        await Bun.write(`${shots}/edited/${test.saveAs ?? test.file}`, Buffer.concat(parts));
      }
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 1) problems.push(`the page is ${wide}px too wide`);
    }
    await page.screenshot({ path: `${shots}/${String(index).padStart(2, "0")}-${test.file}${test.dark ? "-dark" : ""}.png` });
    console.log(`${problems.length ? "FAIL" : "ok  "} ${test.file} ${test.dark ? "dark " : ""}${time} ms${problems.map((p) => `\n       ${p}`).join("")}`);
  } catch (error) {
    problems.push(String(error));
    await page.screenshot({ path: `${shots}/failed-${test.file}.png` });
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
