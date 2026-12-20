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
import { connectTerminal, runShell, type Report } from "./terminal";
import type { Script, Source } from "./worker/terminal";
import { registerWorkspace } from "./WebMCP";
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
const has3D = kind === "game" || kind === "arcade" || kind === "bay";
if (kind === "flash") $<HTMLAnchorElement>(".home-link").href = "/?flash";
if (kind === "bay") $<HTMLAnchorElement>(".home-link").href = "/?bay";
if (kind === "arcade") $<HTMLAnchorElement>(".home-link").href = "/?arcade";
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

async function bundleWorkspace(entry: string, external: string[], iifeName?: string): Promise<string> {
  // Resolve modules and Tailwind classes from the same snapshot.
  const files = await readProject();
  const modules = new Map<string, string>();
  if (entry === ENTRY) {
    for (const [name, text] of Object.entries(__PREVIEW_MODULES__))
      modules.set(`/deps/${name}.cjs`, text);
    if (has3D) {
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
          for (const extension of RESOLVE_EXTENSIONS) {
            if (Object.hasOwn(files, absolute + extension)) return absolute + extension;
          }
          throw new Error(`cannot resolve ${source} from ${importer ?? "the entry"}`);
        },
        load: (id: string) => modules.get(id) ?? files[id],
      },
    ],
  });
  try {
    const { output } = await bundle.generate(
      iifeName === undefined
        ? { format: "esm", minify: entry === ENTRY && has3D }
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
    if (entry === ENTRY && files["/src/style.css"]) {
      const { stylesheet } = await import("./styles");
      let art = "";
      if (kind === "bay") art = (await import("../bay/art.css?inline")).default;
      if (kind === "flash") art = (await import("../flash/font.css?inline")).default;
      const css = await stylesheet(files["/src/style.css"], Object.entries(files)
        .filter(([path]) => /\.[jt]sx?$/.test(path)).map(([, text]) => text));
      return `document.head.appendChild(document.createElement("style")).textContent = ${JSON.stringify(art + css)};\n${first.code}`;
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
let agentClassName: string | undefined;

async function stopAgent(): Promise<void> {
  const currentWorker = agentWorker;
  const currentAgent = agent;
  agentWorker = undefined;
  agent = undefined;
  agentClassName = undefined;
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
  const source = await bundleWorkspace(AGENT_ENTRY, AGENT_IMPORTS, AGENT_MODULE);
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
    const className = await nextAgent.ready();
    agentWorker = nextWorker;
    agent = nextAgent;
    agentClassName = className;
    log(initial ? `user agent placed: ${className}` : "agent restarted; storage intact");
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

  // The opaque preview gets one capability: /api/* requests. A transferred
  // MessagePort is the reply channel for exactly one request.
  const nativeFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const raw = input instanceof Request ? input.url : String(input);
    const path = raw.startsWith("/api/")
      ? raw
      : (() => {
          try {
            const url = new URL(raw);
            return url.hostname === "preview.invalid" && url.pathname.startsWith("/api/")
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
    value.path.startsWith("/api/") &&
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
  fileList.replaceChildren();
  let folder = "";
  for (const path of paths) {
    const [, name, ...parts] = path.split("/");
    if (name && folder !== name) {
      folder = name;
      const group = document.createElement("div");
      group.append(createElement(FolderOpen), name);
      fileList.append(group);
    }
    const button = document.createElement("button");
    button.append(createElement(FileCode), parts.join("/"));
    button.title = path;
    button.dataset.path = path;
    button.ariaCurrent = String(path === selectedPath);
    button.addEventListener("click", () => {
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
  const code = await build();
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
  if (agentClassName === undefined) throw new Error("the user agent is not running");
  const sources = Object.entries(await readProject()).map(([path, text]): ZipEntry => [path.slice(1), text]);
  const app = await build();
  const bay = kind === "bay";
  const flash = kind === "flash";
  const router = flash ? (await import("../flash/router.ts?raw")).default
    : bay ? (await import("../bay/router.ts?raw")).default : undefined;
  const worker = router
    ? `export { ${agentClassName} } from "./server/agent";\n${router}`
    : exportedWorker(agentClassName);
  const wrangler = `${JSON.stringify(
    {
      $schema: "node_modules/wrangler/config-schema.json",
      name: `studio-${crypto.randomUUID()}`,
      main: "worker.ts",
      ratelimits: flash
        ? [{ name: "LIMIT", namespace_id: "724025", simple: { limit: 240, period: 60 } }]
        : bay
          ? [{ name: "LIMIT", namespace_id: "724021", simple: { limit: 120, period: 60 } }]
          : undefined,
      compatibility_date: "2026-08-20",
      compatibility_flags: ["nodejs_compat"],
      durable_objects: {
        bindings: [{ name: "AGENT", class_name: agentClassName }],
      },
      migrations: [{ tag: "v1", new_sqlite_classes: [agentClassName] }],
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
`;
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
  const bytes = storeZip([
    ...sources,
    ["worker.ts", worker],
    ["public/index.html", router ? publicHtml.replace("<body>", `<body data-${kind}>`) : publicHtml],
    ["public/app.js", app],
    ["wrangler.jsonc", wrangler],
    ["package.json", packageJson],
    ["README.md", readme],
  ]);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "vibe-platform.zip";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  status.textContent = "exported vibe-platform.zip";
  log(`exported ${bytes.length} bytes; server sources unchanged`);
}

let busy = true;
const terminal = $<HTMLFormElement>("#terminal");
const output = $<HTMLElement>("#output");
const logsTab = $<HTMLButtonElement>("#logsTab");
const terminalTab = $<HTMLButtonElement>("#terminalTab");
const publish = $<HTMLButtonElement>("#publish");
// The generic publisher has one actor. Blip needs the per-room router in the project ZIP.
if (kind === "flash") publish.hidden = true;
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
share.onclick = async () => {
  copyLink.textContent = "Copy blueprint link";
  if (kind === "arcade") {
    const { savedCourse, linkFor } = await import("../arcade/course-link");
    const course = savedCourse((await readProject())["/server/config.ts"]);
    const shared = import.meta.env.VITE_ARCADE === "1";
    $("#fresh h3").textContent = course ? (shared ? "Challenge a friend" : "Share a course") : "Send a blueprint";
    $("#fresh p").textContent = course
      ? "Shares the saved title, tip, paint, speed and track with anyone who has the link. Code and local scores stay here." + (shared ? " Open it to race for a shared best score." : "")
      : "Custom code requires a project download. This link opens the original arcade.";
    link.value = course ? linkFor(course, shared) : location.origin + "/?arcade";
    copyLink.textContent = shared && course ? "Copy challenge link" : "Copy link";
  }
  if (kind === "flash") {
    const { roomLink } = await import("../flash/links");
    const shared = import.meta.env.VITE_BLIP === "1" && roomLink((await readProject())["/server/config.ts"]);
    $("#fresh h3").textContent = shared ? "Play a friend" : "Send a blueprint";
    $("#fresh p").textContent = shared
      ? "Open the link first to take a seat. The title, score goal and purple rule travel with it. Download the project to host other code changes."
      : "This opens the original game. Download the project to host your changes.";
    link.value = shared || location.origin + "/?flash";
    const play = $<HTMLAnchorElement>("#openGame");
    play.hidden = !shared;
    play.href = link.value;
    copyLink.textContent = shared ? "Copy game link" : "Copy link";
  }
  if (kind === "bay") {
    const { tableLink } = await import("../bay/links");
    const table = import.meta.env.VITE_BAY === "1" && tableLink((await readProject())["/server/config.ts"]);
    $("#fresh h3").textContent = table ? "Host a live table" : "Send a blueprint";
    $("#fresh p").textContent = table
      ? "Open this link first to host. Anyone with the link can join before play starts, or watch later. Only your saved name, beacon goal and round limit travel with it. For code changes, download the project."
      : "This link opens the original game. Download your project to share custom code.";
    link.value = table || location.origin + "/?bay";
    copyLink.textContent = table ? "Copy table link" : "Copy link";
  }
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
    reviewDeployment(project, async () => {
      checkSaved();
      if (!agentClassName) throw new Error("Rebuild the Agent before publishing.");
      return {
        actor: agentClassName,
        server: await bundleWorkspace(AGENT_ENTRY, AGENT_IMPORTS),
        app: await build(),
        html: publicHtml,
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
  const affectsAgent = (path: string) =>
    path.startsWith("/server/") || ((kind === "bay" || kind === "flash") && path === "/src/rules.ts");
  if (!agent || Object.keys(changes).some(affectsAgent)) await restartAgent();
  await rebuild();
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
    if (document.querySelector("dialog[open]:not(#agents)")) throw new Error("Close the open dialog first.");
    if (wasBusy) throw new Error("Workspace busy. Retry when the current operation finishes.");
    checkSaved();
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
      report.stdout = `${response.status} ${decoder.decode(response.body).slice(0, 64000)}`;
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
  if (report.stdout) print(report.stdout.trimEnd());
  if (report.stderr) print(report.stderr.trimEnd());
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
  const agentStatus = $("#agentStatus");
  void registerWorkspace(run)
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
