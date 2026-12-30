import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { OpfsBucket, type ObjectBucket } from "@mcp-b/do-runtime/backends/opfs-bucket";
import {
  createActorContainer,
  DEFAULT_ALARM_OUTLET,
  gateObjectBucket,
  gateRequestBody,
  installActorScope,
  newRpcSession,
  noFacets,
  platformTimer,
  type ActorContainer,
  type ActorEntry,
} from "@mcp-b/do-runtime";
import {
  installSqliteWasmHost,
  SqliteWasmActorStorage,
  type SqliteWasmHost,
} from "@mcp-b/do-runtime/backends/sqlite-wasm";
import * as cloudflareWorkers from "cloudflare:workers";
import { DurableObject, RpcTarget } from "cloudflare:workers";
import * as agents from "agents";
import {
  AGENTS_GLOBAL,
  CLOUDFLARE_WORKERS_GLOBAL,
  type AgentBoot,
  type AgentConfig,
  type AgentRpc,
  projectSuffix,
  type PageRpc,
  type WireRequest,
  type WireResponse,
} from "../wire";

// Stable forever: changing either value orphans the authored actor's data.
const UNIQUE_KEY = "do-runtime-example-vibe-user-agent";
const POOL_NAME = "vibe-user-agent";
const STORAGE_PREFIX = "/agent";
const ACTOR_ID = "default";
const suffix = projectSuffix((self as DedicatedWorkerGlobalScope).name);

Object.defineProperty(globalThis, CLOUDFLARE_WORKERS_GLOBAL, { value: cloudflareWorkers });
Object.defineProperty(globalThis, AGENTS_GLOBAL, { value: agents });

type ReleasableSqliteWasmHost = SqliteWasmHost & {
  pool: SqliteWasmHost["pool"] & { pauseVfs(): unknown };
};

async function installPool(): Promise<ReleasableSqliteWasmHost> {
  Object.defineProperty(globalThis, "sqlite3ApiConfig", {
    configurable: true,
    value: { disable: { vfs: { opfs: true, "opfs-wl": true } } },
  });
  const sqlite3 = await sqlite3InitModule();
  try {
    // Waits up to 10 s for a terminated predecessor to release the pool.
    return await installSqliteWasmHost(sqlite3, {
      name: POOL_NAME + suffix,
      clearOnInit: false,
      initialCapacity: 8,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "NoModificationAllowedError") {
      throw new Error("The user agent's storage stayed locked.", { cause: error });
    }
    throw error;
  }
}

type AuthoredActor = {
  fetch(request: Request): Promise<Response> | Response;
};

type AuthoredEnv = { BUCKET?: ObjectBucket };
type AuthoredActorConstructor = new (ctx: DurableObjectState, env: AuthoredEnv) => object;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAuthoredActorClass(value: unknown): value is AuthoredActorConstructor {
  return (
    typeof value === "function" &&
    (value.prototype instanceof DurableObject || value.prototype instanceof agents.Agent)
  );
}

function isAuthoredActor(value: object): value is AuthoredActor {
  return "fetch" in value && typeof value.fetch === "function";
}

let live:
  | {
      container: ActorContainer;
      entry: ActorEntry<AuthoredActor>;
      config: AgentConfig;
      storage: SqliteWasmActorStorage;
    }
  | undefined;
let scopeContainer: ActorContainer | undefined;
let placing: Promise<NonNullable<typeof live>> | undefined;
let authoredSource = "";
let scopeInstalled = false;
let shuttingDown = false;
let pooled: Promise<ReleasableSqliteWasmHost> | undefined;
const requests = new Set<Promise<WireResponse>>();

function installScope(): void {
  if (scopeInstalled) return;
  scopeInstalled = true;
  const resolve = () => {
    if (scopeContainer === undefined) {
      throw new Error("The user agent reached an actor-scoped API without a live container.");
    }
    return scopeContainer.globals;
  };
  installActorScope(globalThis, resolve);
}

async function evaluateActor(): Promise<{
  ActorClass: AuthoredActorConstructor;
  className: string;
  exports: Record<string, unknown>;
}> {
  const url = URL.createObjectURL(new Blob([authoredSource], { type: "text/javascript" }));
  let imported: unknown;
  try {
    imported = await import(/* @vite-ignore */ url);
  } finally {
    URL.revokeObjectURL(url);
  }
  if (!isRecord(imported)) throw new Error("The authored bundle did not export a module record.");
  const module = imported.default;
  if (!isRecord(module)) {
    throw new Error("The authored bundle did not export a module record.");
  }

  // The SDK's aliased Workers module can have a different class identity from
  // the host's copy, so either public base is an authored actor.
  const classes = Object.entries(module).filter(
    (entry): entry is [string, AuthoredActorConstructor] => isAuthoredActorClass(entry[1]),
  );
  if (classes.length !== 1) {
    throw new Error(
      `server/agent.ts must export exactly one DurableObject or Agent class; found ${classes.length}.`,
    );
  }
  const match = classes[0];
  if (match === undefined) throw new Error("server/agent.ts exports no DurableObject class.");
  const [className, ActorClass] = match;
  if (className === "default" || !/^[$A-Z_a-z][$\w]*$/.test(className)) {
    throw new Error("The DurableObject class must use a named JavaScript export for Wrangler.");
  }
  return {
    ActorClass,
    className,
    exports: module,
  };
}

async function place(): Promise<NonNullable<typeof live>> {
  pooled ??= installPool();
  const host = await pooled;
  installScope();
  const evaluated = await evaluateActor();
  const useR2 = evaluated.exports.useR2 === true;
  const env: AuthoredEnv = {};
  if (useR2) {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle(".rook-bucket" + suffix, { create: true });
    env.BUCKET = await OpfsBucket.openExclusive(directory);
  }
  const storage = new SqliteWasmActorStorage(host, STORAGE_PREFIX);
  const container = await createActorContainer({
    id: ACTOR_ID,
    uniqueKey: UNIQUE_KEY,
    exports: evaluated.exports,
    env,
    ports: {
      sql: storage,
      alarms: DEFAULT_ALARM_OUTLET,
      facets: noFacets,
      timer: platformTimer,
    },
  });
  if (env.BUCKET) env.BUCKET = gateObjectBucket(container, env.BUCKET);
  scopeContainer = container;
  void container.onBroken.catch((error: unknown) => {
    if (scopeContainer === container) scopeContainer = undefined;
    if (live?.container === container) live = undefined;
    storage.close();
    report(`the user agent broke: ${describe(error)}`, true);
  });
  let instance: AuthoredActor;
  try {
    const candidate = await container.start((ctx) => new evaluated.ActorClass(ctx, env));
    if (!isAuthoredActor(candidate)) {
      throw new Error(`${evaluated.className} has no fetch() handler.`);
    }
    instance = candidate;
  } catch (error) {
    if (scopeContainer === container) scopeContainer = undefined;
    storage.close();
    report("failed agent storage released", false);
    throw error;
  }
  live = {
    container,
    entry: container.entry(instance),
    config: { className: evaluated.className, useR2 },
    storage,
  };
  return live;
}

async function placed(): Promise<NonNullable<typeof live>> {
  if (shuttingDown) throw new Error("The user agent is shutting down.");
  if (live !== undefined) return live;
  placing ??= place().finally(() => {
    placing = undefined;
  });
  return await placing;
}

class AgentTarget extends RpcTarget implements AgentRpc {
  async ready(): Promise<AgentConfig> {
    try {
      return (await placed()).config;
    } catch (error) {
      report(`agent failed: ${describe(error)}`, true);
      throw error;
    }
  }

  async request(wire: WireRequest): Promise<WireResponse> {
    const pending = (async (): Promise<WireResponse> => {
      const { container, entry } = await placed();
      const request = new Request(wire.url, {
        method: wire.method,
        headers: wire.headers,
        ...(wire.body === undefined ? {} : { body: wire.body.slice() }),
      });
      const response = await entry.fetch(gateRequestBody(container, request));
      return {
        status: response.status,
        headers: [...response.headers.entries()],
        body: new Uint8Array(await response.arrayBuffer()),
      };
    })();
    requests.add(pending);
    try {
      return await pending;
    } finally {
      requests.delete(pending);
    }
  }

  async dispose(): Promise<void> {
    shuttingDown = true;
    await Promise.allSettled(requests);
    const current = live;
    live = undefined;
    scopeContainer = undefined;
    current?.storage.close();
    (await pooled)?.pool.pauseVfs();
  }
}

let peer: ReturnType<typeof newRpcSession<PageRpc>> | undefined;

function report(line: string, isError: boolean): void {
  if (peer === undefined) return;
  Promise.resolve(peer.log(line, isError)).catch(() => {});
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAgentBoot(value: unknown): value is AgentBoot {
  return (
    isRecord(value) &&
    "port" in value &&
    value.port instanceof MessagePort &&
    "source" in value &&
    typeof value.source === "string"
  );
}

self.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (peer !== undefined) throw new Error("This user-agent worker was booted twice.");
  if (!isAgentBoot(event.data)) throw new TypeError("Invalid user-agent worker boot message.");
  authoredSource = event.data.source;
  peer = newRpcSession<PageRpc>(event.data.port, new AgentTarget());
});
