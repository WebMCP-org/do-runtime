import { build } from "esbuild";
import { copyFile } from "node:fs/promises";

await build({
  entryPoints: ["rooms/client.tsx"],
  bundle: true,
  format: "esm",
  jsx: "automatic",
  minify: true,
  outfile: ".wrangler/table/game.js",
});
await copyFile("rooms/index.html", ".wrangler/table/index.html");
