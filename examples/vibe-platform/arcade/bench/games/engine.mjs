import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

// Bundle the checked-in dependency only. Model text never enters the bundler.
export const three = buildSync({
  stdin: { contents: 'export * from "three"', resolveDir: dirname(fileURLToPath(import.meta.url)) },
  platform: "browser",
  format: "iife",
  globalName: "THREE",
  bundle: true,
  minify: true,
  write: false,
}).outputFiles[0].text;
