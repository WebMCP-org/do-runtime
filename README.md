# do-runtime

![A local Agent running in an open browser-extension popup](docs/assets/extension-agent-runtime.svg)

Cloudflare Durable Objects and Agents SDK code, running locally inside Chrome
extensions and browser tabs.

```ts
import { Agent, callable } from "agents";

export class Counter extends Agent<Cloudflare.Env, { count: number }> {
  initialState = { count: 0 };

  @callable()
  increment() {
    this.setState({ count: this.state.count + 1 });
  }

  @callable()
  async armWake() {
    await this.schedule(5, "scheduledIncrement");
  }

  scheduledIncrement() {
    this.setState({ count: this.state.count + 1 });
  }
}
```

The [Chrome MV3 example](examples/extension/README.md) runs this ordinary Agent
inside a module Worker. `setState()` persists to SQLite on OPFS; SDK calls and
state sync cross a `MessagePort`-backed WebSocket; `schedule()` stores the task
and projects its wake through `chrome.alarms`. Its end-to-end test destroys the
offscreen host before the alarm fires, then proves Chrome rebuilds the runtime
and calls `scheduledIncrement()` against the same state. Cloudflare runs the
same Agent source inside workerd.

[![CI](https://img.shields.io/github/actions/workflow/status/WebMCP-org/do-runtime/ci.yml?branch=main)](https://github.com/WebMCP-org/do-runtime/actions)
[![License: FSL 1.1 MIT](https://img.shields.io/badge/license-FSL--1.1--MIT-orange.svg)](LICENSE)

## The problem

An `Agent` or `DurableObject` class is TypeScript, but its safety comes from the
host around it. [Workerd](https://github.com/cloudflare/workerd) gives every named
object a private SQLite database, gates storage access and event continuations,
holds replies until their writes commit, delivers alarms, routes object-to-object
calls, and restores hibernatable WebSockets. Cloudflare's Agents SDK relies on
those rules.

A browser has the raw components needed to build that host: dedicated workers,
WebAssembly, OPFS, and `MessagePort`. It does not assemble them into a Durable
Object runtime. A storage adapter alone would leave concurrency, commit ordering,
wake-up, and lifecycle behavior undefined. Those differences surface when two
requests overlap, Chrome evicts an extension context, or a reply races the write
it reports.

`do-runtime` supplies that missing host. It ports the relevant Durable Object
behavior from workerd to TypeScript, runs each root actor in a Web Worker, stores
its SQLite database in OPFS, and carries capabilities between workers with
[Cap'n Web](https://github.com/cloudflare/capnweb). Supported `Agent` and
`DurableObject` classes can execute on-device and deploy to Cloudflare from the
same source. A `node:sqlite` backend provides a second local host and a fast test
lane.

The repository contains the runtime and the proofs needed to use it as an
execution target:

| Area                                                          | What it contains                                                                                                                                                      |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@mcp-b/do-runtime`](src/)                                   | Input and output gates, implicit transactions, Durable Object storage APIs, facets, alarms, hibernatable WebSockets, Worker Loader, and `cloudflare:workers`.         |
| [`vendor/agents/`](vendor/agents/README.md)                   | Rook's Agents SDK fork. It consumes the runtime; the runtime package does not import the SDK.                                                                         |
| [`conformance/`](conformance/)                                | One behavioral suite run against real workerd, the Node host, and the browser host in Chromium.                                                                       |
| [`examples/extension/`](examples/extension/README.md)         | A Chrome MV3 host with an offscreen supervisor, local Agents SDK actors and sub-agents, OPFS persistence, durable alarms, hibernatable sockets, and restart recovery. |
| [`examples/vibe-platform/`](examples/vibe-platform/README.md) | DO Studio edits a React app and Agent in one tab via CodeMirror, a terminal or WebMCP.                                                      |

This work was extracted from Rook, SigVelo's AI agent for Chrome. Cloudflare,
Workers, Durable Objects, and workerd are Cloudflare's; this is an independent
port and is not affiliated with or endorsed by Cloudflare.

## Contents

- [The browser runtime](#the-browser-runtime)
- [Run it in a browser](#run-it-in-a-browser)
- [Durable Object semantics](#durable-object-semantics)
- [Minimal host](#minimal-host)
- [Hosting an actor](#hosting-an-actor)
- [OpenTelemetry](#opentelemetry)
- [Storage, alarms, facets, I/O](#storage)
- [Migrations](#migrations)
- [What is not supported, and stability](#what-is-not-supported)
- [Package layout](#package-layout)
- [Tests](#tests)
- [Development](#development)
- [Acknowledgements and license](#acknowledgements)

## The browser runtime

Workerd tracks each actor's I/O context inside a Worker isolate;
[multiple actors can share that isolate](https://developers.cloudflare.com/durable-objects/reference/in-memory-state/).
The reference browser host places one root actor in each Web Worker so its
ambient timers, `fetch`, and `scheduler` resolve to that root.
The page, or an extension's offscreen document, supervises placement and owns no
actor storage.

```mermaid
flowchart TB
  subgraph page["Page or offscreen document / supervisor"]
    S["spawns workers; actor registry; routes actor calls; owns alarm delivery"]
  end

  subgraph wa["Web Worker / actor alice"]
    direction TB
    Ca["Agent or DurableObject<br/>inside ActorContainer<br/>input gate; output gate; globals"]
    Fa["facet containers<br/>(own gates and database, same realm)"]
    Pa[("sqlite-wasm<br/>OPFS SAH pool")]
    Ca --- Fa
    Ca --> Pa
    Fa --> Pa
  end

  subgraph wb["Web Worker / actor bob"]
    direction TB
    Cb["Agent or DurableObject<br/>inside ActorContainer"]
    Pb[("sqlite-wasm<br/>OPFS SAH pool")]
    Cb --> Pb
  end

  subgraph wal["Web Worker / alarms"]
    direction TB
    A["AlarmScheduler<br/>_cf_ALARM; retries; backoff"]
    PA[("sqlite-wasm<br/>OPFS SAH pool")]
    A --> PA
  end

  S <-- "MessagePort + Cap'n Web" --> Ca
  S <-- "MessagePort + Cap'n Web" --> Cb
  S <-- "MessagePort + Cap'n Web" --> A
```

Why it is shaped this way:

- OPFS synchronous access handles exist only inside a dedicated worker, so the
  supervisor creates workers, keeps the registry, and routes calls between them.
- Each root gets its own worker. `installActorScope()` can therefore install the
  actor's gated timers, `fetch`, `crypto`, and `scheduler` as unambiguous ambient
  globals for application and SDK code.
- Facets stay in their parent's worker, matching workerd's isolate layout. Each
  facet still has its own container, gates, and database prefix.
- The reference host gives its alarm scheduler a separate worker because the
  scheduler has durable SQLite state of its own. A single-root host can colocate
  it with the actor worker, as the MV3 example does. Either layout can place a
  sleeping actor when a stored alarm becomes due.
- Each cross-worker call is a capability-based RPC session over a transferred
  `MessagePort`. The proxy exposed by `container.entry(instance)` turns each call
  into one gated actor event.

`conformance/browser/` is that picture, runnable: [`host.ts`](conformance/browser/host.ts) is the page, [`actor.worker.ts`](conformance/browser/actor.worker.ts) is a worker hosting one actor tree over OPFS, [`alarms.worker.ts`](conformance/browser/alarms.worker.ts) is the scheduler, and [`protocol.ts`](conformance/browser/protocol.ts) is the three RPC surfaces between them.

## Run it in a browser

The Chrome MV3 extension is the primary reference host. From a fresh checkout:

```bash
pnpm sdk:setup
pnpm install
pnpm exec playwright install chromium
pnpm --filter do-runtime-example-extension e2e
```

| Example                                                    | Browser shape                                                            | What the test proves                                                                                                                                                                                         |
| ---------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Chrome MV3 extension](examples/extension/README.md)       | Service worker -> offscreen document -> actor Worker -> sqlite-wasm/OPFS | An Agents SDK root and its sub-agents retain state across host teardown; alarms wake an evicted host; hibernatable sockets, state sync, callable RPC, queues, MCP, and email routing use the real SDK paths. |
| [In-tab coding platform](examples/vibe-platform/README.md) | Page -> workspace Worker and authored-Agent Worker -> sqlite-wasm/OPFS   | A user-authored Agent runs against durable local state, survives code replacement, and exports from the browser as the same source in a Wrangler project.                                                    |

Run both browser end-to-end suites with `pnpm test:examples`.

[Open Fern](https://do-runtime-fern.alexmnahas.workers.dev/) to build a restaurant schedule, play a shared game or
describe an app to your assistant. **Advanced** opens the editor and terminal.
[DO Studio](https://do-runtime-studio.alexmnahas.workers.dev/) hosts the original guestbook.
[The example guide](examples/vibe-platform/README.md) covers WebMCP, OPFS persistence,
Wrangler export and optional deployment through Cloudflare OAuth.

![DO Studio with a React component, terminal and SQLite-backed guestbook running in the same browser tab](docs/assets/browser-agent-runtime.png)

Start it at `http://localhost:5173` with
`pnpm --filter do-runtime-example-vibe-platform dev`.

### MV3 quickstart

The [Chrome MV3 example](examples/extension/README.md) splits its host across
three runtime contexts and a build. Each one imports only the subpaths it needs:

| Context            | Example file                 | Imports from `@mcp-b/do-runtime`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------ | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Service worker     | `src/background.ts`          | `/browser/offscreen-document` (`OffscreenDocumentCoordinator`) and `/browser/alarm-coordinator` (`BrowserAlarmCoordinator`, `parseBrowserAlarmProjection`, `parseBrowserAlarmTransportJournal`).                                                                                                                                                                                                                                                                                                                                                                                                |
| Offscreen document | `src/offscreen/offscreen.ts` | `/browser/worker-supervisor` (`BrowserWorkerSupervisor`) owns worker placement, Cap'n Web sessions, readiness and retained client transports; `/browser/message-port-websocket` supplies client sockets.                                                                                                                                                                                                                                                                                                                                                                                        |
| Actor Worker       | `src/worker/actor.worker.ts` | The root (`createActorContainer`, `installActorScope`, `AlarmScheduler`, `newRpcSession`, `platformTimer`, `platformFetch`, `platformWebSocket` and more), `/backends/sqlite-wasm` (`installSqliteWasmHost`, `SqliteWasmActorStorage`, `createSqliteWasmProvider`), `/browser` (`connectMessagePortWebSocket`, `installWebSocketUpgradeGlobals`, `withWebSocketUpgrade`), `/browser/message-port-websocket` (`MessagePortWebSocket`), `/browser/worker-supervisor` (`serveBrowserWorker`) and `/browser/alarm-coordinator` (`createBrowserAlarmProjector`). `browserHost()` resolves its `cloudflare:workers` import to `/cloudflare-workers`. |
| Build              | `vite.config.ts`             | `/vite`: `...browserHost({ include, facets })` in `plugins`. Each facet builds in a pass of its own (`vite build --mode <facet>`), which adds `doRuntimeAwaitTransform` and `output.keepNames: true` itself.                                                                                                                                                                                                                                                                                                                                                                                    |

The [browser hosting guide](docs/browser-hosting.md) covers typed worker bootstrap,
facet placement, deletion-fenced references and activity-driven eviction.

The popup imports nothing from the package. It only sends `chrome.runtime`
messages.

The example's manifest (`public/manifest.json`) has these entries:

- A module service worker: `"background": { "service_worker": "background.js", "type": "module" }`.
- `"permissions": ["alarms", "offscreen", "storage", "unlimitedStorage"]`. The
  service worker arms `chrome.alarms`, creates the offscreen document with the
  `WORKERS` reason, and journals each wake in `chrome.storage.local`.
- `'wasm-unsafe-eval'` in the `script-src` of `content_security_policy.extension_pages`,
  which the manifest needs: without it, sqlite-wasm cannot compile. The policy
  also refuses `blob:` workers, so the actor Worker ships as its own file, not a
  `?worker&inline` blob. `browserHost()` builds Workers as ES modules, which
  top-level await and module chunks need.

## Durable Object semantics

An actor has an identity and private state. A Durable Object adds gates that
serialize event slices and storage access, plus storage and lifecycle behavior
that survives process loss:

|                                   | What it means                                                                                                                                             | Where it lives here                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **Named identity**                | `idFromName("alice")` always means the same actor, and the id names its storage.                                                                          | `ActorContainerOptions.id` + `uniqueKey`, `src/server/actor-id-impl.ts` |
| **Private transactional storage** | A SQLite database only this actor can open. KV and SQL share the file; writes coalesce into implicit transactions that commit at gate-release boundaries. | `src/io/actor-sqlite.ts`, `src/api/sql.ts`, `src/util/`                 |
| **Input and output gates**        | The input gate serializes event slices across `await`. The output gate holds a reply until the write it could reveal is durable.                          | `src/io/io-gate.ts`, `src/io/io-context.ts`                             |
| **Alarms and facets**             | `setAlarm()` wakes the actor later with retries and backoff. Facets are child actors with their own gates and database under a root.                      | `src/server/alarm-scheduler.ts`, `src/server/facet-*.ts`                |

With the default storage options, a method awaiting storage holds other calls
back, so a read-modify-write that only awaits storage needs no extra lock.
Awaiting external I/O such as `fetch()` releases the input gate: another event
can run before the method resumes. Use
[`blockConcurrencyWhile()`](https://developers.cloudflare.com/durable-objects/api/state/#blockconcurrencywhile)
when an async operation must exclude other events. A reply that exposes a write
waits for that write to commit, so a crash cannot leave a caller holding an
acknowledgement for data that never became durable.

## Minimal host

Install with `pnpm add @mcp-b/do-runtime`. The package ships ESM JavaScript and
declarations. The shortest complete host uses the `node:sqlite` backend, which
requires Node 24.11 or newer. Browser hosts place the same container inside a
Web Worker and supply the sqlite-wasm backend shown in the runnable examples.

For a standalone TypeScript host, install the ambient Node and Workers types:

```bash
pnpm add -D typescript @types/node @cloudflare/workers-types@5.20261217.1
```

Use the following `tsconfig.json`. An existing Workers project can keep its
generated Cloudflare types instead of loading `@cloudflare/workers-types` too.

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "NodeNext",
    "lib": ["ESNext"],
    "types": ["node", "@cloudflare/workers-types"],
    "strict": true,
    "skipLibCheck": true,
    "noEmit": true
  }
}
```

Save this as `host.mts` and run `pnpm exec tsc && node host.mts`:

```ts
import { mkdir } from "node:fs/promises";
import { DurableObject } from "@mcp-b/do-runtime/cloudflare-workers";
import {
  createActorContainer,
  DEFAULT_ALARM_OUTLET,
  noFacets,
  platformTimer
} from "@mcp-b/do-runtime";
import { createNodeSqlProvider } from "@mcp-b/do-runtime/backends/node-sqlite";

class Counter extends DurableObject {
  async increment(): Promise<number> {
    const next = ((await this.ctx.storage.get<number>("n")) ?? 0) + 1;
    await this.ctx.storage.put("n", next);
    return next;
  }

  // SQL is on the same storage, inside the same implicit transaction.
  async history(): Promise<number> {
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS hits (at INTEGER)");
    this.ctx.storage.sql.exec("INSERT INTO hits VALUES (?)", Date.now());
    return this.ctx.storage.sql.exec("SELECT count(*) AS c FROM hits").one()
      .c as number;
  }
}

// The host supplies the substrate: a clock, a database provider, alarm and facet outlets.
await mkdir("./data", { recursive: true });
const container = await createActorContainer({
  id: "counter-1",
  uniqueKey: "my-app", // keep this stable forever: every DurableObjectId is derived from it
  exports: {},
  env: {},
  ports: {
    sql: createNodeSqlProvider({ directory: "./data" }),
    alarms: DEFAULT_ALARM_OUTLET, // refuses — a real host passes AlarmScheduler.hooks("counter-1")
    facets: noFacets, // refuses — a real host constructs a child container per request
    timer: platformTimer
  }
});

const counter = container.entry(
  await container.start((ctx, env) => new Counter(ctx, env))
);
await counter.increment(); // 1
await counter.increment(); // 2
```

Open a second container over the same directory and `increment()` answers `3`:
the instance was volatile, the storage was not. Inside a browser actor worker,
`ports.sql` is `new SqliteWasmActorStorage(host, "/counter-1")`, where `host` is
`await installSqliteWasmHost(sqlite3, { name: "my-app", clearOnInit: false })`.
Both come from `@mcp-b/do-runtime/backends/sqlite-wasm`. The supervisor, OPFS
pool, and worker bootstrapping are shown in the browser examples above.

## Hosting an actor

The runtime owns semantics; the host owns placement and substrate. `createActorContainer()` is asynchronous because the database opens asynchronously, and a returned container is fully initialised — there is no half-started state.

| Option              | What the host supplies                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                | The actor's stable name (`idFromName` input).                                                                                                                       |
| `uniqueKey`         | The namespace key every id is derived from. Change it and every actor loses its data.                                                                               |
| `exports`           | The `ctx.exports` class registry, built from `LoopbackDurableObjectClass`.                                                                                          |
| `env`               | The bindings the constructor receives. Assign `container.workerLoader(...)` onto it if the actor needs a Worker Loader.                                             |
| `ports.sql`         | A `SqlDatabaseProvider`: `backends/node-sqlite` or `backends/sqlite-wasm`.                                                                                          |
| `ports.alarms`      | `AlarmScheduler.hooks(id)` for a root actor. Facets have no alarm slot.                                                                                             |
| `ports.facets`      | A `FacetHost`: place a child container, abort it, copy or delete its storage.                                                                                       |
| `ports.timer`       | `platformTimer`, or your own `now()` and `afterDelay()` below any installed actor scope.                                                                            |
| `ports.fetch`       | Optional global outbound, such as `platformFetch`. Absent means `fetch` refuses by name, as a Worker with `globalOutbound: null` does.                              |
| `ports.hibernation` | Optional mirror callbacks for accepted sockets, attachment bytes, auto-response changes, and closure. Omit it when the host never rebuilds a live socket placement. |
| `webSockets`        | Socket references and mirrored tags/attachments to register before the new instance constructor runs.                                                               |
| `gateHooks`         | Optional input/output gate instrumentation for an embedding host.                                                                                                   |
| `facet`             | Present when constructing a local child: its id, depth, and the root-owned `FacetTree`.                                                                             |

The lifecycle:

1. `await createActorContainer(options)`.
2. `container.start((ctx, env) => new ActorClass(ctx, env))` once, under boot semantics (input gate held for the constructor, deletion receipts replayed first).
3. Expose `container.entry(instance, signal?)` to callers. Its `ActorEntry<T>` type makes every method return a promise because each call is one gated event. The optional signal is bound to the proxy and cancels only calls still queued for admission.
4. Use `container.run(fn, signal?)` for events that are not method calls: a WebSocket frame, a host callback. Its signal likewise stops only a queued event, not one already running.
5. Reach the platform through `container.globals` (or install it with `installActorScope`). For a host-provided promise an actor must await, wrap it once in `container.awaitIo()`.
6. Watch `container.onBroken`; dispose the placement; recreate it on the next event over the same storage. A failed `blockConcurrencyWhile()` rejects its caller with `BrokenActorError` and breaks the placement with that same error.
7. Before evicting, inspect `container.quiescence()`. Mirror live sockets through `ports.hibernation`, then build the replacement with `webSockets`; do not reconnect or call `acceptWebSocket()` again.

### Browser worker boot order

The order inside an actor worker is load-bearing. Each inversion below has a
measured failure in the browser test lane:

1. Pass `platformTimer` as `ports.timer` and, if the actor may fetch,
   `platformFetch` as `ports.fetch`. A port that read the installed globals
   would recurse once the actor scope replaces them.
2. Set
   `globalThis.sqlite3ApiConfig = { disable: { vfs: { opfs: true, "opfs-wl": true } } }`
   before initializing sqlite. The host uses the SAH pool; the other OPFS VFSes
   spawn workers and arm watchdogs of their own.
3. Run `sqlite3InitModule()` and `installSqliteWasmHost(sqlite3, ...)` before
   `installActorScope`. The pool installer uses global timers during startup.
4. Install the actor scope with a resolver that throws when its container is
   gone. A torn-down worker must refuse new work instead of falling through to
   ungated platform timers.
5. Use a stable pool name and `clearOnInit: false`. `initialCapacity` is only
   the starting size: the backend grows the pool on open. The pool owns
   exclusive sync access handles, so another context cannot open it at the same
   time.

For a standard Durable Object binding, call
`createDurableObjectNamespace(uniqueKey, channel)` and put the result in `env`
and `ctx.exports`. The channel maps each routed id to a placed `Fetcher`; that
binding works directly with Agents SDK `routeAgentRequest()` and
`getAgentByName()`. For an in-realm binding, pass the raw and entered call
thunks to the target's `container.resolveLoopback()`; it invokes the raw
instance only when the exact caller is that target and otherwise owns the callee
entry and caller `awaitIo`. Current slices and transformed continuations resolve
automatically; pass the still-lock-holding structural caller as the third
argument from untransformed post-await code. `counterNamespace()` in
`examples/extension/src/worker/actor.worker.ts` shows an in-realm binding built
this way. For an external transport, wrap
its promise with the caller's `container.awaitIo()` so the continuation
re-enters the owning input gate.

### Storage

`SqlDatabaseProvider.open(name)` is the runtime execution seam. The runtime owns database names, tables, transactions, reset behaviour, facet metadata, and streaming `sql.ingest()` statement boundaries; the host chooses the physical provider and prefix. Stored KV values use structured-clone semantics across workerd, Node, and the browser; existing JSON rows remain readable. `_cf_` names are reserved to the runtime.

For files outside SQLite, inject an [OPFS object bucket](docs/browser-hosting.md#object-storage) through the actor environment. The same five storage operations work with an R2 binding after deployment.

### Migrations

Wrangler class declarations, application SQL migrations, persisted `Agent.state`,
Agents SDK tables, and runtime-owned tables have separate owners. Application
SQL uses the same Drizzle migration bundle and constructor pattern on Cloudflare
and on this runtime; `do-runtime` adds no application migration registry. See
[`docs/migrations.md`](docs/migrations.md) for the Rook-facing workflow and the
upstream Cloudflare and Drizzle references.

The runtime's own `_cf_` tables are versioned per database file in
`PRAGMA user_version`. [`src/util/sqlite-migrations.ts`](src/util/sqlite-migrations.ts)
brings older files forward before any event enters and refuses storage written by
a newer package version. Application SQL cannot access that runtime-owned stamp.

The browser provider takes an already-installed OPFS SAH pool (`installSqliteWasmHost`; sync access handles in a dedicated worker — no cross-origin isolation or `SharedArrayBuffer` needed). One pool per worker; the root and each local facet get separate prefixes inside it. `SqliteWasmActorStorage` adds the close, physical delete, and clone operations a local placement host needs around one prefix. The Node provider uses in-memory databases by default and a directory when asked.

Install every pool with `installSqliteWasmHost(sqlite3, options)` from `@mcp-b/do-runtime/backends/sqlite-wasm`, not with the driver's `installOpfsSAHPoolVfs`. It takes the same `name`, `directory`, `clearOnInit` and `initialCapacity` options and returns the `{ pool, capi }` host the provider expects. It also fixes two driver behaviours that lose data when the browser terminates a worker. A failed install deletes the pool's directory, so the helper first waits up to 10 seconds for the previous owner to release every file. The driver also never rolls back a transaction a terminated worker left open, so its uncommitted pages can overwrite committed rows; the helper makes SQLite roll the transaction back when the database is reopened. That fix applies to every SAH pool in the same sqlite3 instance and assumes one connection per database file, which is how this backend opens them.

Opening a database, importing a snapshot and `copyFrom()` each grow the pool first, with the pool's own `reserveMinimumCapacity()`. The pool then holds every file plus a rollback journal for each open connection, so `initialCapacity` is only the size a new pool starts at. These steps run one at a time per pool, and the pool never shrinks. If the browser refuses the storage, the step fails with the driver's error. A wrapper around the driver's pool must forward `reserveMinimumCapacity`.

Both concrete providers also implement `SqlDatabaseSnapshotProvider`. After the host has stopped the actor, `provider.close()` releases every database handle; `exportSnapshot()` then returns the SQLite images for the whole actor storage scope, and `importSnapshot()` replaces an idle scope. The same snapshot can seed a cold local replica because SQLite images are portable between these providers. Node snapshots require a dedicated directory-backed provider. This is backup/restore and replica seeding, not Cloudflare's time-indexed PITR or continuously updated read replication.

The browser provider attempts to restore the original images when a snapshot import or direct `SqliteWasmActorStorage.copyFrom()` replacement fails; `SqliteWasmRestoreError.recoverySnapshot` retains those images if rollback also fails. This rollback lives in memory and cannot survive Worker or process loss during replacement; a host requiring that guarantee must import into a fresh prefix and durably switch placement after success.

### Alarms

Construct one `AlarmScheduler` per namespace over a `SqlDatabase` of its own. It owns `_cf_ALARM`, delivery, retry counts (`ALARM_RETRY_MAX_TRIES`), exponential backoff with jitter, and abandonment. Pass `scheduler.hooks(id)` as a root actor's `ports.alarms`, and give the scheduler a `getActor(id)` that places the actor if it is not running — an alarm is a reason to wake a Durable Object, not something that needs one awake already.

A host whose scheduler lives in another worker forwards `AlarmOutlet.reconcile` as well as `scheduleRun`, and its `scheduleRun` awaits `priorTask` before sending. `createActorContainer` passes a root's stored alarm to `reconcile` before constructing the actor, and a rejection fails the placement. That repairs a schedule request lost after the actor's commit, at the actor's next placement, without resetting the retry ladder of an alarm the scheduler already holds or queueing a second delivery of it.

A suspending browser host projects the scheduler's next wake through both halves of `@mcp-b/do-runtime/browser/alarm-coordinator`. In the background worker, `BrowserAlarmCoordinator` journals the physical hop, drops stale projections, rearms a consumed watchdog, and reconciles after restart; the host supplies durable journal storage, the physical alarm calls, and `deliver()`. Beside the scheduler, `createBrowserAlarmProjector()` supplies the scheduler's `projectWake` and the `acknowledge()` that `deliver()` returns across the host's transport; the background passes whatever arrives over that transport through `parseBrowserAlarmProjection()`, which returns `null` for a malformed projection, before `coordinator.project()`. Logical delivery policy remains in `AlarmScheduler`.

In Chrome, wrap the offscreen document's call to the service worker with `projectChromeAlarm(projection, send)`. If the reply channel closes, the helper resends the same generation once. This lets the replacement service worker journal a pending wake even when no physical alarm has been set yet. Other errors and a failed second attempt reach the caller. Use this helper only for the projection.

The scheduler's `projectWake(when, activeDeliveries)` callback reports the earliest pending wake and the number of active delivery or cleanup attempts. Active attempts keep their original deadline projected through retry persistence and awaited abandonment, even after cancellation removes an entry. This keeps recovery armed when the scheduler's timer fires before the browser's physical alarm. `acknowledge()` releases a consumed watchdog only after its latest projection is durably acknowledged, activity is zero, and the pending wake is absent or later than the consumed deadline; if that projection failed, it is sent again first. The `nextGeneration()` given to `createBrowserAlarmProjector()` must be durable and strictly increasing across Worker restarts: `project()` resolves even when the coordinator silently drops a projection older than the generation it journaled, so an in-memory counter would stall every wake after a restart. Keep it in a host table beside `_cf_ALARM`. If bookkeeping fails, the scheduler retries it with bounded backoff without redelivering a completed handler. The retained alarm stays projected as due so physical recovery can also reconstruct the scheduler from its durable row.

### Facets

`ctx.facets.get(name, () => ({ $class: ctx.exports.Child }))` asks `ports.facets.start()` for a placement. The host answers with a `FacetHandle` whose `stub` is a promise — placement is asynchronous while the API stays synchronous, so a constructor failure surfaces on the first method call. The runtime owns ids (stable across delete-and-recreate), depth and name limits, clone, cascading deletion, durable deletion receipts, and stale-reference fencing. A broken facet takes its descendants down and nothing else: never its parent, never its siblings.

### Actor-scoped I/O, and the one trap

On workerd every awaitable thing is an io-context primitive, so "an await resumes under an input lock" never needs saying: a storage await keeps the lock it started with, and outbound I/O re-enters with a fresh one. Here it does. A raw `setTimeout` resolves a promise the runtime does not own; the continuation resumes with an empty invocation stack and the next `ctx.storage` call throws `no input lock available in this context`. That is by design — the alternative is a continuation that silently writes outside the gate.

`container.globals` is the gated platform set, bound to that container: `setTimeout`/`clearTimeout`/`setInterval`/`clearInterval` capture the critical section when armed and re-enter when fired; `scheduler.wait()` and `scheduler.yield()` resume under the actor; `fetch()` waits for output locks and releases the input gate while in flight; `crypto` re-enters on async completion; and `WebSocketPair` creates runtime-owned socket halves. Install it as the worker's globals (`installActorScope`) when one worker hosts one root. When it must not, hand application code `actorScopeBindings(() => container.globals)` instead: it adds the `ReadableStream` and `TransformStream` constructors whose callbacks re-enter the actor, which `container.globals` itself does not carry.

### Hibernatable WebSockets

`ctx.acceptWebSocket(socket, tags)` enables class-method dispatch and the full
Workers state API: `getWebSockets`, `getTags`, attachments, auto-response pairs
and timestamps, and the hibernatable event timeout. The runtime works without a
hibernation port for hosts that keep a container alive.

An evicting host implements `ports.hibernation` as a mirror. It retains the same
raw socket reference plus copied tags and attachment bytes, drops the old
placement, and supplies that snapshot as `webSockets` on the replacement. The
registry is populated before the constructor, so SDKs can lazily rebuild their
connection wrappers without another upgrade or connect hook. Closed sockets are
removed before `webSocketClose` runs. A host transport in that snapshot, such as
a fresh `MessagePortWebSocket` after a Worker restart, reaches the actor as one
stable socket whose sends wait for storage confirmation, while host callbacks
keep naming the transport.

`HibernationMirror` is the package's in-memory reference implementation. Seed a
replacement mirror with the prior socket snapshot and auto-response pair, then
pass that mirror to `ports.hibernation` and its `snapshot()` to `webSockets`.
Browser hosts can install the remaining Request/Response upgrade accommodation
from `@mcp-b/do-runtime/browser`; the runtime itself supplies `WebSocketPair`.
Hosts whose actor lives in another Worker can use `MessagePortWebSocket` from
`@mcp-b/do-runtime/browser/message-port-websocket`; binary frames stay in
structured clone and each socket gets one dedicated `MessagePort`.
`connectMessagePortWebSocket(bridge, url, fetch)` from `@mcp-b/do-runtime/browser`
routes one socket through a Workers-style router such as `routeAgentRequest()`.
A missing route closes the client 1011, and a refused upgrade closes it 1008
with the refusal's text when it is printable ASCII of at most 123 bytes. It does
not tell the peer the socket opened; the client opens its own end, as a
`MessagePortWebSocket` over `BrowserWorkerSupervisor.connectPort()` does by default.
Embedders relay `MessagePortWebSocketWireMessage` verbatim to extension clients,
so it has exactly two frames, `message` and `close`, and a new frame type is a
breaking change for them.

Chrome extensions using JSON-only `chrome.runtime.Port` can use
`createChromePortWebSocketConstructor({ connect, beforeConnect, readLastError })`
from `@mcp-b/do-runtime/browser/chrome-port-websocket`. `connect(url)` names and
opens the extension port; optional `beforeConnect()` ensures the accepting host
exists, or returns a retry deadline shared by replacement sockets. The adapter
reuses `MessagePortWebSocket`, encodes binary frames as canonical base64, and
detects ports left connected after their accepting document disappears.
Set `probeLiveness: false` for service-worker clients so heartbeat traffic does
not prevent suspension. The accepting document uses `bindChromePortWebSocket`
to exchange `MessagePortWebSocketWireMessage` frames; it answers liveness pings
without forwarding them to an actor. Both adapters read `runtime.lastError`
through the supplied callback inside the disconnect event.

`container.quiescence()` reports full pending events, activity leases, armed timers,
pending `waitUntil` work, input lock state, and output-gate breakage without waiting.
`onActivityChange()` observes these facts independently of input-gate ownership;
`acquireActivity()` retains a real host operation which starts outside actor entry. `drainWaitUntil()` is for
shutdown and intentionally never settles while a live interval remains armed.

Actor bundles can also install `doRuntimeAwaitTransform()` from `@mcp-b/do-runtime/vite`. Transformed awaits follow workerd's rule, with the exceptions in [gating coverage](docs/gating-coverage.md#transform). An await that settles while the actor still holds its input lock continues in the same checkpoint and keeps the lock and the implicit transaction: storage calls, plain values, and resumptions the runtime already admitted. An await on foreign I/O re-enters through a fresh input lock. A production build checks the final module graph and fails with transformed/total counts for any included module with an uncovered await; the development transform warns once per module if a transformed await reaches its fail-open path without an actor lock.

The plugin resolves the imports it injects (`@mcp-b/do-runtime/gate`, `@mcp-b/do-runtime/browser/async-hooks`) to this package's own files, ahead of any host alias for them. `asyncContext: true` lowers async functions for the browser `AsyncLocalStorage`. Browser build: register `...browserHost({ include: actorModules })` from `@mcp-b/do-runtime/vite` in the `plugins` of a browser-only config; its aliases apply to every environment and win over the application's own. It aliases `cloudflare:workers`, `cloudflare:email` and `async_hooks` to this package's files, pre-bundled dependencies included, builds Workers as ES modules that keep class names, and runs this transform in Workers and, while serving, in the application. Without it, any dependency importing `cloudflare:workers`, `cloudflare:email` (a data-only `EmailMessage`) or `node:async_hooks`, including one Vite pre-bundles, needs host aliases to `@mcp-b/do-runtime/cloudflare-workers`, `/cloudflare-email` and `/browser/async-hooks`; `workersModuleAliases()` returns the first two. A host that loads facet bundles by URL into its root's realm prefixes each with `facetScopeBanner({ registry })`, which binds every name `installActorScope` writes (`ACTOR_SCOPE_GLOBALS`) to `globalThis[registry][scope]`, where `scope` is the bundle URL's `?scope=` parameter. Each facet bundle carries its own copy of the runtime, and its `platformTimer`, `platformFetch` and `platformWebSocket` are the platform's: the captures are realm-shared, and the host's copy, which loads before `installActorScope` can run, makes them. With `facets: { registry, match }`, Worker bundles build without code splitting, each matched chunk gets `facetScopeBanner({ registry })`, and the build fails if a matched chunk imports anything. Match on `chunk.facadeModuleId`.

An idle host backing several root/facet prefixes in one pool can use
`exportSqliteWasmPoolSnapshot(sqlite3, pool)` and
`importSqliteWasmPoolSnapshot(sqlite3, pool, snapshot)` from the same backend
entry. The snapshot contains every absolute filename and its image; the host
owns its archive envelope, checksums, actor selection and maintenance window.
`validateSqliteWasmPoolSnapshot(sqlite3, snapshot)` preflights restoration
without opening a destination, so hosts restoring several pools can validate
all of them before modifying the first. It checks native UTF-8 filename limits,
SQLite image sizes, database integrity and the runtime storage version.
Replacement reserves headroom, removes orphan files and shares the scoped
provider's rollback mechanism. A failed rollback throws
`SqliteWasmPoolRestoreError` carrying the original images. Stop all pool users
first; rollback survives operation failures, while recovery across process
termination requires the host's external backup. Both first open each
database a terminated worker left with a hot rollback journal, so SQLite rolls
back its uncommitted transaction, and refuse any sidecar that remains. Export
does not run storage migrations and remains available for a database stamped by
a newer runtime.

## OpenTelemetry

The `@mcp-b/do-runtime/telemetry` entry point sets up the OpenTelemetry SDK
and sends OTLP/HTTP JSON using the platform timer and fetch. Install the
worker recorder once per realm. The host chooses the names and attributes
its worker spans may export. Use `finalizeAttributes` to remove fields that
depend on another attribute before the span enters the export queue.

```ts
import { createOtlpTelemetry } from "@mcp-b/do-runtime/telemetry";

const configuration = {
  endpoint: "http://127.0.0.1:4318/v1/traces",
  metrics: true,
  logs: false,
};
const { tracerProvider } = await createOtlpTelemetry({
  configuration,
  readConfiguration: async () => configuration,
  resourceAttributes: { "service.name": "example-worker" },
  scope: "example.worker",
  workerSpans: {
    describe: () => ({ name: "worker.operation", scope: "example.worker" }),
    attribute: (key, value) => key === "error.type" ? value : undefined,
  },
});
```

The exporter reads the current configuration before each batch. Return
`null` to revoke exports. When metrics or logs are enabled, the exporter
uses the corresponding `/v1/metrics` or `/v1/logs` path beside
`/v1/traces`. Use `observeSpans` to record metrics or logs from completed
spans. Call `scheduleMetrics()` after recording metrics outside that
callback. The returned tracer provider exposes `forceFlush()`
and `shutdown()` for the host lifecycle.

A parent whose W3C flags are unsampled still gets recording spans, so
`observeSpans`, metrics and logs see every operation; only sampled spans are
exported. Each recording session is one service instance: its ephemeral
`service.instance.id` and the SDK's `telemetry.sdk.*` attributes are on the
resource of every signal. A worker span's `recordException` sets `error.type`
to the exception's class name, or `_OTHER`; the host's attribute policy
decides which values export.
[OTLP/HTTP](https://opentelemetry.io/docs/specs/otlp/#otlphttp)

`createGenAiInferenceMetrics(meter)` returns a recorder for provider results.
Pass one result per model call and then call `scheduleMetrics()`. The
recorder takes milliseconds and reports duration and time to first streamed
output in seconds. Input and output counters use the provider's token totals.
Supply only provider and model labels permitted by the host's export policy.
[GenAI inference conventions](https://github.com/open-telemetry/semantic-conventions-genai/blob/e6658f14c9d9ea0760825f029cb82e7673f48fab/docs/gen-ai/client-inference.md)

## What is not supported

The browser cannot reproduce every workerd facility. Unsupported runtime APIs throw named errors. Native engine behavior and partial implementations have the explicit limits below; see the [workerd audit](docs/workerd-sync.md) for the upstream changes behind them.

| Area                                                                             | Contract here                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare point-in-time recovery and read replication                           | Unsupported by local SQLite; named methods throw. Bookmarks are development counters, not recovery points.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Actor-class stub serialization                                                   | Throws; needs workerd's serializer and channel tokens.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Module-scope `waitUntil`, `cache`, `abortIsolate`, Workers RPC stub constructors | Named `cloudflare:workers` boundaries throw.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `DurableObjectState.abort()`                                                     | Breaks later storage and re-entry; cannot synchronously terminate the calling JavaScript slice. Alarms observe the abort even if the handler returns; `{ retryAlarm: false }` abandons that alarm.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Outbound `new WebSocket(url)` inside actor globals                               | Refused before opening a connection because the native handshake cannot wait for the output gate. `WebSocketPair` and host-owned transports remain supported; a host opens its own with `platformWebSocket` and hands it to `acceptWebSocket`.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cloudflare:workers` tracing                                                     | Untraced by default. Active spans follow Node async context or transformed browser continuations. The built-in OTLP recorder exports linked identities and scalar span attributes only. |
| Classic WebSockets                                                               | Classic and hibernatable sockets each have a separate 32,768 limit per actor. `bufferedAmount` counts queued payload bytes. After handoff the host must expose its own buffered byte count for the runtime to report it. See the [socket probes](docs/workerd-sync.md#sql-and-web-apis). |
| Durable Object stub retries                                                      | Local stubs ignore `retry` options and do not replay calls. Alarm retries are independent. |
| SQL cursors                                                                      | `close()` and `Symbol.dispose` release materialized rows. Partially read cursors do not hold SQLite statement locks. |
| Stored value wire bytes                                                          | Browser-safe versioned structured-clone encoding rather than V8's private format; public value types align and legacy JSON rows remain readable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| SQL row counters                                                                 | Local `rowsRead`/`rowsWritten`, including `sql.ingest()`, use returned rows and SQLite's `changes()`, so schema, index, trigger and FK-action writes are not counted; workerd's libsql counters include them.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Reserved SQL names                                                               | `_cf_` detected from tokenized SQL text, which can reject more than workerd's authorizer. `ANALYZE` on a reserved table is refused where workerd allows it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Authorizer-only SQL forms                                                        | `ATTACH`, `DETACH`, the temp-schema creations (both `CREATE TEMP …` and the `temp.` qualifier), `VACUUM`, and virtual-table modules outside upstream's four (`fts5`, `fts5vocab`, `rtree`, `rtree_i32`) are refused from the leading keyword, with workerd's own messages. These reach the authorizer's own decisions — action codes and its temp-schema rule — rather than `SqlStorageRegulator` callbacks, so porting the regulator did not carry them. The refused and allowed forms are matched through SQLite's identifier quoting, whitespace or none. `EXPLAIN` in front of a refused form still compiles here, where workerd's authorizer refuses it. |
| SQL function allowlist                                                           | Not enforced. Workerd's authorizer denies any function outside its 138-name `ALLOWED_SQLITE_FUNCTIONS` list; this runtime allows every function the backend compiled, including build-detail readers such as `sqlite_version()` and `sqlite_source_id()`.                                                                                                                                                                                                                                                                                                                                                                                                     |
| SQLite internal functions and default expressions                                | The current engines lack workerd's internal-function and default-expression authorizer patches. Native authorizer callbacks exist in both engines, but the runtime does not wire them into its SQL policy. See the [engine findings](docs/workerd-sync.md#sqlite-engine-work-still-required).                                                                                                                                                                                                                                                                                                                                                                 |
| PRAGMA allowlist                                                                 | Workerd's allowlist enforced from tokenized SQL text. A `pragma_*` table-valued function with a string or bound argument is authorized by pragma name only, where workerd's authorizer also sees the resolved argument; the pinned conformance row is the contract.                                                                                                                                                                                                                                                                                                                                                                                           |
| Node SQLite length limit                                                         | Bound and returned strings and blobs are capped at 8 MiB plus 34 bytes of serialization padding; `node:sqlite` cannot cap an unreturned SQL-computed value. The browser backend uses SQLite's native limit.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Response BYOB readers                                                            | Refused; their continuation cannot be re-gated. Use a default reader or `arrayBuffer()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Facet `setAlarm()`                                                               | Refused synchronously, where workerd breaks the actor asynchronously ([workerd#6810](https://github.com/cloudflare/workerd/issues/6810)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Alarm exception provenance                                                       | Unclassified handler failures stay retryable; browser errors lack jsg provenance.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Alarm bookkeeping failure                                                        | Start and completion bookkeeping retry with bounded backoff; workerd leaves these alarms retained without a timer. Completed handlers are not redelivered for cleanup failures. Covered by the scheduler's SQLite fault-injection tests.                                                                                                                                                                                                                                                                                                                                                                                                                      |

### Stability

This is `0.x`. The public surface is what [`src/index.ts`](src/index.ts) and the subpath exports in [`package.json`](package.json) expose; gates, `IoContext`, storage classes, and facet-manager internals are deliberately not exported and may change without notice. While `0.x`, a breaking change to the public surface is a minor bump with a changelog entry. A feature that is removed goes through the same door as the table above — a named refusal in the API and a conformance row — rather than disappearing, so a caller finds out at the call site and not in production. Runtime storage is versioned per database file (`PRAGMA user_version`, decision 19): every open brings an older file forward through forward-only migration steps before anything reads it, present storage is then validated against the current shape, and a file stamped by a newer release refuses with the one remedy named.

## Package layout

| Path                 | Responsibility                                                                                                                                                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/util/`          | SQLite seam, KV tables, metadata helpers                                                                                                                                                                                                                        |
| `src/io/`            | Gates, invocation context, actor storage engine, ids, Worker channels                                                                                                                                                                                           |
| `src/api/`           | Workers-facing APIs: `DurableObjectState`, SQL, WebSocket, Worker Loader, `cloudflare:workers`                                                                                                                                                                  |
| `src/server/`        | Actor containers, facet lifecycle, deletion recovery, alarm scheduling                                                                                                                                                                                          |
| `src/browser/`       | Actor-tree placement, worker supervision and recovery, physical alarm projection, offscreen-document recovery, MessagePort/Chrome Port WebSockets, and the opt-in `async_hooks` shim ([browser async context](docs/browser-async-context.md)) for browser hosts |
| `src/transport/`     | The one `MessagePort` Cap'n Web session adapter                                                                                                                                                                                                                 |
| `backends/`          | `node:sqlite` and sqlite-wasm/OPFS `SqlDatabaseProvider`s                                                                                                                                                                                                       |
| `conformance/`       | One suite, three hosts: workerd, Node, browser; plus the probe fixture and benchmarks                                                                                                                                                                           |
| `examples/`          | Runnable browser hosts: an MV3 extension and an in-page vibe-coding platform                                                                                                                                                                                    |
| `docs/migrations.md` | How Rook evolves Wrangler declarations, application SQL, and persisted Agent state without duplicating Cloudflare's migration machinery                                                                                                                         |
| `docs/decisions.md`  | The numbered invariants and decisions that source comments cite (`§1.2`, `decision 8`)                                                                                                                                                                          |

The `util → io → api → server` direction follows workerd's own layering, enforced with TypeScript project references. Source comments cite the workerd file and line they port (`← io-gate.c++:142`), and every deliberate divergence is recorded beside its implementation and in a conformance row.

## Tests

```bash
pnpm test:unit                              # workerd's own unit tests, ported module by module
pnpm test:conformance-workerd               # the oracle: the suite on real workerd, importing nothing from src/
pnpm test:conformance-node                  # the suite on this runtime over node:sqlite
pnpm test:conformance-browser               # the suite in headless Chromium over sqlite-wasm + OPFS, with a real Cap'n Web session
pnpm test:conformance-node-transformed      # the Node suite with the probe compiled by the await transform, as a consumer builds actors
pnpm test:conformance-browser-transformed   # the browser suite, compiled the same way
pnpm test                                   # all of the above
```

The workerd lane is what makes the others mean something: every row it passes is a contract the Node and browser lanes must also pass, including cross-root RPC gate release and resumption. The browser smoke lane also proves that opening a database grows a full OPFS SAH pool past its starting size, and that a full pool which cannot grow fails visibly, leaks no slot, and recovers once space is freed. Three of its smoke specs terminate a real worker mid-operation: `actor-crash` (the hot journal is rolled back and acknowledged writes survive), `alarm-recovery` (an interrupted alarm is redelivered exactly once), and `hibernation-worker-restart` (hibernated sockets survive through transferred `MessagePort`s). A substrate that lacks a feature asserts the named refusal instead of skipping the row. `pnpm bench:node` and `pnpm bench:browser` measure `sql.exec` latency over a realistic message store on each substrate.

## Development

```bash
git clone https://github.com/WebMCP-org/do-runtime
cd do-runtime
pnpm sdk:setup
pnpm install --frozen-lockfile
pnpm check:oracle                       # binary, installed Workers types and pins
pnpm exec playwright install chromium   # browser lane only
pnpm typecheck && pnpm test
pnpm sdk:check && pnpm sdk:test          # Rook's Agents SDK fork
```

The repository has two independently tested layers: the runtime at the root
and Rook's Agents SDK fork in
[`vendor/agents/`](vendor/agents/README.md). The examples consume the fork's
built `agents` package through a `file:` dependency, which resolves their
own peer dependencies without installing a second SDK implementation.

`pnpm sdk:pack` builds and packs the six upstream-named SDK packages plus the
fork-owned `@mcp-b/browser-workspace` into `.sdk-pack/`. After the SDK and consumer gates pass, attach these
tarballs to a GitHub release tagged `rook-sdk-<source-commit>` at the tested
commit. Rook pins those release asset URLs and their lockfile integrity;
it does not need a sibling checkout, SDK source aliases, or a local candidate
archive. Publish a new source tag for each SDK change instead of replacing
an existing release's assets. The runtime's npm release remains independent.

Change runtime behaviour with the corresponding workerd source open (line citations use release `v1.20260713.1`; the conformance oracle is pinned to `v1.20261217.1`). Ask the workerd lane an observable question before inventing a local rule; record any intentional divergence in the table above and in a conformance row. Keep host seams small and typed, keep gates internal, and keep product knowledge out of the port. See [`docs/decisions.md`](docs/decisions.md) for the invariants the code cites.

## Acknowledgements

- [workerd](https://github.com/cloudflare/workerd) (Apache-2.0) is the source of truth this is ported from, line by line. Its license and attribution are preserved in [LICENSE.workerd](LICENSE.workerd) and [NOTICE](NOTICE).
- [Cap'n Web](https://github.com/cloudflare/capnweb) carries every cross-worker hop.
- [sqlite-wasm](https://sqlite.org/wasm) and its OPFS SAH pool are the browser storage floor.

## License

Kukumis, Inc.'s work is source-available under FSL-1.1-MIT and converts to MIT two years after each version is made available; see [LICENSE](LICENSE). The workerd-derived portions remain subject to Apache-2.0.
