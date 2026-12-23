// Draws the iOS icon from icon.svg. Android uses the same paths as a vector drawable.
import { Resvg } from "../renderers/node_modules/@resvg/resvg-js";

const svg = await Bun.file(`${import.meta.dir}/icon.svg`).text();
const png = new Resvg(svg, { fitTo: { mode: "width", value: 1024 } }).render().asPng();
await Bun.write(`${import.meta.dir}/../ios/Octavo/Assets.xcassets/AppIcon.appiconset/icon.png`, png);
