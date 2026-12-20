import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { browserHost } from "@mcp-b/do-runtime/vite";
import nodeStdlib from "node-stdlib-browser";
import { defineConfig } from "vite";
import { buildSync } from "esbuild";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

/**
 * Cross-origin isolation, and who actually needs it.
 *
 * These two headers are here for **`@rolldown/browser`**, which is a Rust
 * bundler compiled to WASI with threads: it needs `SharedArrayBuffer`, and a
 * browser only hands one out to a cross-origin-isolated document.
 *
 * They are NOT for the Durable Object runtime, and they are not for the OPFS
 * SAH pool either. Synchronous SQLite in a browser comes from
 * `createSyncAccessHandle` in a dedicated worker, which needs no isolation of
 * any kind — measured, and it is the reason the runtime can be embedded in
 * pages and extensions that could never turn these on. Delete the bundler and
 * you can delete these two lines.
 */
const crossOriginIsolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless",
};

// Vite prebundles Agents for the dev worker before the production worker
// transform runs. Its crypto dependency reads process.version at import.
const browserGlobals = {
  process: nodeStdlib.process,
  Buffer: [nodeStdlib.buffer, "Buffer"] as [string, string],
};

// Read the pinned production graph once at Vite startup. Rolldown in the tab
// bundles these same modules into the preview, ZIP and deployed Worker.
const resolve = createRequire(import.meta.url).resolve;
const reactDOM = resolve("react-dom/package.json");
function production(pkg: string, entry = pkg) {
  const manifest = resolve(pkg + "/package.json", { paths: [reactDOM] });
  return readFileSync(manifest.replace(/package\.json$/, `cjs/${entry}.production.js`), "utf8");
}
const previewModules = {
  react: production("react"),
  "react/jsx-runtime": production("react", "react-jsx-runtime"),
  "react-dom": production("react-dom"),
  "react-dom/client": production("react-dom", "react-dom-client"),
  scheduler: production("scheduler"),
  uqr: buildSync({
    entryPoints: [resolve("uqr")], format: "cjs", bundle: true, minify: true, write: false,
  }).outputFiles[0]!.text,
};

const relayAssets = ["embed.js", "widget.html"].map(
  (name) =>
    [
      "relay/" + name,
      readFileSync(
        new URL("./node_modules/@mcp-b/webmcp-local-relay/dist/browser/" + name, import.meta.url),
      ),
    ] as const,
);

export default defineConfig({
  define: {
    __PREVIEW_MODULES__: JSON.stringify(previewModules),
    global: "globalThis",
    "process.env": "{}",
  },
  // Lifecycle startup re-enters the Agent from inside blockConcurrencyWhile.
  // Both dev and production must carry its async context across awaits.
  plugins: [
    {
      // Keep 3D out of the gallery and every non-game app. Share React with
      // the preview renderer to avoid loading a second copy of its hooks.
      name: "fern-3d",
      resolveId(id) {
        if (id === "virtual:fern-3d") return "\0" + id;
      },
      load(id) {
        if (id !== "\0virtual:fern-3d") return;
        const modules: Record<string, string> = {};
        for (const name of ["three", "@react-three/fiber"]) {
          modules[name] = buildSync({
            stdin: {
              contents: `export * from "${name}"`,
              resolveDir: fileURLToPath(new URL(".", import.meta.url)),
            },
            bundle: true,
            write: false,
            platform: "browser",
            format: "cjs",
            minify: true,
            external: ["react", "react-dom", "scheduler", ...(name === "three" ? [] : ["three"])],
          }).outputFiles[0]!.text;
        }
        return "export default " + JSON.stringify(modules);
      },
    },
    ...browserHost({
      include: ["**/agents/dist/**", "**/partyserver/dist/**"],
    }),
    {
      name: "local-relay-assets",
      // The embed script resolves widget.html relative to its own URL.
      generateBundle() {
        for (const [fileName, source] of relayAssets) this.emitFile({ type: "asset", fileName, source });
      },
      configureServer(server) {
        for (const [name, data] of relayAssets)
          server.middlewares.use("/" + name, (_, res) => {
            res.setHeader("Content-Type", name.endsWith(".js") ? "text/javascript" : "text/html");
            res.end(data);
          });
      },
    },
  ],
  worker: {
    rollupOptions: {
      transform: { inject: browserGlobals },
    },
  },
  resolve: {
    alias: [
      // Agents sessions hash stored content synchronously, including in browsers.
      ...(["crypto", "buffer", "stream", "events", "util"] as const).flatMap((name) => [
        { find: name, replacement: nodeStdlib[name] },
        { find: `node:${name}`, replacement: nodeStdlib[name] },
      ]),
      { find: "node:diagnostics_channel", replacement: "unenv/node/diagnostics_channel" },
      { find: "node:os", replacement: "unenv/node/os" },
      { find: "path", replacement: "unenv/node/path" },
    ],
  },
  optimizeDeps: {
    // Both lazy game entries must use the same optimized React and Three modules.
    include: ["react", "react-dom/client", "three", "@react-three/fiber"],
    rolldownOptions: { transform: { inject: browserGlobals } },
    // Both of these locate a `.wasm` with `new URL("…", import.meta.url)`.
    // Pre-bundling rewrites the module into `.vite/deps`, the relative URL
    // follows it, and the wasm is not there. The sqlite driver's own README
    // prescribes this exclusion for the same reason.
    // Keep the SDK modules visible to browserHost's await transform.
    exclude: ["@sqlite.org/sqlite-wasm", "@rolldown/browser", "agents", "partyserver"],
  },
  server: {
    headers: crossOriginIsolation,
    fs: {
      // The package's `dist/` files above live outside this example's root.
      allow: [repoRoot],
    },
  },
  preview: { headers: crossOriginIsolation },
});
