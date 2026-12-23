// Bundles the renderers into dist/, which both apps copy in as assets.
import { cp, rm } from "node:fs/promises";

await rm("dist", { recursive: true, force: true });
await cp("src/index.html", "dist/index.html");
