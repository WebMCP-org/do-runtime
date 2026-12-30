import { build, type BuildOptions, type Plugin } from "@rolldown/browser";
import { dirname, resolve } from "unenv/node/path";
import { AGENTS_GLOBAL, CLOUDFLARE_WORKERS_GLOBAL } from "./wire";
import type { Source } from "./worker/terminal";

export const ENTRY = "/src/main.tsx";
type Target = "preview" | "deploy";
declare const __PREVIEW_MODULES__: Record<string, string>;

function workspace(files: Source, modules = new Map<string, string>()): Plugin {
  return {
    name: "durable-object-fs",
    resolveId(source, importer) {
      const dependency = `/deps/${source}.cjs`;
      if (modules.has(dependency)) return dependency;
      const path = resolve(dirname(importer ?? "/"), source);
      if (path.startsWith("/assets/") && modules.has(path)) return path;
      for (const extension of ["", ".tsx", ".ts", ".jsx", ".js"]) {
        if (Object.hasOwn(files, path + extension)) return path + extension;
      }
      throw new Error(`cannot resolve ${source} from ${importer ?? "the entry"}`);
    },
    load(id) {
      if (id.startsWith("/assets/")) return { code: modules.get(id)!, moduleType: "js" };
      return modules.get(id) ?? files[id];
    },
  };
}

async function bundle(options: BuildOptions) {
  const { output } = await build({ ...options, cwd: "/", write: false });
  if (output.length !== 1) throw new Error("Use static imports. This workspace expects one output module.");
  return output[0];
}

const globals = { "cloudflare:workers": CLOUDFLARE_WORKERS_GLOBAL, agents: AGENTS_GLOBAL };
const name = "__vibeAuthoredModule";

export function bundleAgent(files: Source, target: Target) {
  return bundle({
    input: "/server/agent.ts",
    external: Object.keys(globals),
    plugins: [
      workspace(files),
      {
        name: "agent-decorators",
        async renderChunk(code) {
          if (!code.includes("@")) return null;
          return (await import("./decorators")).lowerDecorators(code);
        },
      },
    ],
    output: target === "preview"
      ? { format: "iife", globals, name, footer: `export default ${name};` }
      : { format: "esm" },
  });
}

export async function bundleApp(
  files: Source,
  assets: { path: string }[],
  target: Target,
  game: boolean,
): Promise<string> {
  const modules = new Map<string, string>();
  // The sandbox needs object URLs owned by its opaque origin.
  for (const { path } of assets) {
    const url = JSON.stringify(path);
    modules.set(path, target === "preview"
      ? `export default URL.createObjectURL(await (await fetch(${url})).blob());`
      : `export default ${url};`);
  }
  const extras = game ? (await import("virtual:fern-3d")).default : {};
  for (const [id, text] of Object.entries({ ...__PREVIEW_MODULES__, ...extras }))
    modules.set(`/deps/${id}.cjs`, text);

  const { code } = await bundle({
    input: ENTRY,
    plugins: [workspace(files, modules)],
    output: { format: "esm", minify: game },
  });
  if (!files["/src/style.css"]) return code;
  const { stylesheet } = await import("./styles");
  const sources = Object.entries(files).filter(([path]) => /\.[jt]sx?$/.test(path)).map(([, text]) => text);
  const css = await stylesheet(files["/src/style.css"], sources);
  return `document.head.appendChild(document.createElement("style")).textContent = ${JSON.stringify(css)};\n${code}`;
}
