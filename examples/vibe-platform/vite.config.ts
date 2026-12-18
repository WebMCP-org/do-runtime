import { fileURLToPath } from "node:url";
import { browserHost } from "@mcp-b/do-runtime/vite";
import nodeStdlib from "node-stdlib-browser";
import { defineConfig } from "vite";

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
 *
 * `credentialless` rather than `require-corp` on purpose: the preview iframe
 * pulls React from esm.sh, and under `require-corp` every one of those
 * responses would need a `Cross-Origin-Resource-Policy` header that esm.sh does
 * not send. `credentialless` sends the no-cors requests without credentials
 * instead, which is exactly the trade a preview wants.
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

export default defineConfig({
  define: { global: "globalThis", "process.env": "{}" },
  // Lifecycle startup re-enters the Agent from inside blockConcurrencyWhile.
  // Both dev and production must carry its async context across awaits.
  plugins: browserHost({
    include: ["**/agents/dist/**", "**/partyserver/dist/**"],
  }),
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
