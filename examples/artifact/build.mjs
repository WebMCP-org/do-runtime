import { build } from "esbuild";
import { chmod } from "node:fs/promises";
const outfile = "dist/artifact.mjs";
await build({
  entryPoints: ["src/cli.ts"],
  platform: "node",
  target: "node22.19",
  format: "esm",
  bundle: true,
  minify: true,
  outfile,
  banner: {
    js: '#!/usr/bin/env node\nimport { createRequire } from "node:module"; const require=createRequire(import.meta.url);',
  },
});
await chmod(outfile, 0o755);
