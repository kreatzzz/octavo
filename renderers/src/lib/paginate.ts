// Splits a sheet that has grown taller than its paper into real pages.
// Word files say where Word broke the pages, but files from other programs often don't.

export function paginate(root: HTMLElement, sheetSelector: string, bodySelector: string) {
  const deadline = performance.now() + 4000;
  for (const first of root.querySelectorAll<HTMLElement>(sheetSelector)) {
    let sheet = first;
    for (let guard = 0; guard < 2000 && performance.now() < deadline; guard++) {
      const body = sheet.querySelector<HTMLElement>(bodySelector);
      const height = parseFloat(getComputedStyle(sheet).minHeight);
      if (!body || !height || sheet.offsetHeight <= height + 2) break;
      const spare = sheet.offsetHeight - body.offsetHeight;
      const limit = body.getBoundingClientRect().top + (height - spare) * (body.getBoundingClientRect().height / body.offsetHeight);
      const moved = takeOverflow(body, limit);
      if (!moved) break;
      const next = sheet.cloneNode(false) as HTMLElement;
      for (const part of sheet.children) next.append(part === body ? moved : part.cloneNode(true));
      sheet.after(next);
      sheet = next;
    }
  }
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
  const canSplit = block.matches("table, tbody, tr:has(> :only-child), tr > :only-child") || (block.children.length > 1 && block.matches("div, article"));
  if (canSplit) {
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
  while (from === at && from > 1 && blocks[from - 1]!.matches("h1, h2, h3, h4, h5, h6, [class*=heading i]")) from--;
  if (from === 0) {
    // One block is taller than the page. Leave it on this page and carry on after it.
    if (blocks.length < 2) return;
    from = 1;
  }
  rest.append(...blocks.slice(from));
  return rest.childNodes.length ? rest : undefined;
}
