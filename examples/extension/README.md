# Chrome MV3 extension example

One Agents SDK actor and its local sub-agents, running for real inside a Manifest
V3 extension: a service worker that owns nothing, an offscreen document that
supervises, a module Worker that holds the actor tree, and SQLite on OPFS
underneath it.

```
popup.html ──sendMessage──▶ service worker ──chrome.offscreen.createDocument──▶ offscreen.html
    │                       (offscreen lifecycle + chrome.alarms)                    │
    └──────────sendMessage("host-op")─────────────────────────────────────────▶      │
                                                                              new Worker(type: "module")
                                                                                     │
                                                                        ┌────────────▼────────────┐
                                                                        │ actor.worker.ts         │
                                                                        │  ActorContainer(Counter)│
                                                                        │  FacetHost(children)    │
                                                                        │  AlarmScheduler         │
                                                                        │  OPFS SAH pool          │
                                                                        └─────────────────────────┘
```

## What it demonstrates

- **The runtime under MV3's content security policy.** `'wasm-unsafe-eval'` in
  `script-src` is what lets sqlite-wasm compile at all. Measured, by loading the
  same build with three CSPs:

  | `extension_pages` | Result |
  | --- | --- |
  | `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; worker-src 'self';` | works |
  | the key omitted entirely (MV3's default) | `CompileError: … violates the following Content Security policy directive because neither 'wasm-eval' nor 'unsafe-eval' is an allowed source` |
  | `script-src 'self'; object-src 'self'; worker-src 'self';` | the same `CompileError` |
  | `script-src 'self' 'wasm-unsafe-eval'; object-src 'self';` | **works** — see below |

  `worker-src 'self'` turns out **not** to be required: CSP3 falls `worker-src`
  back to `child-src` and then to `script-src`, which already says `'self'`. It is
  kept in the manifest as an explicit statement of what this extension loads, not
  as a workaround. Either way the effective policy is `'self'`, which a
  `chrome-extension://` script URL satisfies and a `blob:` URL does not, so the
  worker ships as its own file rather than a `?worker&inline` blob.
  `browserHost()` in `vite.config.ts` builds Workers as ES modules, which
  top-level await and module chunks need.
- **An OPFS SAH pool inside the extension origin.** No `SharedArrayBuffer`, no
  COOP/COEP headers, no cross-origin isolation — measured, none of it is needed.
  The extension origin gets its own OPFS, so the actor's database is private to
  the extension and invisible to every page.
- **Persistence that survives the context.** The e2e closes and recreates the real
  offscreen document, destroying its Worker, container, and instance, then finds
  the same `Agent.setState()` counter and event rows in the replacement renderer.
- **Application-state migration during hydration.** The e2e writes the example's
  old unversioned Agent state, destroys the whole offscreen host, and proves the
  replacement migrates and persists it before a newly connected client sees it.
- **A real `AlarmScheduler`, with its persisted retry ladder.** The alarm is armed
  through `Agent.schedule()`, recorded in both Agent storage and the scheduler's
  `_cf_ALARM` table, and delivered back as a gated event. The ladder — retry counts,
  exponential backoff, abandonment — is rows rather than process memory, which is
  the divergence from workerd that exists precisely because MV3 evicts its
  contexts.
- **A physical MV3 wake.** The worker's `createBrowserAlarmProjector()` projects
  the scheduler's earliest durable wait through the offscreen supervisor to the
  service worker's `BrowserAlarmCoordinator`, which arms `chrome.alarms` and
  journals each hop in `chrome.storage.local`. The projection generation lives in
  a host table beside `_cf_ALARM`, because the coordinator ignores any generation
  older than the last it journaled and a restarted worker must count on from
  there. The e2e stops the service worker before its first wake journal write.
  The supervisor's `projectChromeAlarm()` resends the same generation once when
  the reply channel closes. The worker boots its scheduler with no client
  attached. The e2e destroys the offscreen document and sends no host operation
  until the coordinator has acknowledged the wake. Chrome recreates the host,
  and the new scheduler delivers the stored event on its own. The e2e also stops the service
  worker in the middle of a held delivery; the coordinator's journaled watchdog
  brings it back, and the delivery completes exactly once.
- **The Agents SDK queue.** The e2e enqueues an increment and polls `snapshot()`
  for its state write. `Agent.queue()` runs each item as an alarm-driven
  Lifecycle job, so this also exercises the in-worker alarm path rather than a
  host callback.
- **Real Agents SDK sub-agents.** The root uses the public `subAgent()`,
  `parentAgent()`, `abortSubAgent()`, and `deleteSubAgent()` APIs. The e2e proves
  sibling isolation, overlapping awaits, nested children, restart persistence,
  abort-versus-delete storage semantics, a child schedule delivered after
  Chrome recreates an evicted host, and that the child bundle's own copy of the
  runtime exports the platform's `WebSocket`, timer and `fetch`.
- **A hibernatable `AgentClient` connection across container eviction.** The
  offscreen page opens the SDK client over a `MessagePort`-backed WebSocket,
  while the actor receives the server half through `ctx.acceptWebSocket()`. The
  worker's `serveBrowserWorker` `connect` hook routes each socket through
  `connectMessagePortWebSocket()` and `routeAgentRequest()`, which close an
  unrouted socket with 1011 and a refused upgrade with 1008 and the Agent's
  reason. The e2e replaces only the root actor container and proves that the
  same client receives a new state broadcast and writes state back to the
  replacement without reconnecting. It also covers standard named
  routing, `getAgentByName()` direct stubs, a decorated `@callable()` method,
  and a streaming callable's chunks and final value.
- **A real network relay boundary.** The e2e boots an authless, hibernatable
  Durable Object on local workerd, connects another real `AgentClient` through
  it, and proves state synchronization plus callable and streaming RPC reach the
  browser-hosted Agent without the relay interpreting an Agents frame. The
  fixture deliberately uses Cloudflare's native Durable Object runtime; this
  package remains on the browser-host side, while authentication and product
  routing remain consumer concerns.
- **The SDK's stateless MCP handler.** The actor serves `createMcpHandler()` and
  exposes a real `McpServer` tool that reads its current state. The e2e performs
  MCP `tools/list` and `tools/call` requests through the gated actor fetch path.
- **Inbound Agents email routing.** The same real local namespace binding
  carries an in-memory `ForwardableEmailMessage` through `routeAgentEmail()` to
  the actor's `onEmail()` hook. Forwarding and replies still refuse because this
  host has no outbound email binding.
- **Offscreen corpse recovery and readiness.** A crashed offscreen document
  disappears from `chrome.runtime.getContexts` while still holding the one
  offscreen slot. The package's `OffscreenDocumentCoordinator` closes it and
  retries creation once; `src/background.ts` supplies only the adapter, including
  the "single offscreen document" substring that is Chrome's only report of the
  corpse. The adapter's `ready()` pings the document until its listener answers,
  so `ensure-host` resolves only when a `host-op` will be heard.

## Load it unpacked

```bash
pnpm --filter do-runtime-example-extension build
```

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. **Load unpacked**, and choose `examples/extension/dist`.
4. Click the extension's toolbar icon. The popup has **Increment**, **Read**,
   **Arm alarm (5s)** and **Status**.
5. Arm the alarm, close the popup, wait five seconds, reopen it and press
   **Read**: the alarm's event row is there and the counter moved.

To watch the actor's own console, open `chrome://extensions`, find the card, and
click the **offscreen.html** link under "Inspect views".

## Run the end-to-end test

```bash
pnpm --filter do-runtime-example-extension e2e
# or, equivalently
cd examples/extension && node scripts/e2e.mjs
```

It builds first, launches a headless Chromium with a throwaway profile in
`.e2e-profile/`, loads `dist/` as an unpacked extension, and prints a `PASS`/`FAIL`
line per assertion. It also proves a streamed model-selected action receives its tool-call identity,
stores a title and creates a schedule, returns a successful tool result, and
retains that result and schedule across complete offscreen-host recreation.
The model is a provider-boundary stub; action execution and storage are real.
It also runs a deterministic Think model through normal
completion, Stop, later reuse, and offscreen Worker teardown/recovery. It exits
non-zero if any assertion fails.

`playwright` resolves from the repository root's `node_modules`, which is why the
script is plain `.mjs` with a dynamic import rather than a dependency of this
package.

Playwright has no page handle for an offscreen document, so the test drives the
real one through `chrome.runtime.sendMessage`. It opens `offscreen.html` in a tab
only as a competing supervisor and asserts that Web Locks refuse it before OPFS.

## The files

| Path | What it is |
| --- | --- |
| `src/worker/counter.ts` | The root actor and its typed sub-agent class token. |
| `src/worker/counter-child.worker.ts` | The real bundled child and nested-child classes. |
| `src/worker/think-probe.ts` | A deterministic Think facet used only by the browser composition test. |
| `src/worker/actor.worker.ts` | The host: platform ports, sqlite boot order, root/facet placement, and alarm scheduler. |
| `src/offscreen/offscreen.ts` | The supervisor: spawns the worker, holds the session, forwards extension messages. |
| `relay/worker.ts` | The authless native Durable Object used only to prove the external relay seam. |
| `src/background.ts` | The service worker: offscreen lifecycle and `chrome.alarms` projection. |
| `src/popup/popup.ts` | Four buttons and an output pane. |
| `src/protocol.ts` | The types both TypeScript projects compile. It imports nothing. |
| `@mcp-b/do-runtime/browser` | The browser Request/`Response`-101 upgrade adapter; the runtime supplies `WebSocketPair`. |
| `@mcp-b/do-runtime` `HibernationMirror` | The process-local `HibernationHost` record shared by this example and the conformance embedders. |
| `@mcp-b/do-runtime/browser/message-port-websocket` | The WebSocket adapter carried over a `MessagePort`: the offscreen client and the worker's server side. |
| `public/manifest.json` | Copied verbatim into `dist/` by Vite's `publicDir`. |
| `wrangler.relay.jsonc` | Local-workerd configuration for the relay proof. |

Two `tsconfig`s, because `"DOM"` and `"WebWorker"` declare incompatible versions of
the same globals and no one project can check both halves:

```bash
# from the repository root
pnpm exec tsc -p examples/extension/tsconfig.page.json
pnpm exec tsc -p examples/extension/tsconfig.worker.json
```

## The boot order in `actor.worker.ts` is load bearing

Every step is where it is because moving it was measured to fail.

1. **Pass `platformTimer` as `ports.timer` and, if the actor may fetch,
   `platformFetch` as `ports.fetch`.** A port that read the installed globals
   would recurse once the actor scope replaces them.
2. **Set `globalThis.sqlite3ApiConfig` before `sqlite3InitModule()`.** It is read
   once, at bootstrap. Disabling the `opfs` and `opfs-wl` VFSes keeps the proxy
   workers this host does not use out of the picture; `opfs-sahpool` must stay
   enabled.
3. **Install sqlite and the pool with `installSqliteWasmHost`, *before*
   `installActorScope`.** The helper waits for a terminated predecessor to
   release the pool and makes SQLite roll back the transaction it left open.
   The driver's `installOpfsSAHPoolVfs`, which it calls, probes the other OPFS
   VFSes on the way in, and those probes arm watchdogs through the global
   `setTimeout`. Installing the actor scope first hands the actor's gate to a
   storage library.
4. **`installActorScope(globalThis, resolve)` where `resolve` throws.** One
   worker hosts one root, so "no container" cannot mean "outside any actor" — it
   can only mean the container was torn down mid-flight, and handing that
   continuation a raw timer would resume it ungated.
5. **Keep the hibernation mirror outside `place()`.** Each container writes its
   accepted sockets, tags, and attachments through `ports.hibernation`; its
   replacement receives `hibernation.snapshot()` as `webSockets` before the
   actor constructor runs.
6. **Consume `container.onBroken`.** A host that ignores it gets an actor that
   answers nothing and logs nothing.
7. **Boot the worker with one raw `postMessage` carrying the `MessagePort` in the
   transfer list.** A port is not a value capnweb can serialise. The DOM side
   opens capnweb directly; the actor side uses the runtime's `newRpcSession` so
   Workers `RpcTarget` values get the required prototype graft.

Two values here are permanent:

- `UNIQUE_KEY` — every `DurableObjectId` is derived from it and the id names the
  storage. Changing it silently orphans everything the extension has stored.
- `POOL_NAME` — it becomes an OPFS directory name, so it may not contain `/`.

## The hibernation boundary

`evict()` waits until `container.quiescence()` reports no armed timers,
`waitUntil` work, current input lock, or broken output gate. It then drops the
placement, closes that container's SQLite handle, and constructs a replacement
from the mirror. The offscreen document, actor Worker, `MessagePort`, raw socket,
and `AgentClient` stay alive, so there is no reconnect.

The mirror is intentionally in memory. Destroying the offscreen document also
destroys its Worker and both ends of the local transport; socket metadata cannot
resurrect a transport that no longer exists. That path creates a new Worker and
lets a new `AgentClient` connect, while OPFS preserves the durable state. A host
whose platform owns sockets outside the actor process can keep the same mirror
records at that outer boundary.

If such a host buffers frames during wake-up, it must construct and start the
replacement before flushing them. A container has no class instance to dispatch
to before `start()` completes.

## One holder per pool

An OPFS SAH pool takes an **exclusive** sync access handle on every one of its
files, so exactly one context in the extension may hold it. A Web Lock elects
that owner before the worker starts. Opening `offscreen.html` in a tab while the
real offscreen document is live gives the loser, immediately:

```
another extension page owns this Durable Object host
```

When you want to debug the page as a tab, close the offscreen document first
(`chrome.offscreen.closeDocument()` from the service worker's console).

## Deliberately not shown

- **More than one actor, and actor-to-actor calls.** One worker hosts one root
  here. A supervisor with several actors keeps a registry and routes
  `alice → bob` through itself, which is what `conformance/browser/host.ts` does
  and what the offscreen document would grow into.
- **Worker Loader / Code Mode.** No dynamic isolates.

## Agents compatibility boundary

The self-contained demo runs every Agents SDK surface that has a faithful local
substrate. Cloudflare-managed products remain explicit integration boundaries:

| Runs in this host | Needs a Cloudflare service or separate integration |
| --- | --- |
| HTTP and durable state | Workflows: a real Workflow binding and Workflow runtime |
| Hibernatable WebSockets and bidirectional state sync across same-Worker container eviction | Socket survival across Worker/offscreen destruction: a platform-owned transport |
| Decorated callable and streaming RPC | Production model providers and client/tool approval integrations |
| Think chat with a deterministic model: durable submit, Stop, partial persistence, and recovery across Worker teardown | |
| Alarm-driven `Agent.queue()` and root/sub-agent `Agent.schedule()` | Outbound email: an Email Routing send binding |
| Local sub-agents, nesting, restart, abort, and delete | |
| Stateless MCP server and tools | |
| Inbound `routeAgentEmail()` and `onEmail()` | |

## Rough edges

Written down because this example exists partly to find them.

- **The Agents SDK root entry eagerly imports Workers-only Node and email modules.**
  Vite maps the Node imports through `unenv`; `cloudflare:email` resolves to the
  package's `EmailMessage` data constructor, which sends nothing. The inbound test
  supplies a host-created `ForwardableEmailMessage`; its forwarding and reply
  methods refuse because the demo has no outbound Email Routing binding.
- **The hibernation mirror is not process durability.** It survives a container
  replacement inside this Worker. It cannot survive destruction of the Worker
  that owns the raw `MessagePort` socket; that lifecycle reconnects instead.
- **The facet entries repeat their dependencies.** Each facet is its own build
  pass (`vite build --mode counter-child`, `--mode think-probe`) with code
  splitting off, so the root worker, `counter-child.js`, and `think-probe.js` are
  self-contained (about 2.1 MB and 7.4 MB unminified for the two facets in this
  readable demo build). Each banner binds the complete chunk—including SDK
  internals—to that facet's async primitives. A chunk shared with another entry
  would bind to the root actor's instead, so `browserHost()` fails the build when
  a facet chunk imports one. A product build can minify them.
- **Vite emits the sqlite proxy workers even when they are disabled.** The driver
  references `sqlite3-opfs-async-proxy.js` and `sqlite3-worker1.mjs` through
  `new URL(..., import.meta.url)`, so both land in `dist/assets/` (~600 kB) even
  though `sqlite3ApiConfig` turns those VFSes off. The `sqlite3.wasm` binary is
  emitted correctly with no plugin and no `locateFile` override, which is the good
  half of the same mechanism.
- **A failed pool install deletes the pool directory when it can.** The driver's
  `installOpfsSAHPoolVfs` runs `removeVfs()` after a failed acquisition. Against a
  live holder the delete fails (`removeVfs() failed with no recovery strategy: …
  'removeEntry' …`), but on Chrome it succeeds when the holder is a terminated
  worker still releasing its handles: retrying the driver's install across that
  release lost the whole pool in 3 of 24 measured recoveries. `installSqliteWasmHost`
  waits until every file is released before installing, and after 10 s rejects
  with a `NoModificationAllowedError` instead of reaching the driver's cleanup.
- **Two uncoordinated creators can close a healthy document.** A trap for anyone
  who replaces the package's coordinator with their own: `onInstalled` and the
  popup's first message arrive together, both see no document, the loser gets
  "single offscreen document", and corpse recovery then closes the winner's live
  document. `OffscreenDocumentCoordinator.ensure()` single-flights creation and
  recovery for exactly this reason.
- **`chrome.offscreen.createDocument` can resolve before the document listens.**
  `offscreen.ts` registers its listener behind a top-level `await`, and a message
  sent in that gap is answered `undefined` rather than queued. The adapter's
  `ready()` pings until the listener answers, inside the same single flight, and
  replaces a document that stays mute past its timeout once.
- **`chrome-types` models `chrome.offscreen.Reason` and
  `chrome.runtime.ContextType` as types, not runtime enums.** The dotted form
  Chrome's own docs use does not compile; string literals do.

## Outbound MCP and browser async context

The e2e driver runs the built Agents MCP client against a local HTTP/OAuth
provider inside the actual extension CSP. It checks tool discovery and output
validation, concurrent authorization flows, SQL writes during gated callbacks,
and overlapping PKCE scopes. No AJV alias or `unsafe-eval` is needed.

Root and facet containers explicitly receive a native fetch outlet. Actor code
still calls the runtime's fetch wrapper, which owns output and response-body
gates. The fixture owns no production credentials and sends no external messages.

The Vite configuration enables compiler-assisted browser async context for actor
and SDK modules through `browserHost()`. See
[setup and limitations](../../docs/browser-async-context.md).
