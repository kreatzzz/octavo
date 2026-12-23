const A4 = 793;

/** Scales fixed-size pages to the screen's width, and again when the screen turns. Pinching zooms in from there. */
export function fitToWidth(host: HTMLElement) {
  host.classList.add("fitted");
  const fit = () => {
    host.style.setProperty("zoom", "1");
    const widest = Math.max(...[...host.querySelectorAll<HTMLElement>("[data-page]")].map((page) => page.offsetWidth), 1);
    // On paper a page fills the sheet. Its own margins are part of it.
    host.style.setProperty("--on-paper", String(Math.min(1, A4 / widest)));
    host.style.setProperty("zoom", String(Math.min(1.25, (document.documentElement.clientWidth - 16) / widest)));
  };
  fit();
  let width = innerWidth;
  addEventListener("resize", () => {
    if (innerWidth === width) return;
    width = innerWidth;
    fit();
  });
}
