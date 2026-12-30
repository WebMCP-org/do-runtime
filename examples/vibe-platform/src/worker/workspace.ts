/**
 * The Durable Object. One actor, one SQLite database, one HTTP front door.
 *
 * Nothing in this file knows that it is running in a browser. It imports
 * `DurableObject` from `cloudflare:workers` (aliased in `vite.config.ts` to the
 * runtime's own copy of that module), it uses SQLite for source files and
 * asset metadata, and it answers `fetch()`. The same class would run on
 * Cloudflare unchanged.
 *
 * What the runtime is doing underneath, and why the code below is allowed to be
 * this naive:
 *
 * - **The constructor runs under boot semantics.** The input gate is held for
 *   its synchronous slice, so the `CREATE TABLE` and the first-boot seed below
 *   cannot interleave with a request. No "is the schema ready yet" flag, no
 *   promise to await before serving.
 *
 * - **`fetch()` runs under the input gate.** One event at a time, for this actor,
 *   across every caller — so the batch below reads its body and writes the row
 *   as one uninterrupted event, with no lock and no `blockConcurrencyWhile`.
 *   (A *sequence* of requests from the page is not one event. The gate
 *   serialises events, not conversations; a transaction spanning several
 *   requests would still be the caller's problem, as it is on Cloudflare.)
 *
 * - **Writes ride the implicit transaction.** Every `sql.exec` in one event
 *   joins one transaction that commits at the end of the event, and the output
 *   gate holds the `Response` until that commit is durable. A reply that says
 *   "saved" therefore cannot outrun the bytes hitting OPFS.
 */

import { DurableObject } from "cloudflare:workers";
import { upload } from "../../../artifact/src/contract";
import { assetIndex } from "./asset-index";
import agent from "../../starter/server/agent.ts?raw";
import entry from "../../starter/src/main.tsx?raw";
import app from "../../starter/src/App.tsx?raw";
import plant from "../../starter/src/plant.ts?raw";

import { templates, templateFor } from "../templates";
import boardAgent from "../../starter/board/agent.ts?raw";
import boardApp from "../../starter/board/App.tsx?raw";
import ideaAgent from "../../starter/idea-agent.ts?raw";
import idea from "../../starter/idea.tsx?raw";
import style from "../../starter/style.css?raw";

// Blueprint folders mirror the editable project. Each guide stays outside
// the project and is mounted by the shell.
const sources = import.meta.glob<string>("../../starter/*/{src,server}/**/*.{ts,tsx,css}", {
  query: "?raw",
  import: "default",
  eager: true,
});

function starter({ project, setup }: WorkspaceEnv): Record<string, string> {
  const kind = templateFor(project);
  if (kind === "fern") {
    return {
      "/server/agent.ts": agent,
      "/src/main.tsx": entry,
      "/src/App.tsx": app,
      "/src/plant.ts": plant,
    };
  }
  const common = { "/src/main.tsx": entry, "/src/style.css": style };
  if (kind === "idea") return { ...common, "/src/App.tsx": idea, "/server/agent.ts": ideaAgent };
  // Never splice form input directly into executable source.
  const config = { ...templates[kind], ...(setup ? JSON.parse(setup) : {}) };
  const settings = JSON.stringify(config, null, 2);
  if (kind === "restaurant" || kind === "game") {
    if (!setup)
      throw new Error("This app lives in a different browser. Start a fresh copy from Blueprints.");
    const prefix = `../../starter/${kind}`;
    const files: Record<string, string> = { "/src/main.tsx": entry };
    for (const [path, content] of Object.entries(sources)) {
      if (path.startsWith(prefix + "/")) files[path.slice(prefix.length)] = content;
    }
    files["/server/config.ts"] = `export const config = ${settings};\n`;
    return files;
  }
  return {
    ...common,
    "/src/App.tsx": boardApp,
    "/server/agent.ts": boardAgent,
    "/server/config.ts": `export const board = ${settings};\n`,
  };
}

export type WorkspaceEnv = { project: string; setup: string | null };

type FileRow = { path: string; content: string };

export class Workspace extends DurableObject<WorkspaceEnv> {
  readonly #index;

  constructor(ctx: DurableObjectState, env: WorkspaceEnv) {
    super(ctx, env);

    // Synchronous SQLite, in a browser, inside a constructor. This is the whole
    // point of the port: `sql.exec` returns rows, it does not return a promise.
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, content TEXT NOT NULL)",
    );
    this.#index = assetIndex(ctx.storage);

    // First boot only: an empty workspace gets the starter app. On every later
    // boot — including the one after a page reload, which is a fresh worker over
    // the same OPFS files — the table already has rows and this does nothing.
    const [row] = this.ctx.storage.sql.exec<{ n: number }>("SELECT count(*) AS n FROM files").toArray();
    if (row?.n === 0) {
      this.ctx.storage.transactionSync(() => {
        for (const [path, content] of Object.entries(starter(env))) this.#save(path, content);
      });
    }
  }

  /**
   * The actor's front door, as a real Durable Object fetch handler.
   *
   *   GET    /files          -> ["/src/App.tsx", …]
   *   GET    /file?path=…    -> the file's text
   *   GET    /project        -> text snapshot for one terminal session
   *   PATCH  /project        -> commit changed files together
   *   GET    /assets         -> current metadata, optionally by path or operation
   *   POST   /assets         -> commit a staged upload at its expected revision
   *   DELETE /assets         -> remove the specified active upload
   *
   * The page reaches this through one Cap'n Web call per request (see
   * `host.worker.ts`), so every line below runs inside one gated event.
   */
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/assets") return this.#assets(request, url.searchParams);

    if (url.pathname === "/files") {
      if (request.method !== "GET") return refuse(405, "GET only");
      const paths = this.ctx.storage.sql
        .exec<Pick<FileRow, "path">>("SELECT path FROM files ORDER BY path")
        .toArray()
        .map((row) => row.path);
      return new Response(JSON.stringify(paths), {
        headers: { "content-type": "application/json" },
      });
    }

    if (url.pathname === "/file") {
      const path = url.searchParams.get("path");
      if (path === null) return refuse(400, "missing ?path=");

      if (request.method !== "GET") return refuse(405, "GET only");
      const [row] = this.ctx.storage.sql
        .exec<Pick<FileRow, "content">>("SELECT content FROM files WHERE path = ?", path)
        .toArray();
      if (!row) return refuse(404, `no such file: ${path}`);
      return new Response(row.content);
    }

    if (url.pathname === "/project") {
      if (request.method === "GET") {
        const rows = this.ctx.storage.sql.exec<FileRow>("SELECT path, content FROM files");
        return Response.json(
          Object.fromEntries(rows.toArray().map(({ path, content }) => [path, content])),
        );
      }
      if (request.method !== "PATCH") return refuse(405, "GET or PATCH only");

      // The host gates the body read. Validate the whole edit before touching SQLite.
      const changes = await request.json<Record<string, string | null>>();
      for (const [path, text] of Object.entries(changes)) {
        if (
          !/^\/(src|server)\//.test(path) ||
          path.includes("\\") ||
          path
            .slice(1)
            .split("/")
            .some((part) => !part || part === "." || part === "..")
        )
          return refuse(400, `Project files belong in src/ or server/: ${path}`);
        if (text === null && ["/src/main.tsx", "/server/agent.ts"].includes(path))
          return refuse(400, `Cannot remove entry point ${path}`);
        if (text !== null && typeof text !== "string") return refuse(400, "Expected source text");
      }
      this.ctx.storage.transactionSync(() => {
        for (const [path, text] of Object.entries(changes)) {
          if (text === null) this.ctx.storage.sql.exec("DELETE FROM files WHERE path = ?", path);
          else this.#save(path, text);
        }
      });
      return new Response(null, { status: 204 });
    }

    return refuse(404, `no route for ${url.pathname}`);
  }

  async #assets(request: Request, query: URLSearchParams) {
    const operation = query.get("operation");
    if (request.method === "GET") {
      const path = query.get("path");
      if (operation !== null) return Response.json(this.#index.receipt(operation) ?? null);
      if (path !== null) return Response.json(this.#index.current(path) ?? null);
      return Response.json(this.#index.list());
    }
    if (request.method === "DELETE") {
      return operation && this.#index.remove(operation)
        ? new Response(null, { status: 204 })
        : refuse(409, "Stale asset revision");
    }
    if (request.method !== "POST") return refuse(405, "GET, POST or DELETE only");
    const input = upload.safeParse(await request.json());
    if (!input.success) return refuse(400, "Invalid upload");
    const asset = this.#index.commit(input.data);
    return asset ? Response.json(asset) : refuse(409, "Stale asset revision");
  }

  /** Upsert. Called from the constructor's boot slice and from `PATCH /project`. */
  #save(path: string, content: string): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO files (path, content) VALUES (?, ?) " +
        "ON CONFLICT(path) DO UPDATE SET content = excluded.content",
      path,
      content,
    );
  }
}

function refuse(status: number, message: string): Response {
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}
