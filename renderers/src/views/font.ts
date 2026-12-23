import { OpenError, type Opener, el } from "../view";

const PANGRAMS = ["The five boxing wizards jump quickly.", "Zażółć gęślą jaźń. Příliš žluťoučký kůň.", "Съешь ещё этих мягких французских булок.", "Ξεσκεπάζω την ψυχοφθόρα βδελυγμία."];

export const open: Opener = async ({ bytes, name }, root) => {
  const face = new FontFace("Opened Font", bytes.slice().buffer);
  try {
    await face.load();
  } catch {
    throw new OpenError("damaged", "This font could not be read.");
  }
  document.fonts.add(face);
  const line = (text: string, size: string) => el("p", { textContent: text, style: `font-family:"Opened Font";font-size:${size};line-height:1.2;margin:0 0 .6em;overflow-wrap:anywhere` });
  root.append(
    el(
      "article",
      { className: "prose" },
      line("Aa", "7rem"),
      ...PANGRAMS.map((text, i) => line(text, i ? "1.4rem" : "2.2rem")),
      line("ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz", "1.4rem"),
      line("0123456789 .,:;!?&@#%€£$ ()[]{} “”‘’ —–", "1.4rem"),
    ),
  );
  return { title: name, can: { search: false }, notes: ["Letters this font doesn't have are drawn with the system's font."] };
};
