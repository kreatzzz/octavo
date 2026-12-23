const A4 = 793;

/**
 * Scales fixed-size pages to the screen's width, and again when the screen turns. Pinching zooms in from there.
 * This is a transform and not CSS `zoom`, because Safari refuses to zoom small text out and the lines then collide.
 */
export function fitToWidth(host: HTMLElement) {
  host.classList.add("fitted");
  const fit = () => {
    const pages = [...host.querySelectorAll<HTMLElement>("[data-page]")];
    host.style.width = "";
    const widest = Math.max(...pages.map((page) => page.offsetWidth), 1);
    const room = document.documentElement.clientWidth;
    const scale = Math.min(1.25, (room - 16) / widest);
    host.style.width = `${widest}px`;
    host.style.transform = `translateX(${(room - widest * scale) / 2}px) scale(${scale})`;
    // The page still counts at full height, so the difference is taken off below it.
    host.style.marginBottom = `${host.offsetHeight * (scale - 1)}px`;
    // On paper a page fills the sheet. Its own margins are part of it.
    host.style.setProperty("--on-paper", String(Math.min(1, A4 / widest)));
  };
  fit();
  addEventListener("resize", fit);
  // Pictures and charts can arrive later and make a page taller.
  let height = host.offsetHeight;
  new ResizeObserver(() => {
    if (host.offsetHeight === height) return;
    height = host.offsetHeight;
    fit();
  }).observe(host);
}
