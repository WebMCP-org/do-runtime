# Invariants and decisions

Source comments and conformance tests cite the numbered entries below (`§1.2`,
`§2.4`, `decision 8`). The numbers are stable: do not renumber, and add rather
than rewrite. Behaviour is pinned by the conformance suite; this document is
the index the citations resolve to, not a second specification.

Workerd line citations throughout the source use release `v1.20260713.1`, commit
`03c396e9b14ea5644dfcfb696086d8df040a4efc` of
[cloudflare/workerd](https://github.com/cloudflare/workerd). The conformance
oracle is pinned separately to release `v1.20261217.1`, commit
`12d79f4236ce9115700f348e7fb9dbd31246c6fc`.
The [workerd sync audit](workerd-sync.md) records the reviewed changes and
remaining host-engine differences. New source comments name their upstream
commit when the July line baseline no longer applies.

A few comments cite `divergence <n>` with n ≥ 100. Those numbers come from the
mechanical-substitution ledger kept while the port was written; each citation
restates the divergence in full where it appears, so the ledger is not needed
to read the code. The three that recur: **147** — resuming from a promise the
runtime does not own leaves the continuation with no input lock, so the next
storage call throws (`no input lock available in this context`); **149** — a
promise that can never settle is replaced by a named rejection, because a hang
nobody can observe is worse than an error; **154** — workerd metrics types
(`EventOutcome`, `waitUntilStatus()`) have no port, and failures they would
have carried are kept readable instead of logged.

## §1 — workerd invariants

### §1.1 Input and output gates

Every actor has its own input and output gates. The input gate is a refcount
with FIFO waiters; the output gate is a promise chain. They are different
mechanisms with different jobs.

### §1.2 Input-gate slices

Actor entry holds the input gate for the synchronous slice and the microtask
checkpoint it drains. Storage backpressure may retain that lock explicitly.
Ordinary outbound I/O releases it and resumes through a fresh gated slice.

### §1.3 Outbound I/O

An outbound operation that may expose confirmed state waits for required output
locks. Cross-actor RPC, fetch, and other host-provided asynchronous operations
use actor-owned I/O so the caller remains re-entrant while waiting and resumes
under its own container.

### §1.4 Synchronous SQLite

The SQLite-backed actor path executes locally and synchronously once admitted
to an actor slice. Storage and SQL still require the owning input lock.
Internal `_cf_` names remain reserved to the runtime.

### §1.5 Critical sections

`blockConcurrencyWhile()` uses a real nested `CriticalSection`. It blocks peer
entries, inherits through supported reentry callbacks, has the workerd
deadline, and permanently breaks the input gate on failure. Workerd discards
the caller with its isolate; this same-realm runtime rejects it with the same
typed `BrokenActorError` used to break and abort the placement.

### §1.6 Abort and breakage

Breaking either gate makes the container unusable, abandons pending work, and
refuses later entry. A subsequent request may create a fresh instance over
committed storage. JavaScript cannot synchronously terminate the slice that
called `DurableObjectState.abort()`; that difference is recorded in the
divergence table.

### §1.7 Writes and the output gate

Writes coalesce behind one output-gate obligation. A reply or outbound request
that could reveal the write waits until the corresponding commit is durable.

### §1.7.1 Transaction boundary

The implicit transaction spans storage awaits that retain the input lock and
commits at the checkpoint hand-off that releases it. An ordinary timer,
cross-actor call, or other released I/O ends the transaction before
resumption.

### §1.8 Alarms and WebSockets

Alarm delivery and accepted WebSocket frames are actor events. Classic sockets
dispatch listeners through the context captured by `accept()`; hibernatable
sockets dispatch `webSocketMessage`, `webSocketClose`, and `webSocketError`
through fresh entries on the owning container. Handler promises may overlap;
`blockConcurrencyWhile()` is the explicit serialization boundary.

Actor scopes expose a WebSocket prototype whose `close` accepts a pair half.
Agents wraps `close` on each managed connection to remember host rejection
and calls the prototype method to reach the original. A native browser or
Node method rejects a pair half as an illegal receiver. The actor prototype
keeps these methods separate from the host's network sockets.

The runtime owns `WebSocketPair`, tags, attachments, auto-responses, timeouts,
and the live per-container registry. A host that may evict a container mirrors
accepted sockets through `ports.hibernation` and passes them back through
`options.webSockets`; they are registered before the next constructor runs.
Pair construction is not tied to one event—using either half via `accept()` or
a 101 Response is the boundary. A closed socket stays in `getWebSockets()`, with
its tags, while its close handler's synchronous part runs, and leaves the list
one turn later. A socket that sent its own close is released, and `getTags()`
throws, only when that close completes after the close was dispatched. A
socket woken from hibernation is accepted again. Host extraction
with `upgradeWebSocket(response)` transfers the endpoint into a distinct host
socket that outlives actor eviction; the actor's retained reference becomes
inert. Host event delivery stays asynchronous. Application sends snapshot binary data before waiting for output
locks; automatic responses bypass unrelated output locks while preserving
earlier queued frame order.

An alarm interrupted by `ctx.abort()` reports `aborted` and normally retries.
`ctx.abort(reason, { retryAlarm: false })` abandons that alarm; a newer queued
alarm survives abandonment and restart.

For a committed move to a later alarm, `storage.sync()` waits for the
corresponding scheduling attempt to settle, including coalesced moves.
Deletion can finish without that wait. Abandonment holds the input gate,
flushes writes and either confirms a durable clear or republishes the
replacement before returning (workerd `b55dcfa6` and `7f905c44`).

### §1.9 `waitUntil`

`waitUntil` owns background tasks without using either gate as a serialized
event tail. Abort drains or abandons those tasks according to the container
lifecycle.

### §1.10 Facets

A facet is a separate actor identity with its own state, database, gates, and
descendant lifecycle. Facets in one tree share the root-owned synchronous tree
index. Breakage travels down to descendants, never up to the parent or
sideways to siblings.

### §1.11 Worker Loader

Worker Loader is a binding over a host-supplied isolate channel. `get()`
versus `load()` placement and caching belong to that channel, not
`ActorContainer`. Dynamically-loaded isolates cannot directly have storage;
durable state pairs a dynamic Worker with a facet.

### §1.12 `cloudflare:workers`

The package supplies the Workers module surface needed by hosted code and
fails closed for substrate features it cannot implement. `newRpcSession()`
reconciles the declared `RpcTarget` identity with Cap'n Web before opening a
MessagePort session.

## §2 — port invariants

### §2.1 One application-entry boundary

External methods enter through `ActorContainer.entry()` and non-method events
through `run()`. In-realm bindings use `resolveLoopback()`, which invokes the
raw instance only when the exact caller is the target; every other actor call
passes through the callee's entry and the exact current, transformed, or
structurally supplied caller's `awaitIo`. There is no serialized event tail,
method-family dispatch table, or off-tail exception list.

### §2.2 Worker placement is not actor identity

The runtime gives every actor or facet its own container. The host decides
whether a facet's callable target is local or a native remote capability.
Sharing a worker never means sharing gates, storage, or state.

### §2.3 Explicit actor scope

Timers, fetch, crypto, and host I/O are reached through the owning actor's
scope — `container.globals`, installed ambiently only where one realm hosts
one root (`installActorScope`). A raw host promise that application code must
await is wrapped once at its shared owner with `awaitIo`; it is not repaired
at every caller or by patching the realm. The await transform's tokenized
continuation marker is the sole exception: it republishes the context captured
from the exact slice, and readers ignore it once that context's lock is gone.
The same transform compiles `p.then|catch|finally(f)` on a native promise to
bind `f` to the registering context, so a detached reaction runs as workerd
runs it: in place while that context holds its lock, otherwise re-entered.
The opt-in browser async-context import patches `Promise.prototype.then` for
`AsyncLocalStorage` only, not for actor scope.

### §2.4 Storage contract

The public storage surface is the Workers TypeScript contract. Runtime
internals use a small synchronous `SqlDatabase` seam, with `node:sqlite` and
sqlite-wasm backends. A versioned browser-safe encoding preserves structured-
clone value semantics and remains backward-readable with legacy JSON rows. A
browser SAH pool holds only current actor/facet logical database names and
SQLite-owned companions. The runtime validates each name it opens but never
scans the pool at startup, so failing startup on an unknown name is the host's
obligation.

Concrete local providers expose a host-owned, versioned snapshot of every
database in one actor scope. Export and import require all handles closed; import
validates every image before replacement. A snapshot can seed a cold replica,
but it is not the time-indexed or continuously replicated Cloudflare service.

### §2.5 Fail-closed substrate boundaries

Point-in-time recovery, replication, actor-class stub serialization, and
unsupported module-scope Workers features throw named errors. They do not
return empty values or silently downgrade behavior.

### §2.6 Alarm ownership

One namespace scheduler owns `_cf_ALARM`, delivery, retry, backoff, and
abandonment. A host timer layer carries only a physical one-shot projection.
Facets have no independent alarm slot.

The projection retains active delivery deadlines through retry persistence and
abandonment, including deliveries whose entry was cancelled. Hosts acknowledge
a consumed wake only after the latest projection is accepted and runtime
activity has settled; timer-first delivery must leave a wake for worker recovery.
The library's projector waits on the latest projection and resends it first if
it failed, so an idle scheduler cannot leave an old failure standing.

Failed start or completion bookkeeping retries on that same scheduler's timer
with bounded backoff. A completed handler result stays with the pending cleanup,
so a failed abandonment notification or metadata write neither redelivers the
handler nor charges its retry count again. The retained alarm stays due for
restart recovery until cleanup is durable. Cancellation drops the retry with its
entry; a queued or replacement alarm keeps its own durable row. The scheduler's
co-located SQLite tests inject these failures at the target and database boundaries.

### §2.7 Facet lifecycle

The runtime owns stable ids, depth and name limits, start fencing, abort,
recursive clone, cascading deletion, durable deletion receipts, reference
epochs, and recovery after interruption. Per-id placement and abort tails are
shared by the root actor tree, so a parent deletion waits for already-started
descendant placements before physical removal or receipt clearing. The host
owns only placement and physical storage operations.

## Decisions

The repository also carries Rook's Agents SDK fork as a nested workspace under
`vendor/agents`. Its dependency direction is `Rook → Agents SDK fork →
do-runtime`; the runtime package does not import the SDK. Consumers use the
fork's built packages, so JavaScript and declarations come from one source and
consumer peer dependencies retain one identity.

1. Hold the input gate for the synchronous slice and its microtask checkpoint.
2. Retain it across storage backpressure only; `allowConcurrency` selects the
   released form. SQLite cache operations are immediate and produce no
   backpressure, including `deleteAll`; the public option is accepted without
   adding a hypothetical asynchronous cache branch.
3. Use workerd-shaped `CriticalSection` semantics rather than a mutex or
   queue.
4. Implement `blockConcurrencyWhile()` with that critical section and its
   deadline; reject its reachable same-realm caller with `BrokenActorError` when
   the section breaks the actor.
5. Use a promise-chain output gate and wait before externally observable I/O.
6. Treat a broken gate as fatal to the current container; rebuild from
   committed storage.
7. Bound implicit transactions by the same hand-off that releases the input
   gate.
8. Carry explicit actor scope through application-owned code and route raw
   host promises through `awaitIo`. Do not add a generic async-context shim or
   patch the realm with zones, beyond the opt-in
   [browser async context](browser-async-context.md) import. The compile-time
   await transform may republish only the exact context it captured, tokenized
   for one checkpoint and valid only while that context still holds an input
   lock. Promise reactions registered in transformed code capture it the
   same way.
9. No stream pump or generic remote-facet protocol in the runtime. Facet
   placement is the host's; direct actor hops use native capabilities.
10. Store per-connection host bridges by connection id. Never use the
    transform's actor marker to select a connection or save and restore a host
    bridge ambient across an `await`.
11. Run one conformance suite against real workerd, the Node backend, and the
    browser backend; assert unavailable substrate behavior rather than
    skipping it.
12. Prefer generic upstream seams; record every intentional divergence beside
    its implementation.
13. Preserve critical-section inheritance with the runtime's reentry-callback
    primitive where a nested call returns to the same actor context.
14. Implement the complete facet lifecycle. A broken facet leaves its parent
    and siblings alive.
15. Keep Worker Loader as a host binding over an isolate channel; it is not a
    facet-placement or sandbox-policy abstraction.
16. Port workerd behavior first and record every intentional semantic or
    substrate divergence in reference docs and conformance tests.
17. Preserve workerd's public structured-clone value semantics without
    depending on V8's private wire bytes, and fail closed where SQLite
    authorizer input is unavailable.
18. Reconcile Workers and Cap'n Web `RpcTarget` identity inside
    `newRpcSession()` before every session.
19. Version runtime storage per database file in `PRAGMA user_version`,
    brought forward at open by `src/util/sqlite-migrations.ts` before anything
    reads the file. Pending steps and the stamp commit as one transaction, and
    a step that issues transaction control of its own is refused by name; a
    stamp from a newer release refuses by name with the one remedy (upgrade
    the package), at open and again at snapshot import, where the operation
    that brought the file in is the one that fails; `hasCurrentSqliteTable`
    stays as the post-migration invariant check. The stamp is unreachable
    from application SQL because `SqlStorage` enforces workerd's pragma
    allowlist (`util/sqlite.c++:539-563`), which never included
    `user_version`. Application schemas are the application's own, migrated
    in constructors exactly as on Cloudflare — the Agents SDK's versioned
    `_ensureSchema` and Drizzle's `durable-sqlite` migrator run unchanged.
20. Treat `MessagePortWebSocketWireMessage` as a published wire format with
    two frames, `message` and `close`. Embedders relay it verbatim to extension
    clients, so a new frame type breaks them, and `connectMessagePortWebSocket`
    sends no `open` frame: each host opens its own end. The brokered API that
    once sent a private `open` frame (`serveMessagePortWebSockets` and
    `createMessagePortWebSocketConstructor`) was removed once the example moved
    to `serveBrowserWorker`'s `connect` and no consumer remained.
21. Lower only async functions and generators for browser async context with
    Babel's targeted plugins. Preserve optional calls on callable capabilities:
    a compiler-generated `.call()` would traverse a remote property. Delegate
    optional `super` callees to the injected gate module's bound-callable helper
    before async lowering so their receiver survives capture and the whole
    optional chain stays native. Preserve the SDK's native
    async-method identity and compose source maps for its method shells.

## Deliberate divergences

| Difference from production workerd | Contract here |
| --- | --- |
| Workerd owns socket transport retention across eviction internally | A local embedder mirrors socket references, tags, and attachment bytes through `ports.hibernation`, then rehydrates the next container through `options.webSockets` |
| JavaScript cannot terminate the currently executing slice | `abort()` breaks later storage and entry, but the calling method can still return |
| No common V8 byte serializer across Node and the browser | A versioned browser-safe structured-clone encoding preserves the public value types and reads legacy JSON rows |
| The runtime SQL seam omits the engines' native authorizer callbacks | Reserved `_cf_` identifiers are detected from tokenized statement text and may reject more than workerd |
| The pragma authorizer sees resolved arguments; the text-level port does not | Workerd's pragma allowlist is enforced per statement from tokenized text. A `pragma_*` table-valued function with a string or bound argument is authorized by pragma name only; identifier arguments stay covered by the reserved-name scan |
| Authorizer decisions that consult no regulator callback arrive with neither the regulator nor the authorizer | `ATTACH`, `DETACH`, the temp schema by keyword and by `temp.` qualifier (the action codes and the `dbName == temp` rule), `VACUUM`, and virtual-table modules outside upstream's four are refused from the leading keyword of each SQLite-decided statement, with workerd's own messages, through SQLite's identifier quoting. A leading `;` counts as trivia, because `node:sqlite` reports an empty first statement as part of the span it compiled. `EXPLAIN` in front of one still compiles, where upstream's authorizer refuses it |
| The `SQLITE_FUNCTION` allowlist is not ported | Every function the backend compiled is callable, where workerd denies all but 138 names — including build-detail readers such as `sqlite_version()` |
| The pinned SQLite engines lack workerd's default-expression and internal-function patches | Native callbacks alone cannot enforce these new restrictions; the [sync audit](workerd-sync.md#sqlite-engine-work-still-required) records observed engine behavior and the required follow-up |
| A native outbound WebSocket handshake cannot wait for storage confirmation | Actor-global `new WebSocket(url)` throws before opening the connection; pairs and host-owned transports, opened with `platformWebSocket`, remain supported |
| No native tracing observer | The default recorder is untraced. A host can install a recorder for its realm. Active spans follow native Node async context or transformed browser continuations. |
| `node:sqlite` exposes no `sqlite3_limit()` | Bound and returned strings and blobs enforce workerd's 8 MiB plus 34-byte limit; SQL-computed values that are never returned may exceed it. The browser backend sets the native limit. |
| A response BYOB reader cannot be re-gated after `read(view)` | BYOB readers throw; callers use a default reader or `arrayBuffer()` |
| A workerd facet alarm appears to schedule and then breaks asynchronously ([workerd#6810](https://github.com/cloudflare/workerd/issues/6810)) | This runtime refuses facet `setAlarm()` synchronously |
| A host may lose a physical wake between durable and platform timer writes | The host timer journals an opaque one-shot token before arming; the scheduler remains authoritative |
| Workerd's alarm outlet is in-process and throws before the local commit; it has no remote outlet | An outlet reached over RPC cannot throw synchronously, so a lost request can leave an alarm persisted but unscheduled until the actor is next placed. At that placement the package-original `AlarmOutlet.reconcile` hands the root's persisted alarm to the scheduler before the actor is constructed. `AlarmScheduler.hooks` then sets only a missing or later schedule, so no retry ladder or running delivery is reset |
| No jsg exception provenance in browser errors | An unclassified alarm failure stays retryable rather than being prematurely abandoned |
| Local SQLite has no Cloudflare PITR or read-replica service | Those APIs throw named errors; bookmarks remain development counters, not recovery points |
| Local SQLite has no libsql billing counters | SQL and ingest counters report returned rows and SQLite changes |
| Cap'n Web and the declared Workers module can create distinct `RpcTarget` identities | `newRpcSession()` reconciles them at the transport boundary |
