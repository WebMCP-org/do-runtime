/**
 * The page: a supervisor and an editor, and nothing else.
 *
 * It owns no storage — it cannot, because OPFS synchronous access handles exist
 * only inside a dedicated worker, which is the whole reason the actor lives in
 * one. What it owns is worker creation, the session to the actor, the bundler,
 * and the DOM.
 *
 * The loop is: read files from the Durable Object over HTTP, hand them to
 * `@rolldown/browser` as a virtual filesystem, inline the bundle into a
 * sandboxed iframe and forward /api calls to the authored Agent.
 */

import "@fontsource-variable/dm-sans/index.css";
import "./studio.css";
import { templateFor } from "./templates";
import { dependencies } from "../package.json";
import { configureProject } from "./projects";
import { setupAssistant } from "./assistant";
import { reviewDeployment } from "./publish";
import {
  CodeXml,
  MessageCircle,
  Pencil,
  CloudUpload,
  CornerDownLeft,
  Database,
  Download,
  FileCode,
  FolderOpen,
  RotateCw,
  Save,
  Scan,
  Terminal,
  Trash2,
  createElement,
  createIcons,
} from "lucide";
import { inspector, previewPicker } from "./inspect";
import { connectTerminal, runShell } from "./terminal";
import type { Source } from "./worker/terminal";
import { display, type Script, type Report } from "../../artifact/src/contract";
import { registerWorkspace } from "./WebMCP";
import { AssetStore } from "./assets";
import { notify, setupPairing } from "./pairing";
import { rolldown } from "@rolldown/browser";
import { newMessagePortRpcSession, RpcTarget, type RpcStub } from "capnweb";
import { browserStorageSummary, holdExclusiveBrowserHost } from "../../platform-shims/browser-storage";
import {
  projectSuffix,
  AGENT_ORIGIN,
  AGENTS_GLOBAL,
  CLOUDFLARE_WORKERS_GLOBAL,
  WORKSPACE_ORIGIN,
  type AgentBoot,
  type AgentConfig,
  type AgentRpc,
  type PageRpc,
  type WireRequest,
  type WorkspaceBoot,
  type WorkspaceRpc,
} from "./wire";
import { storeZip, type ZipEntry } from "./zip";

// ---------------------------------------------------------------------------
// DOM

const $ = <T extends Element>(selector: string): T => {
  const element = document.querySelector<T>(selector);
  if (element === null) throw new Error(`index.html has no ${selector}`);
  return element;
};

const fileList = $<HTMLElement>("#files");
createIcons({
  icons: {
    CodeXml,
    MessageCircle,
    Pencil,
    CloudUpload,
    CornerDownLeft,
    Database,
    Download,
    FileCode,
    FolderOpen,
    RotateCw,
    Save,
    Scan,
    Terminal,
    Trash2,
  },
});
let editor: ReturnType<typeof import("./editor").createEditor> | undefined;
const preview = $<HTMLIFrameElement>("#preview");
const inspection = inspector(preview);
const logPane = $<HTMLElement>("#log");
const banner = $<HTMLElement>("#banner");
const status = $<HTMLElement>("#status");
const saveButton = $<HTMLButtonElement>("#save");
const buildButton = $<HTMLButtonElement>("#build");
const exportButton = $<HTMLButtonElement>("#export");

function log(line: string, isError = false): void {
  const row = document.createElement("div");
  row.textContent = `${new Date().toLocaleTimeString()}  ${line}`;
  if (isError) row.className = "err";
  logPane.appendChild(row);
  if (logPane.childElementCount > 300) logPane.firstElementChild?.remove();
  logPane.scrollTop = logPane.scrollHeight;
}

function fail(message: string): void {
  $("#loading").textContent = "";
  banner.textContent = message;
  banner.hidden = false;
  status.textContent = "stopped";
  log(message, true);
}

document.body.hidden = false;
const requestedProject = configureProject();
if (requestedProject === null) {
  fail("Invalid app address. Go back to Fern to open your app.");
  throw new Error("Invalid project name");
}
const project = requestedProject;
const kind = templateFor(project);
const setupKey = "fern:setup:" + project;
const setup = sessionStorage.getItem(setupKey);
if (setup) $("#loading").textContent = "Building your app…";
window.addEventListener("beforeunload", (event) => {
  if (editor?.dirty) event.preventDefault();
});
log(await browserStorageSummary());
const releaseHost = await holdExclusiveBrowserHost("do-runtime:vibe-platform" + projectSuffix(project));
if (releaseHost === null) {
  fail(
    "This app is open in another tab. Close that tab and reload, or go back to Fern to open a different app.",
  );
  await new Promise<never>(() => {});
}
if (releaseHost !== null) window.addEventListener("pagehide", releaseHost, { once: true });

// ---------------------------------------------------------------------------
// The worker, and the session to the actor inside it

const workspaceWorker = new Worker(new URL("./worker/host.worker.ts", import.meta.url), {
  type: "module",
  name: project,
});

// An uncaught exception in a dedicated worker goes nowhere anyone can see it:
// what it eventually causes is a call that never answers, several layers away.
// These two listeners are the whole of the fail-loudly wiring on this side.
workspaceWorker.addEventListener("error", (event: ErrorEvent) => {
  fail(`the workspace worker failed: ${event.message}`);
});
workspaceWorker.addEventListener("messageerror", () => {
  fail("the workspace worker could not deserialise a message");
});

/** What the worker can reach in the page. capnweb needs methods on a prototype. */
class PageTarget extends RpcTarget implements PageRpc {
  log(line: string, isError: boolean): void {
    log(`worker: ${line}`, isError);
  }
}

// One raw `postMessage` carries the port, because a `MessagePort` is not a value
// capnweb can serialise. Everything after this is capnweb.
const channel = new MessageChannel();
workspaceWorker.postMessage({ port: channel.port2, setup } satisfies WorkspaceBoot, [channel.port2]);
const workspace = newMessagePortRpcSession<WorkspaceRpc>(channel.port1, new PageTarget());

// ---------------------------------------------------------------------------
// The Durable Object, addressed as an origin

const encoder = new TextEncoder();
const decoder = new TextDecoder();

type DoResponse = { status: number; ok: boolean; text: string };

/**
 * One `fetch()` on the actor. The URL is absolute and the origin is fictional:
 * nothing here touches the network, and `new Request()` insists on an origin.
 */
async function doFetch(method: string, path: string, body?: string): Promise<DoResponse> {
  const wire: WireRequest = {
    method,
    url: `${WORKSPACE_ORIGIN}${path}`,
    headers: body === undefined ? [] : [["content-type", "text/plain; charset=utf-8"]],
    ...(body === undefined ? {} : { body: encoder.encode(body) }),
  };
  const response = await workspace.request(wire);
  return {
    status: response.status,
    ok: response.status >= 200 && response.status < 300,
    text: decoder.decode(response.body),
  };
}

/** The text convenience: a 2xx body, or the actor's own error message, thrown. */
async function doText(method: string, path: string, body?: string): Promise<string> {
  const response = await doFetch(method, path, body);
  if (!response.ok) throw new Error(`${method} ${path} -> ${response.status}: ${response.text}`);
  return response.text;
}

const filePath = (path: string): string => `/file?path=${encodeURIComponent(path)}`;

async function listFiles(): Promise<string[]> {
  const paths: unknown = JSON.parse(await doText("GET", "/files"));
  if (!Array.isArray(paths) || !paths.every((path): path is string => typeof path === "string")) {
    throw new TypeError("GET /files returned an invalid file list");
  }
  return paths;
}
const readProject = async (): Promise<Source> => JSON.parse(await doText("GET", "/project"));
const assets = new AssetStore(project, doText, async (change) => {
  notify(change);
  // A preview failure must not turn a committed upload into a failed transfer.
  try {
    if (editor) await refreshFiles();
    if (agent) await rebuild();
  } catch (error) {
    status.textContent = "Saved · build failed";
    log(String(error), true);
  }
});
const readFile = (path: string): Promise<string> => doText("GET", filePath(path));

// ---------------------------------------------------------------------------
// Build: rolldown over the actor's filesystem

const ENTRY = "/src/main.tsx";
/** What a relative import may leave off, in the order rolldown should try them. */
const RESOLVE_EXTENSIONS = ["", ".tsx", ".ts", ".jsx", ".js"];

const dirname = (path: string): string => path.slice(0, path.lastIndexOf("/")) || "/";

function resolveRelative(base: string, relative: string): string {
  const parts = base.split("/").filter(Boolean);
  for (const segment of relative.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") parts.pop();
    else parts.push(segment);
  }
  return `/${parts.join("/")}`;
}

declare const __PREVIEW_MODULES__: Record<string, string>;

async function bundleWorkspace(
  entry: string, external: string[], { iifeName, preview }: { iifeName?: string; preview?: boolean } = {},
): Promise<string> {
  // Resolve modules and Tailwind classes from the same snapshot.
  const files = await readProject();
  const modules = new Map<string, string>();
  if (entry === ENTRY) {
    // The sandbox needs object URLs owned by its opaque origin. Published
    // apps can reference their own public files directly.
    for (const { path } of await assets.list()) {
      const url = JSON.stringify(path);
      modules.set(path, preview
        ? `export default URL.createObjectURL(await (await fetch(${url})).blob());`
        : `export default ${url};`);
    }
    for (const [name, text] of Object.entries(__PREVIEW_MODULES__))
      modules.set(`/deps/${name}.cjs`, text);
    if (kind === "game") {
      const extras = await import("virtual:fern-3d");
      for (const [name, text] of Object.entries(extras.default)) modules.set(`/deps/${name}.cjs`, text);
    }
  }

  const bundle = await rolldown({
    input: entry,
    cwd: "/",
    external,
    plugins: [
      {
        name: "durable-object-fs",
        resolveId(source: string, importer: string | undefined) {
          const dependency = `/deps/${source}.cjs`;
          if (modules.has(dependency)) return dependency;
          const absolute = source.startsWith("/")
            ? source
            : resolveRelative(dirname(importer ?? "/"), source);
          if (absolute.startsWith("/assets/") && modules.has(absolute)) return absolute;
          for (const extension of RESOLVE_EXTENSIONS) {
            if (Object.hasOwn(files, absolute + extension)) return absolute + extension;
          }
          throw new Error(`cannot resolve ${source} from ${importer ?? "the entry"}`);
        },
        load: (id: string) => id.startsWith("/assets/")
          ? { code: modules.get(id)!, moduleType: "js" }
          : modules.get(id) ?? files[id],
        // Rolldown preserves standard decorators. Chromium and workerd need
        // executable JS, and the SDK's @callable() expects stage-3 semantics.
        async renderChunk(code) {
          if (entry !== AGENT_ENTRY || !code.includes("@")) return null;
          const ts = await import("typescript");
          return ts.transpileModule(code, {
            compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
          }).outputText;
        },
      },
    ],
  });
  try {
    const { output } = await bundle.generate(
      iifeName === undefined
        ? { format: "esm", minify: entry === ENTRY && kind === "game" }
        : {
            format: "iife",
            name: iifeName,
            globals: {
              "cloudflare:workers": CLOUDFLARE_WORKERS_GLOBAL,
              agents: AGENTS_GLOBAL,
            },
          },
    );
    if (output.length !== 1) throw new Error("Use static imports. This workspace expects one output module.");
    const first = output[0];
    if (first === undefined) throw new Error("rolldown produced no output chunk");
    if (iifeName === AGENT_MODULE) agentInputs = new Set(first.moduleIds);
    if (entry === ENTRY && files["/src/style.css"]) {
      const { stylesheet } = await import("./styles");
      const css = await stylesheet(files["/src/style.css"], Object.entries(files)
        .filter(([path]) => /\.[jt]sx?$/.test(path)).map(([, text]) => text));
      return `document.head.appendChild(document.createElement("style")).textContent = ${JSON.stringify(css)};\n${first.code}`;
    }
    return iifeName === undefined ? first.code : `${first.code}\nexport default ${iifeName};\n`;
  } finally {
    await bundle.close();
  }
}

const build = (): Promise<string> => bundleWorkspace(ENTRY, []);

// ---------------------------------------------------------------------------
// The authored Durable Object, in its own worker and persistent pool

const AGENT_ENTRY = "/server/agent.ts";
const AGENT_IMPORTS = ["cloudflare:workers", "agents"];
const AGENT_MODULE = "__vibeAuthoredModule";
const AGENT_STOP_TIMEOUT_MS = 1_000;
let agentWorker: Worker | undefined;
let agent: RpcStub<AgentRpc> | undefined;
let agentConfig: AgentConfig | undefined;
let agentInputs = new Set<string>();

async function stopAgent(): Promise<void> {
  const currentWorker = agentWorker;
  const currentAgent = agent;
  agentWorker = undefined;
  agent = undefined;
  agentConfig = undefined;
  if (currentWorker === undefined) return;
  try {
    await Promise.race([
      currentAgent?.dispose(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("agent shutdown timed out")), AGENT_STOP_TIMEOUT_MS),
      ),
    ]);
    log("agent storage released");
  } catch (error) {
    log(
      `agent shutdown fell back to termination: ${error instanceof Error ? error.message : String(error)}`,
      true,
    );
  } finally {
    currentWorker.terminate();
  }
}

async function restartAgent(initial = false): Promise<void> {
  // A normal replacement closes SQLite and pauses the VFS before termination.
  // A crashed/reloaded worker cannot acknowledge teardown, so installPool waits for its release.
  await stopAgent();
  const source = await bundleWorkspace(AGENT_ENTRY, AGENT_IMPORTS, { iifeName: AGENT_MODULE });
  const nextWorker = new Worker(new URL("./worker/agent.worker.ts", import.meta.url), {
    type: "module",
    name: project,
  });
  nextWorker.addEventListener("error", (event: ErrorEvent) => {
    log(`agent worker failed: ${event.message}`, true);
  });
  nextWorker.addEventListener("messageerror", () => {
    log("agent worker could not deserialise a message", true);
  });

  const nextChannel = new MessageChannel();
  nextWorker.postMessage({ port: nextChannel.port2, source } satisfies AgentBoot, [nextChannel.port2]);
  const nextAgent = newMessagePortRpcSession<AgentRpc>(nextChannel.port1, new PageTarget());
  try {
    agentConfig = await nextAgent.ready();
    agentWorker = nextWorker;
    agent = nextAgent;
    log(initial ? `user agent placed: ${agentConfig.className}` : "agent restarted; storage intact");
  } catch (error) {
    nextWorker.terminate();
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Preview

/**
 * Allow validation and submit events for React forms. The form-action policy
 * blocks native submission. Omit `allow-same-origin` so the preview runs in
 * an opaque origin: it cannot read this document, its storage, or its OPFS. That
 * is the minimum for running code someone (or something) just wrote.
 *
 * It also means the bundle has to be INLINE. A `blob:` URL belongs to this
 * document's origin and an opaque-origin iframe is not allowed to load it, so a
 * `<script src=blob:…>` — the obvious way to do this — fails silently in exactly
 * this configuration.
 */
function renderPreview(code: string): void {
  const escaped = code.replace(/<\/script/gi, "<\\/script");
  const parentOrigin = JSON.stringify(location.origin);
  preview.dataset.revision = inspection.reset();
  preview.srcdoc = `<!doctype html>
<html><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="form-action 'none'">
<script>
  (${previewPicker.toString()})();
  // Runtime failures inside the preview are the point of the log pane, and an
  // opaque origin can still postMessage to its parent.
  addEventListener("error", (e) => parent.postMessage({ preview: String(e.message) }, ${parentOrigin}));
  addEventListener("unhandledrejection", (e) => parent.postMessage({ preview: String(e.reason) }, ${parentOrigin}));

  // Only app routes and read-only project assets cross this bridge.
  // A transferred MessagePort is the reply channel for exactly one request.
  const nativeFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const raw = input instanceof Request ? input.url : String(input);
    const local = path => path.startsWith("/api/") || path.startsWith("/assets/");
    const path = local(raw)
      ? raw
      : (() => {
          try {
            const url = new URL(raw);
            return (url.hostname === "preview.invalid" || url.origin === ${parentOrigin}) && local(url.pathname)
              ? url.pathname + url.search
              : null;
          } catch { return null; }
        })();
    if (path === null) return nativeFetch(input, init);

    const request = input instanceof Request
      ? new Request(input, init)
      : new Request("http://preview.invalid" + path, init);
    const body = request.method === "GET" || request.method === "HEAD"
      ? undefined
      : new Uint8Array(await request.arrayBuffer());
    const channel = new MessageChannel();
    const reply = new Promise((resolve, reject) => {
      channel.port1.onmessage = (event) => resolve(event.data);
      channel.port1.onmessageerror = () => reject(new Error("the /api bridge reply was unreadable"));
    });
    const message = {
      previewApi: {
        method: request.method,
        path,
        headers: [...request.headers.entries()],
        ...(body === undefined ? {} : { body }),
      },
    };
    parent.postMessage(message, ${parentOrigin}, body === undefined
      ? [channel.port2]
      : [channel.port2, body.buffer]);
    const response = await reply;
    channel.port1.close();
    const responseBody = request.method === "HEAD" || [204, 205, 304].includes(response.status)
      ? null
      : response.body;
    return new Response(responseBody, { status: response.status, headers: response.headers });
  };
</script>
</head><body><div id="root"></div>
<script type="module">${escaped}</script>
</body></html>`;
}

addEventListener("message", (event: MessageEvent) => {
  // The origin is necessarily opaque; source identity plus strict payload
  // validation is the authority check for the one sandboxed frame.
  if (event.source !== preview.contentWindow || event.origin !== "null") return;
  const data: unknown = event.data;
  if (kind === "restaurant" && typeof data === "object" && data !== null &&
      "calendar" in data && typeof data.calendar === "string" && data.calendar.length <= 64000 &&
      data.calendar.startsWith("BEGIN:VCALENDAR\r\n")) {
    const dialog = $<HTMLDialogElement>("#calendar");
    if (dialog.open) return;
    const link = $<HTMLAnchorElement>("#calendar a");
    link.href = URL.createObjectURL(new Blob([data.calendar], { type: "text/calendar" }));
    dialog.onclose = () => URL.revokeObjectURL(link.href);
    link.onclick = () => setTimeout(() => dialog.close(), 0);
    dialog.showModal();
    return;
  }
  if (typeof data === "object" && data !== null && "preview" in data) {
    log(`preview: ${String(data.preview)}`, true);
    return;
  }
  if (typeof data === "object" && data !== null && "previewApi" in data && event.ports[0] !== undefined) {
    void forwardPreviewApi(data.previewApi, event.ports[0]);
  }
});

type PreviewApiRequest = Omit<WireRequest, "url"> & { path: string };

function isPreviewApiRequest(value: unknown): value is PreviewApiRequest {
  if (typeof value !== "object" || value === null) return false;
  return (
    "method" in value &&
    typeof value.method === "string" &&
    "path" in value &&
    typeof value.path === "string" &&
    (value.path.startsWith("/api/") || value.path.startsWith("/assets/")) &&
    "headers" in value &&
    Array.isArray(value.headers) &&
    value.headers.every(
      (header) =>
        Array.isArray(header) &&
        header.length === 2 &&
        typeof header[0] === "string" &&
        typeof header[1] === "string",
    ) &&
    (!("body" in value) || value.body === undefined || value.body instanceof Uint8Array)
  );
}

async function forwardPreviewApi(value: unknown, port: MessagePort): Promise<void> {
  try {
    if (!isPreviewApiRequest(value)) throw new Error("invalid /api bridge request");
    if (value.path.startsWith("/assets/"))
      return port.postMessage(await assets.preview(value.method, value.path));
    if (agent === undefined) throw new Error("the user agent is not running");
    const response = await agent.request({
      method: value.method,
      url: `${AGENT_ORIGIN}${value.path}`,
      headers: value.headers,
      ...(value.body === undefined ? {} : { body: value.body }),
    });
    port.postMessage(response);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`/api bridge failed: ${message}`, true);
    port.postMessage({
      status: 502,
      headers: [["content-type", "text/plain; charset=utf-8"]],
      body: encoder.encode(message),
    });
  } finally {
    port.close();
  }
}

// ---------------------------------------------------------------------------
// UI

let selectedPath = ENTRY;

async function refreshFiles() {
  const paths = await listFiles();
  const files = new Map((await assets.list()).map((asset) => [asset.path, asset]));
  fileList.replaceChildren();
  let folder = "";
  for (const path of [...paths, ...files.keys()]) {
    const [, name, ...parts] = path.split("/");
    if (name && folder !== name) {
      folder = name;
      const group = document.createElement("div");
      group.append(createElement(FolderOpen), name);
      fileList.append(group);
    }
    const button = document.createElement("button");
    const asset = files.get(path);
    button.append(createElement(asset ? Download : FileCode), parts.join("/"));
    button.title = asset ? `Download ${path} · ${asset.size} bytes` : path;
    button.dataset.path = path;
    button.ariaCurrent = String(path === selectedPath);
    button.addEventListener("click", () => {
      if (asset) return void withBusy("downloading", async () =>
        download(await assets.read(asset), parts.at(-1)!));
      if (editor?.dirty && !confirm("Discard unsaved changes?")) return;
      void withBusy("opening", () => openFile(path));
    });
    fileList.appendChild(button);
  }
  return paths;
}

async function openFile(path: string): Promise<void> {
  if (!editor) return;
  selectedPath = path;
  editor.open(path, await readFile(path));
  for (const button of fileList.querySelectorAll("button")) {
    button.ariaCurrent = String(button.dataset.path === path);
  }
  status.textContent = path;
}

/** Bundle, render, and report. The status line is what the e2e watches. */
async function rebuild(): Promise<void> {
  const started = performance.now();
  const code = await bundleWorkspace(ENTRY, [], { preview: true });
  const elapsed = Math.round(performance.now() - started);
  renderPreview(code);
  document.body.classList.add("ready");
  $("#loading").textContent = "Updating your app…";
  banner.hidden = true;
  status.textContent = `built in ${elapsed}ms`;
  log(`built ${code.length} bytes in ${elapsed}ms`);
}

function exportedWorker(className: string): string {
  return `export { ${className} } from "./server/agent";

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return env.AGENT.getByName("default").fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};
`;
}

const publicHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>My Durable Object app</title>
</head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>\n`;

async function exportProject(): Promise<void> {
  if (!agentConfig) throw new Error("the user agent is not running");
  const { className: agentClassName, useR2 } = agentConfig;
  const sources = Object.entries(await readProject()).map(([path, text]): ZipEntry => [path.slice(1), text]);
  const app = await build();
  const wrangler = `${JSON.stringify(
    {
      $schema: "node_modules/wrangler/config-schema.json",
      name: `studio-${crypto.randomUUID()}`,
      main: "worker.ts",
      compatibility_date: "2026-08-20",
      compatibility_flags: ["nodejs_compat"],
      durable_objects: {
        bindings: [{ name: "AGENT", class_name: agentClassName }],
      },
      migrations: [{ tag: "v1", new_sqlite_classes: [agentClassName] }],
      ...(useR2 && { r2_buckets: [{ binding: "BUCKET" }] }),
      assets: { directory: "./public", binding: "ASSETS", run_worker_first: true },
    },
    null,
    2,
  )}\n`;
  const readme = `# Exported vibe-platform project

The files under \`server/\` and \`src/\` are the exact workspace sources. \`worker.ts\` routes
\`/api/*\` to the \`${agentClassName}\` Durable Object and everything else to the built assets.

\`pnpm install\`, then \`pnpm exec wrangler deploy --dry-run\`, validates the Worker bundle and asset manifest locally.
It does not create Cloudflare resources, upload anything, or prove production credentials.

Check the generated Worker name in \`wrangler.jsonc\` before running \`pnpm exec wrangler deploy\`.
Setup answers, including any names in source files, may be visible to everyone who opens the app.
Use sample data until you have added access controls. Local database rows are not part of this ZIP.
${useR2 ? `
This app uses \`env.BUCKET\`. On first deploy Wrangler can provision a new R2 bucket.
Cloudflare may charge for storage and operations. Local development objects stay in
your browser and are never exported.
` : ""}`;
  const packageJson = `${JSON.stringify(
    {
      name: "vibe-platform-export",
      private: true,
      type: "module",
      scripts: { deploy: "wrangler deploy", "deploy:dry": "wrangler deploy --dry-run" },
      dependencies: { agents: dependencies.agents },
      devDependencies: { wrangler: "^4.114.0" },
    },
    null,
    2,
  )}\n`;
  const binary = await Promise.all((await assets.snapshot()).map(async ({ path, file }): Promise<ZipEntry> =>
    ["public" + path, new Uint8Array(await file.arrayBuffer())]));
  const bytes = storeZip([
    ...sources,
    ...binary,
    ["worker.ts", exportedWorker(agentClassName)],
    ["public/index.html", publicHtml],
    ["public/app.js", app],
    ["wrangler.jsonc", wrangler],
    ["package.json", packageJson],
    ["README.md", readme],
  ]);
  download(new Blob([bytes], { type: "application/zip" }), "vibe-platform.zip");
  status.textContent = "exported vibe-platform.zip";
  log(`exported ${bytes.length} bytes; server sources unchanged`);
}

function download(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

let busy = true;
const terminal = $<HTMLFormElement>("#terminal");
const output = $<HTMLElement>("#output");
const logsTab = $<HTMLButtonElement>("#logsTab");
const terminalTab = $<HTMLButtonElement>("#terminalTab");
const publish = $<HTMLButtonElement>("#publish");
const share = $<HTMLButtonElement>("#share");
const sharing = $<HTMLDialogElement>("#sharing");
if (kind === "game" && import.meta.env.VITE_GAME_HOST) {
  $<HTMLElement>("#table").hidden = false;
  $<HTMLAnchorElement>("#table a").href = import.meta.env.VITE_GAME_HOST;
}
const link = $<HTMLInputElement>("#link");
const copyLink = $<HTMLButtonElement>("#copyLink");
$<HTMLElement>("#fresh").hidden = kind === "idea" || kind === "fern";
link.value = location.origin + "/?blueprint=" + kind;
share.onclick = () => {
  copyLink.textContent = "Copy blueprint link";
  sharing.showModal();
};
copyLink.onclick = async () => {
  try {
    await navigator.clipboard.writeText(link.value);
    copyLink.textContent = "Copied";
  } catch {
    link.select();
    copyLink.textContent = "Copy the selected link";
  }
};
$<HTMLButtonElement>("#zip").onclick = () => {
  sharing.close();
  exportButton.click();
};

function showLog(logs: boolean) {
  logPane.hidden = !logs;
  terminal.hidden = logs;
  terminalTab.setAttribute("aria-pressed", String(!logs));
  logsTab.setAttribute("aria-pressed", String(logs));
  logPane.scrollTop = logPane.scrollHeight;
}
logsTab.onclick = () => showLog(true);
terminalTab.onclick = () => showLog(false);
$<HTMLButtonElement>("#clear").onclick = () => (terminal.hidden ? logPane : output).replaceChildren();
for (const tab of document.querySelectorAll<HTMLButtonElement>(".switch button")) {
  tab.onclick = () => {
    document.body.dataset.view = tab.dataset.view;
  };
}
async function openEditor() {
  const { createEditor } = await import("./editor");
  const paths = await refreshFiles();
  editor = createEditor(() => saveButton.click());
  await openFile(paths.includes("/src/App.tsx") ? "/src/App.tsx" : ENTRY);
}

const advanced = $<HTMLButtonElement>("#advanced");
function mode(enabled: boolean) {
  document.body.classList.toggle("advanced", enabled);
  advanced.setAttribute("aria-pressed", String(enabled));
  advanced.title = enabled ? "Return to app" : "Show code, terminal and deployment";
}
const address = new URL(location.href);
mode(address.searchParams.has("advanced"));
advanced.onclick = () => {
  const enabled = !document.body.classList.contains("advanced");
  if (!enabled && editor?.dirty) {
    banner.textContent = "Save your changes before closing Advanced.";
    banner.hidden = false;
    return;
  }
  mode(enabled);
  if (enabled && !editor) void withBusy("opening", openEditor);
  if (enabled) address.searchParams.set("advanced", "");
  else address.searchParams.delete("advanced");
  history.replaceState(null, "", address);
};
publish.onclick = () =>
  void withBusy("preparing deployment", () =>
    reviewDeployment(project, agentConfig?.useR2 === true, async () => {
      checkSaved();
      if (!agentConfig) throw new Error("Rebuild the Agent before publishing.");
      return {
        actor: agentConfig.className,
        server: await bundleWorkspace(AGENT_ENTRY, AGENT_IMPORTS),
        app: await build(),
        html: publicHtml,
        assets: await assets.snapshot(),
      };
    }),
  );

function setBusy(value: boolean) {
  busy = value;
  editor?.setBusy(value);
  advanced.disabled = value;
  for (const control of [saveButton, buildButton, exportButton, share, publish, terminal.querySelector("button")!])
    control.disabled = value;
}

async function withBusy(what: string, run: () => Promise<void>): Promise<void> {
  if (busy) return;
  const previous = status.textContent;
  setBusy(true);
  status.textContent = `${what}…`;
  try {
    await run();
    if (status.textContent === `${what}…`) status.textContent = previous;
  } catch (error) {
    status.textContent = what === "saving" && !editor?.dirty ? "Saved · build failed" : `${what} failed`;
    log(`${what} failed: ${error instanceof Error ? error.message : String(error)}`, true);
    showLog(true);
    $("#loading").textContent = "Waiting for a fix";
    banner.textContent = "Couldn’t finish " + what + ". Open Advanced and check Logs, or ask your assistant to fix the issue.";
    banner.hidden = false;
  } finally {
    setBusy(false);
  }
}

async function save(changes: Record<string, string | null>, report?: Report) {
  await doText("PATCH", "/project", JSON.stringify(changes));
  notify({ type: "saved", paths: Object.keys(changes) });
  // A build may fail after SQLite commits. Tell the caller what actually persisted.
  if (report) report.changed = Object.keys(changes);
  if (editor) {
    if (changes[selectedPath] === null) await openFile(ENTRY);
    else if (changes[selectedPath] !== undefined) {
      if (changes[selectedPath] === editor.text) editor.saved();
      else await openFile(selectedPath);
    }
    await refreshFiles();
  }
  document.body.classList.remove("ready");
  // A shared module in src/ can change the Agent's exported bindings too.
  if (!agent || Object.keys(changes).some((path) => path.startsWith("/server/") || agentInputs.has(path))) {
    await restartAgent();
  }
  await rebuild();
}

function checkEditable() {
  if (document.querySelector("dialog[open]:not(#agents)")) throw new Error("Close the open dialog first.");
  if (busy) throw new Error("Workspace busy. Retry when the current operation finishes.");
  checkSaved();
}

function checkSaved() {
  if (editor?.dirty) throw new Error(`Save ${selectedPath} before running a command.`);
}

const help = `Read AGENTS.md for project instructions. Use rg --files, cat, sed and apply_patch. Run from /project.
Write only in src/ and server/. Exit 0 saves both. Use /tmp for scratch files.
project build          rebuild the saved project
project test /api/visits    GET a local Agent endpoint
project logs           show recent runtime output
project inspect        show the selected preview element
Shift + Enter adds a line. ↑ and ↓ recall commands.`;

async function run(input: Script, signal?: AbortSignal): Promise<Report> {
  const report: Report = { stdout: "", stderr: "", exitCode: 0, changed: [] };
  const script = input.script.trim();
  const print = (line: string) => {
    output.append(line + "\n");
    while (output.childNodes.length > 160) output.firstChild?.remove();
    output.scrollTop = output.scrollHeight;
  };
  showLog(false);
  print(`$ ${script.slice(0, 2048)}`);
  const wasBusy = busy;
  const previous = status.textContent;
  try {
    signal?.throwIfAborted();
    checkEditable();
    setBusy(true);
    status.textContent = "Running…";
    if (script === "help") report.stdout = help;
    else if (script === "project logs") {
      report.stdout = Array.from(logPane.children, (row) => row.textContent)
        .join("\n")
        .slice(-64_000);
    } else if (script === "project inspect") {
      report.stdout = JSON.stringify(inspection.selected() ?? null);
    } else if (script === "project build") {
      if (!agent) await restartAgent();
      await rebuild();
      report.stdout = status.textContent;
    } else if (/^project test \/api\/\S+$/.test(script)) {
      if (!agent) throw new Error("Agent is offline");
      const path = script.slice("project test ".length);
      const response = await agent.request({ method: "GET", url: AGENT_ORIGIN + path, headers: [] });
      report.stdout = `${response.status} ${decoder.decode(response.body)}`;
      if (response.status >= 400) report.exitCode = 1;
    } else {
      const files = await readProject();
      const { changes, ...result } = await runShell({ ...input, files, kind }, signal);
      Object.assign(report, result);
      signal?.throwIfAborted();
      if (Object.keys(changes).length) await save(changes, report);
    }
  } catch (error) {
    report.exitCode = 1;
    report.stderr = report.changed.length ? `Saved, but the build failed. ${String(error)}` : String(error);
    log(report.stderr, true);
  } finally {
    if (!wasBusy) {
      if (report.exitCode && report.changed.length) {
        status.textContent = "Saved · build failed";
        $("#loading").textContent = "Waiting for a fix";
        banner.textContent = "Your changes were saved, but the app could not open. Ask your assistant to check project logs.";
        banner.hidden = false;
      }
      if (!report.exitCode && report.changed.length) {
        $<HTMLDialogElement>("#agents").close();
        sessionStorage.removeItem("fern:request:" + project);
      }
      if (status.textContent === "Running…")
        status.textContent = report.exitCode ? "Command failed" : previous;
      setBusy(false);
    }
  }
  if (report.stdout) print(display(report.stdout).trimEnd());
  if (report.stderr) print(display(report.stderr).trimEnd());
  if (report.changed.length) print(`Saved ${report.changed.join(", ")}`);
  if (report.exitCode) print(`Exit ${report.exitCode}`);
  return report;
}

saveButton.onclick = () => {
  if (editor) {
    const changes = { [selectedPath]: editor.text };
    void withBusy("saving", () => save(changes));
  }
};
buildButton.onclick = () =>
  void withBusy("building", async () => {
    checkSaved();
    if (!agent) await restartAgent();
    await rebuild();
  });
exportButton.onclick = () =>
  void withBusy("exporting", async () => {
    checkSaved();
    await exportProject();
  });

async function boot(): Promise<void> {
  setBusy(true);
  await workspace.ready();
  sessionStorage.removeItem(setupKey);
  log(`actor placed; crossOriginIsolated=${String(crossOriginIsolated)}`);
  if (address.searchParams.has("advanced")) await openEditor();
  setBusy(false);
  connectTerminal(run);
  setupAssistant(project);
  setupPairing(assets, run, async (commit) => {
    checkEditable();
    setBusy(true);
    try {
      return await commit();
    } finally {
      setBusy(false);
    }
  });
  const agentStatus = $("#agentStatus");
  void registerWorkspace(run, assets)
    .then((ready) => {
      agentStatus.textContent = ready ? "WebMCP · bash" : "WebMCP unavailable";
    })
    .catch((error) => {
      agentStatus.textContent = "WebMCP unavailable";
      log(String(error), true);
    });
  await withBusy("building", async () => {
    await restartAgent(true);
    await rebuild();
  });
}

void boot().catch((error: unknown) => {
  fail(error instanceof Error ? error.message : String(error));
});
