// Splits a sheet that has grown taller than its paper into real pages.
// Word files say where Word broke the pages, but files from other programs often don't.

export function paginate(root: HTMLElement, sheetSelector: string, bodySelector: string) {
  const deadline = performance.now() + 10_000;
  for (const first of root.querySelectorAll<HTMLElement>(sheetSelector)) {
    let sheet = first;
    for (let guard = 0; guard < 2000 && performance.now() < deadline; guard++) {
      const body = sheet.querySelector<HTMLElement>(bodySelector);
      const height = parseFloat(getComputedStyle(sheet).minHeight);
      if (!body || !height || sheet.offsetHeight <= height + 2) break;
      const scale = body.getBoundingClientRect().height / body.offsetHeight;
      const room = (height - (sheet.offsetHeight - body.offsetHeight)) * scale;
      // The browser lays everything out again after each change, so as many pages as possible are cut from one look at the sheet.
      const pages = cutWhole(body, room, scale);
      if (!pages.length) {
        const moved = takeOverflow(body, body.getBoundingClientRect().top + room);
        if (!moved) break;
        pages.push(moved);
      }
      const all = document.createDocumentFragment();
      let next = sheet;
      for (const moved of pages) {
        next = sheet.cloneNode(false) as HTMLElement;
        for (const part of sheet.children) next.append(part === body ? moved : part.cloneNode(true));
        all.append(next);
      }
      sheet.after(all);
      // The last one holds all that is left. It is looked at again, and may start with something that has to be split.
      sheet = next;
    }
  }
}

const HEADING = "h1, h2, h3, h4, h5, h6, [class*=heading i]";
const SPLITS = "table, tbody, tr:has(> :only-child), tr > :only-child";
const canSplit = (block: HTMLElement) => block.matches(SPLITS) || (block.children.length > 1 && block.matches("div, article"));

/** Cuts between blocks for as long as whole blocks fit. Stops at one that has to be split itself. */
function cutWhole(box: HTMLElement, room: number, scale: number): HTMLElement[] {
  const blocks = [...box.children] as HTMLElement[];
  const places = blocks.map((block) => block.getBoundingClientRect());
  const cuts: number[] = [];
  let start = 0;
  let top = box.getBoundingClientRect().top;
  for (let i = 0; i < blocks.length; i++) {
    if (places[i]!.bottom <= top + room + 1) continue;
    let from = i;
    if (canSplit(blocks[i]!)) break;
    // A heading stays with the text it introduces.
    while (from > start + 1 && blocks[from - 1]!.matches(HEADING)) from--;
    // One block is taller than the page. Leave it on this page and carry on after it.
    if (from === start) from++;
    if (from >= blocks.length) break;
    cuts.push(from);
    start = from;
    top = places[from]!.top - parseFloat(getComputedStyle(blocks[from]!).marginTop) * scale;
    i = from - 1;
  }
  return cuts.map((from, n) => {
    const page = box.cloneNode(false) as HTMLElement;
    page.append(...blocks.slice(from, cuts[n + 1]));
    return page;
  });
}

/** Moves everything below `limit` into a copy of `box`. Tables split between rows, other blocks move whole. */
function takeOverflow(box: HTMLElement, limit: number): HTMLElement | undefined {
  const blocks = [...box.children] as HTMLElement[];
  const at = blocks.findIndex((block) => block.getBoundingClientRect().bottom > limit + 1);
  if (at < 0) return;
  const rest = box.cloneNode(false) as HTMLElement;
  const block = blocks[at]!;
  let from = at;
  // Web pages saved as Word files often sit in one table cell, which then has to break like a page would.
  if (canSplit(block)) {
    const part = takeOverflow(block, limit);
    if (part) {
      rest.append(part);
      from = at + 1;
      // Repeat a table's header row on each page it covers.
      const head = block.querySelector(":scope > thead");
      if (head && part.matches("table")) part.prepend(head.cloneNode(true));
    }
  }
  // A heading stays with the text it introduces.
  while (from === at && from > 1 && blocks[from - 1]!.matches(HEADING)) from--;
  if (from === 0) {
    // One block is taller than the page. Leave it on this page and carry on after it.
    if (blocks.length < 2) return;
    from = 1;
  }
  rest.append(...blocks.slice(from));
  return rest.childNodes.length ? rest : undefined;
}
