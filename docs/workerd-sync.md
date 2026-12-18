# workerd sync

The oracle is now pinned to `v1.20261217.1`
([`12d79f4236ce`](https://github.com/cloudflare/workerd/tree/12d79f4236ce9115700f348e7fb9dbd31246c6fc)),
with Workers types `5.20261217.1`. The July source line baseline and the
conformance date (`2026-07-01`, `nodejs_compat` and `experimental`) stay in place.

## December 17, 2026 audit

The [next release](https://github.com/cloudflare/workerd/compare/v1.20261216.1...v1.20261217.1)
adds 38 single-parent commits across 468 files (36,148 insertions and 2,881 deletions).
Both npm packages report the release commit above as their `gitHead`. The
[commit ledger](workerd-sync-2026-12-17.csv) continues the December 16 ledger.
The maximum compatibility date advances to December 31 and the schema adds
experimental `udpEgress` at ordinal 219. Neither changes the July test settings.

- [WebSocket writes](https://github.com/cloudflare/workerd/commit/61445c90199e093f5ec6ab9ecedca930803f6206).
  A raw host disconnect after a successful write closes the socket without a
  spurious error. The local write pump has no asynchronous KJ completion step.
  The separate TCP change in `8af68485d` falls outside the socket port.
- Testing the same [write and close paths](https://github.com/cloudflare/workerd/blob/12d79f4236ce9115700f348e7fb9dbd31246c6fc/src/workerd/api/web-socket.c%2B%2B#L1008-L1144)
  exposed existing differences. An actor must accept a pair half before it
  sends or closes. Validation precedes the repeated-close check. A close with
  no body reports 1005 on both ends. The MessagePort bridge maps that clean
  event to its normal close because explicit 1005 is invalid on the wire.
- [Entrypoint construction](https://github.com/cloudflare/workerd/commit/6bc4cfbd9f1a98a871496ea8776d3007461005de).
  The upstream TypeScript implementation is gated. Test the shared behaviour
  on all three base classes. Assigning `ctx` and `env` calls inherited setters,
  propagates errors they throw and leaves getter-only properties alone.
  Local classes keep their RpcTarget ancestry and still accept mock contexts.
- [Transient RPC targets](https://github.com/cloudflare/workerd/commit/05423555c44edd28487eac5e6ccfca5cf0f6759a).
  A callback rejected before admission leaves the shared shutdown error intact.
  Dispatch errors carry the actor ID. Only an in-flight callback holds local
  activity. Retaining an idle target does not prevent hibernation. Cap’n Web
  owns argument lifetimes here. The Rust bridge changes in `2614b6972` and
  `9c3f80281` do not add a local Cap’n Proto disposal protocol.
- The JSG error helper changes in `94517c7ac` require no change to SQLite,
  alarm delivery or input gates.

See the [upstream comparison](cloudflare-sync-2026-12-18.md#reproduce-the-upstream-comparison) to check both ledgers against a full Git clone.

## December 16, 2026 audit

The [release](https://github.com/cloudflare/workerd/releases/tag/v1.20261216.1)
and the npm `gitHead` fields for both packages agree. The
[range from October 31](https://github.com/cloudflare/workerd/compare/v1.20261031.1...v1.20261216.1)
contains **1,915 commits** (1,476 single-parent commits and 439 merges).
The endpoint diff spans 3,687 files, with 474,435 insertions and 68,215 deletions.

The [ledger](workerd-sync-2026-12-16.csv) uses the full Git history. Each
single-parent row lists the paths changed against its parent with rename
detection off. Merge rows record ancestry only. The initial shallow clone
missed three commits on a side branch, so use the full range when reproducing
the count. Triage used paths and subjects, with patch and test review for
selected runtime changes. The [integration report](cloudflare-sync-2026-12-16.md)
records verification and the separate SDK review.

### Alarm ordering and recovery

- [`b55dcfa6`](https://github.com/cloudflare/workerd/commit/b55dcfa6)
  fixes a window where SQLite has committed a later alarm but the scheduler
  still knows only the earlier one. If that delivery finishes or aborts, the
  replacement can be stranded. `storage.sync()` now waits for the request
  carrying the committed time, including a coalesced request. It can finish
  before a deletion reaches the scheduler, since a stale delivery checks
  storage. A failed move-later request still settles this wait. The earlier
  delivery can try again. Only a committed change or database reset can
  supersede a parked time. An open transaction or rolled-back savepoint cannot.
- [`7f905c44`](https://github.com/cloudflare/workerd/commit/7f905c44)
  makes abandonment hold the input gate and flush outstanding writes before
  inspecting the alarm. A matching alarm must be durably cleared. A different
  time must reach the scheduler before cleanup returns. Failures propagate
  so the scheduler can retry cleanup without repeating the handler. An actor
  abort releases even a stalled cleanup's lock. Hosts that only return a
  replacement time still have the local scheduler's fallback.
- A local restart exposed another race. We held the scheduler's reply for
  time 2, committed a deletion, aborted the actor and reopened the same
  on-disk database. The new placement set time 1. When the old reply arrived,
  it sent the parked deletion, leaving SQLite at 1 and the scheduler empty.
  A broken cache now refuses to issue a new precommit request or drain a
  parked time. Three new tests failed before this fix. In the disk probe the
  scheduler and SQLite both retained 1 after the old reply arrived. This
  cannot recall requests already handed off to a remote scheduler.
- The revised storage and container tests failed 23 cases before these ports.
  They cover rollback, cancellation, errors and out-of-order acknowledgments.
  An additional stalled reschedule exposed a retained lock during development.
  Two integration cases route terminal cleanup through a real actor and
  scheduler, reopen the scheduler database and check both outcomes. Workerd's
  backend-only `blockTransaction()` hook has no local equivalent.
- [`12846ed8`](https://github.com/cloudflare/workerd/commit/12846ed8) tests
  workerd's existing alarm deduplication. `ActorContainer.deliverAlarm()`
  now shares the outcome of a pending or running delivery with callers
  requesting the same time. A new time replaces only a pending delivery.
  Success waits for SQLite to flush the deferred deletion. A later delivery
  can run a same-time rearm queued by the scheduler. Writing an unchanged
  timestamp to SQLite alone issues no new scheduling request. Workerd's
  per-request cancellation and drain have no local equivalent.
- A delivery queued just before actor shutdown could read stale metadata
  and clear the replacement's alarm. `armAlarmHandler` now checks the
  cache before contacting the scheduler. Shutdown also releases callers
  waiting on a stalled reschedule or handler write. The placement removes
  each completed wait so a long-lived actor retains only active waits.

### SQL and Web APIs

- [`6bf27f03`](https://github.com/cloudflare/workerd/commit/6bf27f03)
  adds `cursor.close()` and `Symbol.dispose`. Closing ends the shared query
  without stepping it and keeps its column names and counters. Another actor
  cannot read or close a live cursor. The §1.4 row passed on the oracle and
  failed locally before the port. Local backends materialize rows before
  returning a cursor, so there is no live statement to lock a concurrent
  `DROP TABLE`. The suite checks counter stability across close, since the
  local read count measures rows yielded and workerd can read ahead.
- [`7e5a277b`](https://github.com/cloudflare/workerd/commit/7e5a277b)
  gives classic socket handlers a position among listeners. Reassignment keeps
  it, clearing it frees it, and the receiver is `globalThis`. The §1.8 row
  previously saw the handler last with an undefined receiver. A raw workerd
  test also confirmed that an own property defined directly over the accessor
  runs first. This port applies to `AcceptedWebSocket` in the runtime.
- [`62816f96`](https://github.com/cloudflare/workerd/commit/62816f96)
  resolves ordinary scheduler waits in the timer turn, as the fork already
  does. The §1.2 row exposed a separate difference on already-aborted signals.
  A reason of `null` now survives instead of becoming a DOMException.
  Cancellation after arming still uses the host listener. Workerd's KJ bridge
  can convert the reason on that path.
- [Blob sends](https://github.com/cloudflare/workerd/commit/1749c93c)
  retain their place ahead of later frames and close while the runtime reads
  their bytes. The shared probe sends a segmented Blob and closes before the
  read completes. Classic peers receive a Blob by default and can select
  `binaryType = "arraybuffer"`. Hibernation handlers and the MessagePort
  transport receive bytes.
- [bufferedAmount](https://github.com/cloudflare/workerd/commit/b58aedb7)
  counts payload bytes, including UTF-8 text and the selected part of a view.
  The mixed-frame probe queues 29 bytes. Local tests also hold the output gate
  and delay peer acceptance. After handoff to an external transport the runtime
  can only report additional buffering if that transport exposes it.
  A shadowed Blob size cannot change accounting, and a transferred
  endpoint no longer reports the host's outstanding writes.
- The classic read loop advances close under the input gate. A message
  ahead of the close can still send a reply. A hibernatable pair may
  also send a final frame in `webSocketClose` before answering close.
  `acceptWebSocket` requires an unused peer, so both halves cannot
  enter hibernation.

- [Classic socket limits](https://github.com/cloudflare/workerd/commit/46d3b421)
  apply to accepted pair halves and host transports. The shared probe
  holds 32,768 classic endpoints, admits a hibernatable socket and
  verifies that a completed handshake returns exactly two classic slots.
  Repeating `accept()` keeps the original `allowHalfOpen` flag. In a
  separate Node run with explicit GC, unreachable pairs were collected
  while the actor remained alive. The host owns new outbound connections.

### Tracing

- [`a14d809f`](https://github.com/cloudflare/workerd/commit/a14d809f)
  activates an existing span for a callback. `withActiveSpan` restores the
  enclosing scope even on a throw and leaves the caller responsible for
  ending the span. Ended spans can still parent new work. The local scope
  uses Node async context or the browser await transform. It has no native
  request ownership check for spans.
- [Span links](https://github.com/cloudflare/workerd/commit/8555115b)
  and [attribute arrays](https://github.com/cloudflare/workerd/commit/9a70081b8)
  use separate optional recorder methods. The §1.12 probes exercise active
  scopes, unread links on untraced spans, and conversion order. Host tests
  cover validation, the 512-element input limits, snapshotting and atomic
  attribute batches. The built-in OTLP recorder exports valid linked IDs.
  Array and link attributes stay out of that export because the host policy
  only approves scalar span attributes. The SDK's limits govern export.
  The fork still marks recorded exceptions as errors, unlike [`e5826625`](https://github.com/cloudflare/workerd/commit/e5826625).

### Reviewed differences and next probes

1. **Socket lifetime.** Check a pending close across two evictions
   ([`a0acfece`](https://github.com/cloudflare/workerd/commit/a0acfece)).
   Experimental [onHibernate](https://github.com/cloudflare/workerd/commit/84d8ee90)
   needs root-only dispatch, cancellation, storage flush and socket drain
   before the next placement. Local hosts do not dispatch it.
2. **Delivery guarantees.** [Stub retry options](https://github.com/cloudflare/workerd/commit/ce669838)
   are public. The fork still ignores them, including validation. Replaying
   a call without delivery claims can duplicate its effects.
3. **SQLite.** Workerd moved to 3.54.1 with a CTE fix. Node 24.11.1 uses
   3.50.4 and the browser uses sqlite-wasm 3.53.4. Check JSON subqueries,
   CTE depth and authorizer differences before moving either engine.
   [`6775f0a2`](https://github.com/cloudflare/workerd/commit/6775f0a2)
   reuses one savepoint name. Depth suffixes already preserve nested rollback.
   Restore `kvData` belongs to snapshot capabilities, separate from local
   cold snapshots.
4. **Gates and RPC.** [`86f3b950`](https://github.com/cloudflare/workerd/commit/86f3b950)
   avoids recursive KJ destruction. In a Node probe, holding the first lock
   across 100,000 later completed locks kept a waiter blocked. Release and
   cancellation both produced the expected outcomes. Keep the JS chain.
   The existing reentry tests cover the second callback in [`1a343eb9`](https://github.com/cloudflare/workerd/commit/1a343eb9).
   Check entry order for mixed fetch and method calls on one Cap'n Web stub
   before adopting any new transport assumptions.

Flags @202 through @218 and a maximum compatibility date of 2026-12-30 ship
with the release. Incoming Request.signal and the new module registry default
from November 17. RPC signal transfer and pending-call disposal default from
January 12, 2027. The local transport and compatibility policy remain unchanged.

## October 31 audit

The [official release](https://github.com/cloudflare/workerd/releases/tag/v1.20261031.1)
and [npm latest metadata](https://registry.npmjs.org/workerd/latest) agreed on
`1.20261031.1`, commit `8119fd824c29ba4a877824b01ebb0b5dbefe444c`, when checked
on October 31 (UTC); `@cloudflare/workers-types` latest was `5.20261031.1`. The
range contains **794 commits: 607 non-merge commits and 187 merges**. The
endpoint diff changes 1,535 files, with 166,732 insertions and 31,143 deletions.
Most of it is the experimental TypeScript streams implementation, Rust JSG,
async-trace instrumentation, the Rust server and the `workerd bench` tooling.
`compatibility-date.capnp` adds flags `@192` through `@201`; the maximum
compatibility date advances to November 7.

The [commit ledger](workerd-sync-2026-10-31.csv) records every SHA, its parents,
subject, changed paths, and disposition, using the same method as the October 9
audit. Commits touching Durable Objects, alarms, gates, SQLite storage, facets,
Worker Loader, hibernatable WebSockets and `ctx.exports` were read at their
patches and regression tests; the rest were dispositioned by path and subject.
Line citations below are at `v1.20261031.1`.

### Behavioral ports

| Upstream change | Local result and evidence |
| --- | --- |
| [Parked move-later alarm, `2093b5b1b`](https://github.com/cloudflare/workerd/commit/2093b5b1b) | `actor-sqlite.c++:475`: when a move-later alarm request completes, its parked time is dropped if a commit stored an earlier alarm meanwhile, since that commit schedules its own time. `#scheduleLaterAlarm` now does the same. The ported `actor-sqlite-test.c++` case (1 ms, 3 ms in flight, 10 ms coalesced, 6 ms with the commit held) failed before the fix with a stray `scheduleRun(10ms)` and passes after it. |
| [RPC exceptions behind the output gate, `0b348c30b`](https://github.com/cloudflare/workerd/commit/0b348c30b) | `worker-rpc.c++:2268` and `:2320`: an actor method's exception, sync or async, waits for the output gate as a result does, and a broken gate's exception replaces the method's. `entry()` and `bindReentryTarget()` now wait in a `finally`. A unit test holding the gate with a pending alarm write failed before the change for both a sync and an async throw. The §1.7.1/§2.6 abort rows now see the broken gate's error, which carries the abort reason, in the Node and browser lanes too, instead of the fixture's sentinel throw. |
| Hibernatable socket released after its own close | Measured on raw `workerd serve`, not attributed to one commit; see [getTags() and listing during webSocketClose](#gettags-and-listing-during-websocketclose). `tryReleaseNative()` (`web-socket.c++:1430`) runs when the socket's own outgoing close completes, and it releases the socket only if `initiateHibernatableRelease()` (`web-socket.c++:1665`, called from `global-scope.c++:995` just before `webSocketClose()`) has already marked the close dispatched. Through a `WebSocketPair` the own close completes when the socket's next event finishes its synchronous part. When that event is the echoed close, `getTags()` throws one turn after `webSocketClose()` returns. This happens from `v1.20261023.1`; `v1.20260815.1` never released the socket, and the lockfile has no binary in between. A message ahead of the echo takes the completion, so the socket is not released. A network peer's echo arrives after the write has already completed, so its tags also stay readable; locally, a pair whose other half was returned in a 101 `Response` counts as a network transport, and a close the handler sent before returning that `Response` completes when the half is coupled, as workerd's coupling pump reads it then. A close sent from inside `webSocketClose()` releases the socket. In every case the socket is still listed, with readable tags, during the handler's synchronous part. Locally, `WebSocket.close()` and the hibernation registry now track this release state, and a socket woken from hibernation is accepted again. Separately, a pair half's `accept()` now answers a close that was queued before it, as workerd's read loop does, so `webSocketClose` fires on the other half after a late `accept()`. The D6-D7 row, a new message-after-own-close row and two new network own-close rows (echo after `connect()`, and own close before the 101 is returned) pin this behaviour. |

The compatibility date is unchanged. Updating the oracle and ambient Workers
types does not opt local hosts into newer compatibility-date policy
(`pipe_to_backward_propagation` and `cache_option_preserves_cache_control` on
2026-11-17; `wasm_source_url_support` and `temporal` on 2026-12-01).

### Measured, no runtime change

| Upstream change | Disposition |
| --- | --- |
| [Input-gate timer scopes, `1fa562228`](https://github.com/cloudflare/workerd/commit/1fa562228) | Upstream kept one ordered timer queue, so an earlier outside timer waiting on the gate could hold back a critical section's own timer. Local timers are independent `Timer.afterDelay` calls, so the deadlock never existed. The `actor-block-concurrency-timer-test.js` case is now the §1.5 "outside timer" row and passes in every lane. The clock-clamping half has no local counterpart. |
| [EXPLAIN recompilation, `35780cd85`](https://github.com/cloudflare/workerd/commit/35780cd85) | `sqlite.c++:1519` `Statement::prepareForExecution()` recompiles a cached EXPLAIN across schema changes. The local SQL layer has no statement cache. The `sql-test.js` block is now the §1.4 "reused EXPLAIN" row and passes in every lane. |

### Reviewed host and protocol changes

| Surface | Disposition |
| --- | --- |
| Durable Object retries | [`01bb2e6de`](https://github.com/cloudflare/workerd/commit/01bb2e6de) adds an experimental per-stub `retry` option to `get()`. The oracle validates it: `TypeError` for non-numbers, `RangeError` for `maxRetries` outside 0–10 or `timeoutMs` outside 500–60000. Local `get()` ignores the option, so invalid values are accepted locally. Not ported, following the October 2 decision to make no retry claims. [`4be0c0167`](https://github.com/cloudflare/workerd/commit/4be0c0167) turns `@retryable` into `retryable()` in `cloudflare:durable-objects`, which has no local alias. The claim, replay and delivery-marking commits (`d834a15b0`, `f0105d9ef`, `2cc73f4ab`, `95daf1fed`, `2162c1af9`, `8da930c60`, `aa6b35682`, `1a7db17df`) need a retry service that is absent locally. |
| `onHibernate` | [`a6eaed5c8`](https://github.com/cloudflare/workerd/commit/a6eaed5c8), [`744706ac8`](https://github.com/cloudflare/workerd/commit/744706ac8) and [`5e395fc45`](https://github.com/cloudflare/workerd/commit/5e395fc45) add an experimental `onHibernate` symbol and its embedder dispatch. Local hosts never dispatch it. |
| Idle-actor cross-context actions | [`f24ceb77d`](https://github.com/cloudflare/workerd/commit/f24ceb77d) defers them instead of aborting, behind the `DEFER_CROSS_CONTEXT_ACTIONS` autogate. There is no local DeleteQueue. |
| Snapshots and location hints | [`d4969086a`](https://github.com/cloudflare/workerd/commit/d4969086a) gates `storage.snapshot()` behind `durable_object_snapshots`, and [`8e5c9b6ee`](https://github.com/cloudflare/workerd/commit/8e5c9b6ee) refuses it in facets. Locally both methods are absent. [`ec3982b2a`](https://github.com/cloudflare/workerd/commit/ec3982b2a) accepts `locationHint: "offpeak"` only with `offpeak_location_hint` or `experimental`; local hosts pass hints through, which matches the experimental oracle lane. |
| SQLite | [`9426fffe7`](https://github.com/cloudflare/workerd/commit/9426fffe7) raises `SQLITE_LIMIT_VDBE_OP` from 25,000 to 250,000. Local backends set only `SQLITE_LIMIT_LENGTH` (`node:sqlite` has no limit API), so the engine default applies, and upstream moved toward it. [`9eac3b2d6`](https://github.com/cloudflare/workerd/commit/9eac3b2d6) refreshes workerd's SQLite patches; the local engines do not carry them. [`2c8abc502`](https://github.com/cloudflare/workerd/commit/2c8abc502) forwards internal query ids, with no observable change. |
| Cluster storage | [`aa494794c`](https://github.com/cloudflare/workerd/commit/aa494794c) and [`2992f3f89`](https://github.com/cloudflare/workerd/commit/2992f3f89) cluster workerd processes and their alarms over a shared bucket, including `close(CloseReason)` notifications on the SQLite KV and metadata. Local `SqliteDatabase.close()` notifies no listeners; after teardown the aborted IoContext refuses further use. |
| Worker Loader and Wasm | [`169bd4afe`](https://github.com/cloudflare/workerd/commit/169bd4afe), [`6e8675b13`](https://github.com/cloudflare/workerd/commit/6e8675b13) and [`bc8e6bc99`](https://github.com/cloudflare/workerd/commit/bc8e6bc99) add `wasm_source_url_support`, enabled from 2026-12-01. [`fd1d71fac`](https://github.com/cloudflare/workerd/commit/fd1d71fac) adds the opt-in `wasm_esm_integration_builtins`. Compiling modules is the host's job here. |
| WebSockets | [`299cc29c6`](https://github.com/cloudflare/workerd/commit/299cc29c6) and [`9b2168f86`](https://github.com/cloudflare/workerd/commit/9b2168f86) change how locally coupled pumps fail and report. Only invocation outcomes change; WebSocket events are unchanged. |
| RPC | [`f7f0a918b`](https://github.com/cloudflare/workerd/commit/f7f0a918b) and [`e0f971b6c`](https://github.com/cloudflare/workerd/commit/e0f971b6c) concern RPC `AbortSignal` transport behind an experimental flag, and [`1efc2db24`](https://github.com/cloudflare/workerd/commit/1efc2db24) releases the pipeline on rejected promises. Cap'n Web owns both locally. [`ec9f0e9f9`](https://github.com/cloudflare/workerd/commit/ec9f0e9f9) stops a legacy callee's stack leaking to an enhanced caller under `enhanced_error_serialization`; local errors do not travel as V8 serializer host objects. [`0ddf04f33`](https://github.com/cloudflare/workerd/commit/0ddf04f33) types the failure of `IoContext::run()` without a request. Local runs always come from a host event. |
| Types | [`d7356c821`](https://github.com/cloudflare/workerd/commit/d7356c821) ungates `ctx.mapVirtualHost()`. [`81ba6e861`](https://github.com/cloudflare/workerd/commit/81ba6e861) types `SqlStorageCursor.next()` as `IteratorResult<T, undefined>`, which the local cursor already returns. Both arrive with the types pin. |

### Security review

[`1f18c628f`](https://github.com/cloudflare/workerd/commit/1f18c628f) cages
Blob payload pointers relative to the V8 heap, and
[`b1fa66610`](https://github.com/cloudflare/workerd/commit/b1fa66610) and
[`dbe8f821b`](https://github.com/cloudflare/workerd/commit/dbe8f821b) replace
bare references captured by continuations with weak handles.
[`66a64f3a9`](https://github.com/cloudflare/workerd/commit/66a64f3a9) fixes
destructors that throw during unwinding. All four are native memory-safety
work with no JavaScript analogue, because local objects are owned by the
JavaScript GC.

### Toolchain

`wrangler` was refreshed to 4.156.0, the latest release, published October 29
and outside the release-age gate. The lockfile moved only the intended graph:
workerd and its platform packages, Workers types, wrangler, and wrangler's
miniflare `5.20261023.3-beta` (with its nested workerd `1.20261023.1`), plus
sharp `0.35.5` and undici `7.30.1`. rolldown, vite and babel are unchanged.

### Focused validation

The alarm regression failed before the `2093b5b1b` port, and the sync and async
RPC-exception tests failed before the `0b348c30b` port; all pass afterward. On
the new oracle the D6-D7 hibernation row failed in the workerd lane until the
expectation and the local release were updated. The two measured rows passed in
every lane without runtime changes. Typechecking against Workers types
`5.20261031.1` required `Cursor.next()` to declare `IteratorResult<T, undefined>`.
Integrated runtime validation then passed: 1,086 unit tests; 86 workerd, 86 Node,
and 101 browser conformance/smoke tests; 86 tests in each transformed Node and
browser lane; `pnpm typecheck`; and `pnpm check:oracle`.

### getTags() and listing during webSocketClose

These rows ran the real `conformance/fixtures/probe.ts`, bundled, under raw
`workerd serve` with a front worker. Each binary ran 8 times, and every run of
every row produced the same output. "Sync" is read inside the handler before it
awaits; "after a turn" is read after `scheduler.wait(10)` inside the same
handler.

| Row | Binary | Sync: listed / tags | After a turn: listed / tags |
| --- | --- | --- | --- |
| D5/B4 peer close, answered from webSocketClose (pair) | 0815, 1023, 1031 | yes / `["socket"]` | no / throws |
| D6-D7 own close, then echo (pair) | 1023, 1031 | yes / `["socket"]` | no / throws |
| D6-D7 own close, then echo (pair) | 0815 | yes / `["socket"]` | no / `["socket"]` |
| D6 message after own close: message, then close (pair) | 1023, 1031 | yes / `["socket"]` for both | no / `["socket"]` for both |
| Network peer close, answered from webSocketClose (eviction row shape) | 0815, 1023, 1031 | yes / tags | no / throws |

On 0815 the message row's close arrived as 1006, unclean. A second probe on
1031 drove the same socket over a real network connection. An own close
followed by the echo kept the tags (`net:own`), and so did an own close with a
message ahead of the echo (`net:ownThenMsg`). A peer close answered from
`webSocketClose()` released the socket (`net:peer`). Microtask reads inside the
handler always matched the sync reads. A third probe on 1031 closed the accepted
half before returning the 101 (`netCloseBeforeReturn`): the tags were kept
through the echo, so the own close completes when the Response couples the
pair, and a late `accept()` on an in-actor pair auto-replied to a queued close
(`lateaccept`), firing `webSocketClose` with 4002. Both are ported; a reversed
pair (accepted `pair[0]`, returned `pair[1]`) behaves the same.

Three further differences measured in the same probe are not ported here and
stay open: `close()` with no code delivers 1000 on a pair or coupled socket
where workerd delivers 1005; after `webSocketError` the socket stays listed with
`readyState` 1 and `close()` sends a frame, where workerd unlists it after a
turn, reports 2 and ignores `close()`; and a message handler that runs after
the socket's own close sees `readyState` 3 where workerd reports 2.

**Method caveat.** The vitest-pool-workers lane does not show the sync values.
Its wrapper (`test-internal.mjs`) runs a Durable Object handler only after
`enqueueInvocation` and `await this[kEnsureInstance]()`, so the handler starts
at least one I/O turn late. By then a pair socket has already left the list
and may already be released. `conformance/suite/hibernation.spec.ts` therefore
asserts sync-handler values only outside the workerd lane, and asserts
after-a-turn values in every lane.

## October 9 audit

The [official release](https://github.com/cloudflare/workerd/releases/tag/v1.20261009.1)
and [npm latest metadata](https://registry.npmjs.org/workerd/latest) agreed on
`1.20261009.1`, commit `a3985499a5f7820cf72f39aba486120383e6580c`, when checked
on October 9 (UTC). The range contains **124 commits: 97 non-merge commits and
27 merges**. The endpoint diff changes 354 files, with 14,017 insertions and
6,526 deletions. Most of it is the experimental TypeScript streams
implementation, the V8 startup-snapshot pipeline, and Rust test relocation.
`compatibility-date.capnp` is unchanged; only the maximum compatibility date
advances, to October 16.

The [commit ledger](workerd-sync-2026-10-09.csv) records every SHA, its parents,
subject, changed paths, and disposition, using the same method as the October 2
audit: every subject and path list screened, applicable patches and regression
tests inspected, and endpoint diffs checked so intermediate states do not
become port work.

### Behavioral ports

| Upstream change | Local result and evidence |
| --- | --- |
| [Span context, `ec93d7032`](https://github.com/cloudflare/workerd/commit/ec93d7032be4a00e7a2e557a4deb2374d82e1136) | The no-op `Span` now has `spanContext()`. It returns a fresh plain object with workerd's all-zero, invalid identity: a 32-digit `traceId`, a 16-digit `spanId`, and `traceFlags: 0`. Mutating one result does not affect the next, and the value survives `end()`. The oracle returns exactly this for `startSpan()` and `enterSpan()` spans, and `getActiveSpan()` is `undefined` outside a span, as it is locally. The shared conformance row failed in Node with `span.spanContext is not a function` before the port and passes in all lanes. Real trace and span IDs need a tracing observer, which remains outside the local no-op contract. |

The compatibility date is unchanged. Updating the oracle and ambient Workers
types does not opt local hosts into newer compatibility-date policy.

### Reviewed host and protocol changes

| Surface | Disposition |
| --- | --- |
| Durable Object snapshots | [`b6e4e7700`](https://github.com/cloudflare/workerd/commit/b6e4e770086682c02a482fbee8808b8302455acf) adds `storage.snapshot()` and `storage.onNextSessionRestore()` only under the `experimental` flag. [`b68e96c29`](https://github.com/cloudflare/workerd/commit/b68e96c29) adds the opaque capability transport. The oracle lane enables `experimental`, so both methods exist there. A probe measured `snapshot()` rejecting with "This Durable Object's storage back-end does not implement snapshots." `onNextSessionRestore("…")` rejects with the existing point-in-time-recovery error. Locally both are absent. No local backend can capture or restore a snapshot, so this is recorded rather than shimmed. |
| WebSockets | [`713da3aed`](https://github.com/cloudflare/workerd/commit/713da3aede32b71bc2826b5cabc8b34b50356193) and [`dfaadb370`](https://github.com/cloudflare/workerd/commit/dfaadb37038446712956294bec6a8e99e346858c) fix a use-after-free when a client `new WebSocket(url)` `open` listener throws. The read loop stops once another path closes the incoming side, and the native socket is released without waiting for the peer. The only application-facing path is `initConnection()`, which is client-only. Local actors refuse outbound `new WebSocket(url)` before native construction, and other client sockets are host WebSockets. Accepted, paired, and hibernatable socket semantics are unchanged. |
| Tracing and observability | [`fetch_setup` spans, `64de5d4aa`](https://github.com/cloudflare/workerd/commit/64de5d4aa), Python spans, tail-stream session sizing, and isolate metrics (script sizes, generated code sizes, V8 histograms, isolate UUID) feed native observers. The port has no span or isolate observer. |
| Distributed Durable Object retries | `c920a4500`, `8c3e9ec27`, and `c39bb251f` add temporary diagnostics for candidate retry changes, exhaustion time, and stop reasons. `1c9a606e7`, `50dcd4b65`, and `5d14d6cb3` extend retry tests. Local calls have no claim or replay protocol, as recorded on October 2. |
| `ctx.cache.invalidate()` | [`421e81dc8`](https://github.com/cloudflare/workerd/commit/421e81dc877c74cdd1e015352900878a96169fc9) adds a method beside `purge()`. Its default implementation throws. The local `cache` export is already a boundary that throws on any member access, so `invalidate` fails at the same point. The type arrives through Workers types. |
| Streams | 24 commits refine the TypeScript streams implementation behind the experimental `typescript_implemented_streams` flag: tee, `from()`, async iteration, queue totals, transform enqueue, and detached writable sinks. Local streams are host WHATWG streams, and the flag is not enabled locally. |
| Native runtime, products and types | The V8 startup-snapshot pipeline (`STARTUP_SNAPSHOT` autogate), JSG NonCoercible wrapping, cppgc allocation reporting, GC exception containment, own-util removal, Rust/KJ/capnp updates, Bazel 9.3, D1 JSRPC normalization, Flagship types, `ReadonlyMap`/`ReadonlySet` RPC types, and Node global declaration fixes are native substrate, separate products, or ambient types supplied by the pin. |

### Security review

[`713da3aed`](https://github.com/cloudflare/workerd/commit/713da3aede32b71bc2826b5cabc8b34b50356193)
is a native use-after-free in a C++ read loop. It has no JavaScript analogue
because local socket references are GC-owned.
[`2df1f8514`](https://github.com/cloudflare/workerd/commit/2df1f8514) contains
exceptions thrown by IoOwn release during V8 GC, which has no local
counterpart.

### Toolchain

`wrangler` was refreshed in range to 4.148.0. The 4.149.0 release was inside
the repository's release-age gate when checked. `@cloudflare/vitest-pool-workers`
0.23.0 has the same dependencies as 0.22.0 and adds a deprecation notice: the
package was renamed to `@cloudflare/vitest-plugin`. All conformance lanes pass on
0.23.0. Migrating to the renamed plugin is separate follow-up work.

### Focused validation

The `spanContext` row failed in the Node lane before the port and passed on the
`1.20261009.1` oracle. Integrated runtime validation then passed: 1,022 unit
tests; 83 workerd, 83 Node, and 96 browser conformance/smoke tests; and 83 tests
in each transformed Node/browser lane.

## October 2 audit

The oracle was pinned to `v1.20261002.1`
([`51a48a5bb786`](https://github.com/cloudflare/workerd/tree/51a48a5bb7863fbeab791358bee8dff22c3ce83f)),
with Workers types `5.20261002.1`, and the audit covered the previously unaudited
[`v1.20260907.1...v1.20261002.1`](https://github.com/cloudflare/workerd/compare/v1.20260907.1...v1.20261002.1)
range.

The [official release](https://github.com/cloudflare/workerd/releases/tag/v1.20261002.1)
and [npm latest metadata](https://registry.npmjs.org/workerd/latest) agreed on
`1.20261002.1`, commit `51a48a5bb7863fbeab791358bee8dff22c3ce83f`, when checked
on October 2. The source audit starts at September 7, rather than the September
11 oracle pin, to include the four days that had only been conformance-tested.
The range contains **688 commits: 537 non-merge commits and 151 merges**. The
endpoint diff changes 1,013 files, with 89,535 insertions and 16,719 deletions.

The [commit ledger](workerd-sync-2026-10-02.csv) records every SHA, its parents,
subject, changed paths, and disposition. History was fetched without a shallow
boundary; `git log --full-history` preserves merged changes. Every commit's
subject and changed paths were screened. Applicable source patches, callers,
and regression tests were inspected, then checked against endpoint diffs so
reverts and intermediate implementations do not become separate port work.
The ledger distinguishes this scope review from the behavioral ports below:
it does not claim that every line of a native engine or unrelated product was
translated or independently verified.

### Behavioral ports

| Upstream change | Local result and evidence |
| --- | --- |
| [SQLite row limit, `1b9b6ea02`](https://github.com/cloudflare/workerd/commit/1b9b6ea023367d92591c1b51658d89eca4b41a23) | The shared length constant is now `8 * 1024 * 1024 + 34`, including upstream's V8 serialization allowance. It feeds both the WASM native `sqlite3_limit` call and Node's bound/returned-value checks. The upstream large-key regression failed at 8,000,000 bytes before the port. The shared oracle probe accepts exactly 8 MiB + 34 and rejects the next byte in workerd, Node, and the browser. Node's existing inability to constrain aggregate rows or unreturned computed values remains a host limitation. |
| [Sticky gate notifications, `275f7b2a4`](https://github.com/cloudflare/workerd/commit/275f7b2a47e95109c9d51a2b8ee6fc5ef7ff4782) | `OutputGate.onBroken()` permits multiple observers. Existing observers receive the first failure; observers registered after another failure receive the latest exception. The second-observer upstream regression failed before the port. The obsolete SQLite-test harness workaround for the one-observer restriction was removed. InputGate already supported multiple observers and retained the latest exception; no new gate abstraction was needed. |
| [Tracing span updates, `1f6faa79b`](https://github.com/cloudflare/workerd/commit/1f6faa79bc3dfc266c3bc1d2f9149699e6c5f819) | The existing no-op tracing surface now has chainable `updateName()` and `setStatus()`. `setStatus()` validates `unset`, `ok`, and `error`, including on an ended span. The shared conformance row measures the same synchronous contract in all three runtimes. Native span-update delivery, observers, and asynchronous tracing propagation remain outside the local no-op contract. |

These changes retain the existing compatibility dates. Updating the oracle and
ambient Workers types does not automatically opt local hosts into newer
compatibility-date policy.

### Reviewed host and protocol changes

| Surface | Disposition |
| --- | --- |
| Actor storage, transactions, Sync-KV, alarms | Endpoint changes outside the length limit are span tags, native ownership, or diagnostics. [Weak transaction/context captures, `1c246981e`](https://github.com/cloudflare/workerd/commit/1c246981e264c05b623c692b1773baafc5d61b24), [owned actor/alarm keys, `7b1bf6ed6`](https://github.com/cloudflare/workerd/commit/7b1bf6ed627f4993fe8b1cce5d02e94a834df54b), and [Sync-KV prefix move, `1c21cdb55`](https://github.com/cloudflare/workerd/commit/1c21cdb558aa43fe37435e1a2d8bceadc9bce39a) repair borrowed C++ lifetimes; local immutable strings and GC-owned contexts already retain those values. [In-memory alarm cancellation, `5d450132f`](https://github.com/cloudflare/workerd/commit/5d450132f6e3b69616d8609d74f4e1fb784c23e1) avoids destroying a running KJ callback; JavaScript promises do not have that destruction behavior, and the local scheduler owns completion/replacement bookkeeping. |
| SQLite VFS and observers | [Open-time VFS exceptions, `7d9d512c9`](https://github.com/cloudflare/workerd/commit/7d9d512c96e5f150b576c570652c434013fd4a45), [internal database context, `757419a73`](https://github.com/cloudflare/workerd/commit/757419a73abd634d278b5c8db2a52a4d2bd1abe2), [prepare-failure query events, `42a71fe42`](https://github.com/cloudflare/workerd/commit/42a71fe42268ef9af0ce489a22e21eb1eb33f85f), and Sentry routing change workerd's native VFS/observer channel. Local driver-open failures already propagate; the port has neither that VFS exception tunnel nor a SqliteObserver/Sentry delivery backend. The previously documented function/default-expression authorizer gap remains unresolved. |
| Facets | [Facet access timestamp lifetime, `95edab081`](https://github.com/cloudflare/workerd/commit/95edab081eef9c3517ee499a701b80d6b70d1c1f) shares a root-owned allocation so a surviving native facet channel cannot dereference a destroyed parent. Local facets already use explicit owned contexts and a root-owned tree index. There is no native expiration timestamp or borrowed parent pointer to repair. Facet limits, clone/delete semantics, and storage ownership are unchanged in the endpoint diff. |
| Worker Loader | Its API source has no endpoint change. [Shared module source ownership, `a745140dc`](https://github.com/cloudflare/workerd/commit/a745140dc8543085dabdf13cbfd9c2e233556924) and promise-returning native synthetic-module callbacks change JSG compilation ownership; local WorkerSource retains JS strings, copied byte inputs, and compiled modules. Server loader linking now includes configured Workflow namespaces, whose service is not implemented here. |
| WebSockets and hibernation | The sole WebSocket implementation change [narrows abort-task logging, `d8b5cacc5`](https://github.com/cloudflare/workerd/commit/d8b5cacc599c7323baef800ad3f0506c8ee0e916). [Hibernatable socket count, `d07b3e558`](https://github.com/cloudflare/workerd/commit/d07b3e55822c3e0c3e605e058d3aa950cccfb00b) is native embedder introspection that avoids waking parked wrappers. Local registry/mirror entries already hold live references and have no native wakeup operation. No application-facing frame, close, attachment, tag, or auto-response semantic changed. |
| Wait-until and eviction | [Task lifetime handles, `718f53105`](https://github.com/cloudflare/workerd/commit/718f53105ec99d2f9f0c88b66316e6b611fa2a2f) add an optional host-supplied tracker attached until each task settles/cancels. Local `waitUntilTaskCount()`, `quiescence().pendingWaitUntil`, and `drainWaitUntil()` already expose task lifetime. There is no local timed idle-eviction service or bounded per-task protection policy to port. The final `durable_object_io_tasks_prevent_eviction` enable date is October 1: `1132cf4b1` temporarily moved it and `50226a61a` reverted that move. |
| Final request cleanup | [`6cd3cd4f6`](https://github.com/cloudflare/workerd/commit/6cd3cd4f6c391d4980d66912a6756183f64f64d9) cancels stateless final-context work before reporting the request outcome. `38a710968` gated it and `d099c3f21` removed the rollout gate; the endpoint still excludes shared actor contexts. Local actor `waitUntil` therefore retains its existing lifetime. |
| Distributed Durable Object fetch/RPC retries | The STOR-5489/STOR-5615 sequence adds owned replay plans, payload eligibility, retry-token claims, predecessor/committed-failure classification, replay-memory budgets, attempt observers, configurable counts/timeouts, property-read retries, cancellation, and output-gate coordination. Claim placement moves before construction in `f6cc0d14c`, then back after construction in [the final design, `354a44cfd`](https://github.com/cloudflare/workerd/commit/354a44cfdda95115b6931d30d7f493915826441b). Local calls have no claim/deduplication or replay protocol. Repeating them after an arbitrary error could duplicate side effects, so none of this sequence is approximated with generic retries. |
| `@retryable` | [`bc75cc988`](https://github.com/cloudflare/workerd/commit/bc75cc988c6c0945ace821db0b9267d3206dd479) adds a standard method decorator in the new `cloudflare:durable-objects` module; [`946ff26b0`](https://github.com/cloudflare/workerd/commit/946ff26b028f644960e8d2d7f8bc5f1c4e788654) carries its marker to the retry-token claim. That module has no local alias, so use already fails closed at resolution. No no-op decorator is exported and no retry support is claimed. |
| Native streams and RPC transport | The range changes BYOB ownership, tee/backpressure, transform settlement, compression chunks, stream adapter teardown, prototype-pollution protection, and [RPC stream cancellation, `d1cee9e1c`](https://github.com/cloudflare/workerd/commit/d1cee9e1cc2ccfef3e3d5807a39c3ddce616831f). The runtime uses host WHATWG streams and Cap'n Web rather than workerd's KJ pumps/Cap'n Proto stream membranes. [Pipe abort algorithms, `fdfeb0431`](https://github.com/cloudflare/workerd/commit/fdfeb04318a0ed9544e101c73f6b72f98cba9a81) reinforce the native stream implementation; the locally owned cancellation paths already use the private dependent signal in `onAbort`. Gated BYOB remains explicitly unsupported. |
| Separate services and native runtime | Workflow exports/createBatch/subscription types, Docker Containers, TCP/UDP/TLS/connect handlers, shared memory cache, R2, Workers AI, Browser Run, Analytics SQL, and artifact bindings require separate host services. New ambient declarations arrive through Workers types. Node compatibility, Python/Pyodide, JSG/V8/cppgc, Rust/KJ event-loop and CLI changes remain native host implementations. The full ledger records each commit, including tests, build changes, releases, and merges. |

### Security review

The security-labelled commits were inspected independently of their path
classification. [AsyncResource creation-context binding, `66b794d36`](https://github.com/cloudflare/workerd/commit/66b794d363157eaebd4e81392b8dd817abc57ba3)
changes `AsyncResource.bind()` and `runInAsyncScope()`; the browser shim already
rejects `new AsyncResource()` by name. Its documented Node-like
AsyncLocalStorage contract is unchanged. [Reentrant rejection-handler lifetime,
`d9e597e34`](https://github.com/cloudflare/workerd/commit/d9e597e347f0c835a23241de9600e0655c00ce4d)
fixes workerd's V8 warned-rejection table, absent locally. [Encrypted DER export,
`ea2f6d1fa`](https://github.com/cloudflare/workerd/commit/ea2f6d1fae8deba6bc9d536d9ae0c78316515977)
fixes workerd's Node crypto implementation, also absent locally. Native wrapper
identity checks and serializer pointer ownership were checked alongside these;
local JavaScript wrappers carry no cppgc pointers or V8 serializer externals.

### Focused validation

The changed gate regression failed before implementation and passed afterward;
217 gate, actor-SQLite, and Worker Loader unit tests passed together. The
8,000,000-byte SQLite regression failed before implementation and passed
afterward; 143 SQLite-KV, actor-SQLite, and WASM-backend tests passed together.
The SQL conformance file passed all 14 tests in each of workerd, Node, and the
browser, including the exact new length boundary. These unit selections overlap
and are not an aggregate count. Integrated runtime validation then passed: 1,021 unit tests; 82 workerd,
82 Node, and 95 browser conformance/smoke tests; and 82 tests in each transformed
Node/browser lane. Package and SDK validation are tracked separately from this
runtime audit.

## September audit

**September 11 re-pin.** The oracle was pinned to `v1.20260911.1`
([`925464ba9fe5`](https://github.com/cloudflare/workerd/tree/925464ba9fe5751e4468626ce77f7a5810df274f)),
with Workers types `5.20260911.1` and `@sqlite.org/sqlite-wasm` `3.53.4-build1`
(SQLite 3.53.4), since 0.8.2. Conformance was re-validated on those pins, but the
[`v1.20260907.1...v1.20260911.1`](https://github.com/cloudflare/workerd/compare/v1.20260907.1...v1.20260911.1)
upstream range had not yet been source-audited. The October 2 audit above now includes it.
A direct probe on SQLite 3.53.4 reproduced the default-expression findings below,
so the [engine work](#sqlite-engine-work-still-required) is unchanged.

The oracle and Workers types were pinned to `1.20260907.1` and `5.20260907.1`.
This audit compares the source-comment baseline
[`v1.20260713.1`](https://github.com/cloudflare/workerd/tree/03c396e9b14ea5644dfcfb696086d8df040a4efc)
with [`v1.20260907.1`](https://github.com/cloudflare/workerd/tree/beb7bd5c370d898e5ea81947aaa80ba5f48cd47e).
The [full comparison](https://github.com/cloudflare/workerd/compare/v1.20260713.1...v1.20260907.1)
contains 1,114 commits and a net diff of 1,408 files, 151,669 added lines and
38,177 removed lines. The previous oracle,
[`v1.20260820.1`](https://github.com/cloudflare/workerd/compare/v1.20260820.1...v1.20260907.1),
accounts for 408 of those commits.

The review indexed the commit history and changed paths, then inspected added
and removed lines, callers, and upstream regression tests for the surfaces this
runtime implements. The wider July range catches missed ports that an oracle
version bump alone would not reveal. Native V8/JSG machinery, third-party
engines, build infrastructure, and separate Cloudflare products are classified
below; their implementation lines are not a TypeScript porting checklist.

History was fetched without a shallow boundary. Path histories use
`git log --full-history --no-merges`; ordinary history simplification hid some
merged changes. Endpoint diffs determine the final behavior, including reverts
and restorations. Commit author dates alone do not establish release inclusion.

The [September 7 release diff](https://github.com/cloudflare/workerd/compare/v1.20260906.1...v1.20260907.1) adds only the release stamp and raises the maximum compatibility date from September 13 to September 14. All behavioral changes below were present in the September 6 tree.

## WebSocket close-code correction (September 10)

The server socket validator had copied the browser-only `pedantic_wpt` branch.
The pinned oracle does not enable that opt-in flag: `1001`, `1002`, `1008`,
and `1011` all close successfully. The shared `D6-D7` conformance probe now
checks those codes plus reserved `1004` and `1015` in every lane. It passed
workerd and reproduced `InvalidAccessError` in Node before the validator fix.
The runtime now accepts 1000–4999 except 1004, 1005, 1006 and 1015, matching
[the pinned workerd implementation](https://github.com/cloudflare/workerd/blob/beb7bd5c370d898e5ea81947aaa80ba5f48cd47e/src/workerd/api/web-socket.c%2B%2B).

## Changes brought into this runtime

| Area / upstream change | Local result and regression evidence |
| --- | --- |
| [Alarm abort retry control, `67dd86ade`](https://github.com/cloudflare/workerd/commit/67dd86ade) | `abort(reason, { retryAlarm: false })` marks a terminal alarm abort. Default/true remains retryable. Delivery checks the original context reason as well as the immediate error and reports `aborted`, including when the JS handler returns after calling abort. Shared oracle tests exercise both retry choices. |
| [Alarm abandonment, `67dd86ade`](https://github.com/cloudflare/workerd/commit/67dd86ade) | Terminal and exhausted aborts perform abandonment. A queued replacement survives cleanup and restart; cleanup cannot delete a different entry that replaced the old one. The new restart assertion initially lost the durable alarm despite a live in-memory timer. |
| [Aborted context admission, `e7b2192`](https://github.com/cloudflare/workerd/commit/e7b2192) | Recheck abort after acquiring the input lock, refuse entry, and release the acquired lock. A regression aborts while admission is queued, then verifies the next waiter can enter. Supplied lock ownership follows the same refusal path. |
| [Real abort algorithms, `8652427e1`](https://github.com/cloudflare/workerd/commit/8652427e1), [`a35f6b8cf`](https://github.com/cloudflare/workerd/commit/a35f6b8cf) | Gates and `scheduler.wait()` subscribe through a private native dependent signal. Synthetic source events cannot cancel a wait, and a source listener's `stopImmediatePropagation()` cannot suppress genuine cancellation. Unit and three-lane conformance tests exercise both cases. |
| [RPC exception IDs, `e55b437bf`](https://github.com/cloudflare/workerd/commit/e55b437bf) | Root actor method and callback failures acquire `durableObjectId`. Facets do not invent one; broken-input-gate errors retain their provenance. The existing posted-rejection conformance test now checks the ID against `ctx.id` through workerd, Node, and the browser RPC transport. Cap'n Web already preserves enumerable error properties. |
| [Immediate WebSocket payload ownership, `8457bac`](https://github.com/cloudflare/workerd/commit/8457bac) | Binary sends snapshot the supplied ArrayBuffer/view before waiting for output confirmation. Mutation and detachment tests cover full buffers, typed-array subranges, and DataView subranges. |
| [Auto-responses after close, `a451899`](https://github.com/cloudflare/workerd/commit/a451899), [`aa80e1d`](https://github.com/cloudflare/workerd/commit/aa80e1d) | A matching ping after our close is consumed and timestamped without sending or throwing. Automatic replies share the send queue but bypass unrelated output locks, preserving earlier application-frame order. A held-gate test measures both halves of that contract. |
| [Retained socket tags, `4b289d6`](https://github.com/cloudflare/workerd/commit/4b289d6), [`cbb2dd6`](https://github.com/cloudflare/workerd/commit/cbb2dd6) | Socket metadata owns tags after removal from the active registry. Shared tests verify tags remain available in peer-close and own-close callbacks while `getWebSockets()` excludes the closed socket. |
| [Handshake output gating, `db27a34`](https://github.com/cloudflare/workerd/commit/db27a34) | Actor-global outbound `new WebSocket(url)` now throws before native construction. A native handshake cannot wait for storage confirmation, and later acceptance cannot undo it. Tests hold the output gate and prove no host constructor runs. Pairs and host-owned transports remain available. |
| WebSocket response coupling and actor eviction | `upgradeWebSocket(response)` transfers the endpoint into a distinct host wrapper, releasing its old actor context and disabling the actor's retained reference. Repeated extraction returns the same host socket. Host delivery stays asynchronous so a buffered initial state waits until the MessagePort bridge opens. Tests cover retained references, initial SDK state, and successive evictions with aborted old contexts. |
| [Queued sends after initialization abort, `525ca33d6`](https://github.com/cloudflare/workerd/commit/525ca33d6), [`2d6d1e787`](https://github.com/cloudflare/workerd/commit/2d6d1e787) | Constructor failure now aborts within its gated synchronous slice; queued WebSocket writes check that captured context after output confirmation. Tests cover throwing constructors, including primitive failures, and abort while send/close wait on an output lock. The existing Promise-returning factory behavior remains supported. |
| [Compiled Wasm inputs, `9cdf38052`](https://github.com/cloudflare/workerd/commit/9cdf38052) | Worker Loader accepts both a direct `WebAssembly.Module` and `{ wasm: module }`. Source representation retains the compiled object; byte-backed inputs retain copy ownership. Both forms failed before the port. The unchanged upstream Wasm loader test also passes on the pinned workerd binary. |
| [Mixed Python packages, `78ce78923`](https://github.com/cloudflare/workerd/commit/78ce78923), [Python flags, `66db82b4c`](https://github.com/cloudflare/workerd/commit/66db82b4c) | Python packages may include ES/CommonJS modules. The loader supplies `python_workers` and defaults to `disable_python_external_sdk` before host compatibility compilation, preserving explicit flags and caller arrays. Python execution remains the isolate host's responsibility. |
| [Facet/default alarm diagnostics, `3bb33af7a`](https://github.com/cloudflare/workerd/commit/3bb33af7a) | Facets report `Facets currently cannot set alarms.` Unconfigured root hooks report `Alarms have not been configured for this Durable Object.` The existing earlier synchronous facet refusal remains documented. |
| [SQLite case comparison, `001f015`](https://github.com/cloudflare/workerd/commit/001f015) | Savepoint bookkeeping folds ASCII case only. Distinct nested `Étage` and `étage` names now restore the same alarm cache that SQLite restores on rollback. Existing ASCII pragma/module/name handling already matched. |
| [Failed SQLite initialization, `4035108`](https://github.com/cloudflare/workerd/commit/4035108) | WASM constructor/reset share setup that closes a newly opened handle if setting the native length limit fails. Both failure paths previously leaked a handle. Raw driver-open failures remain driver-owned. |
| [Tracing manual spans, `4b2fe1943`](https://github.com/cloudflare/workerd/commit/4b2fe1943), [chaining, `d50808bb9`](https://github.com/cloudflare/workerd/commit/d50808bb9), [active spans, `25994428c`](https://github.com/cloudflare/workerd/commit/25994428c), [exceptions, `19aa13b3c`](https://github.com/cloudflare/workerd/commit/19aa13b3c) | Complete the existing no-op tracing shape: `startSpan`, `getActiveSpan`, `enterSpan`, argument forwarding, chainable attributes, and `recordException`. Nested synchronous scopes restore identity after return or throw. A shared oracle row verifies the synchronous API. No observer or async span propagation is claimed. |

The new abort tests also corrected conformance-host lifecycle: failed actors
are removed before replacement, Node root/facet database providers are closed,
and concurrent root placement requests share one placement. These are host
repairs needed to measure teardown/recovery, not substitute alarm semantics.

## Already covered or implemented by the host

| Upstream area | Disposition |
| --- | --- |
| [SQLite R*Tree, `0d251c0`](https://github.com/cloudflare/workerd/commit/0d251c0), [4 MiB values, `9e5da19`](https://github.com/cloudflare/workerd/commit/9e5da19) | Already ported before this audit: R*Tree modules, `rtreecheck()`, read-only `page_size`, native WASM length limits, and bound/returned Node value limits. Existing unit/conformance coverage retained. Node's unreturned SQL-computed values remain outside its adapter limit. |
| Facet callback context and weak ownership (`a593b6c0b`, `619d28ead`, `2f6a1ae05`, `ea18c59f2`, `c790519e9`) | Local objects retain their explicit `IoContext`; JavaScript owns closure/string lifetimes. No thread-local or borrowed C++ pointer to replace. Existing subtree break/deletion and loader-abort tests cover reachable local behavior. |
| Worker Loader functor lifetime (`fff6c92dc`) | Loading already passes through `awaitIo` and races context abort, so an aborted load rejects rather than leaving an unsettled stub. |
| Native SQL/cache ownership (`37a62df`, `81c43a0`, `736c8a6`) | Strings are immutable owned JS values; local statements recompile from retained SQL. The remote ActorCache LRU and JSG statement cache do not exist here. |
| Native HTTP/body/stream representation (`3056d44`, `497a197`, `ea0ee50`, `966cd87`, `f47c85f`, `999e22e`, `dfe66f5`) | Body moves to JsReadableStream and bridges native/experimental stream frontends. Local Request, Response, Blob, and WHATWG streams remain native; wrappers gate exposed continuations. No second stream implementation was added. |
| Stream/Blob memory and cancellation (`3354a8d`, `9502032`, `0d5fa40`, `8457bac`, `ef0f686`, `2486ab8`, `7876a08`, `d1e9d04`, `342b1bd`, `49a9317`, `fc138ff`, `e25810a`, `5908951`, `289bd1352`, `d48598269`, `93ca4f529`) | Native GC, MPK buffer ownership, BYOB bounds, controller reentrancy, and pending KJ pump lifetime belong to the host's stream implementation. The locally owned WebSocket buffer gap was fixed above. Gated BYOB remains an explicit refusal. |
| Stream fast paths/compression (`ffca648`, `0006475`, `3c1f142`, `0fbba45`, `5c85630`, `5620ad8`, `ae4575a`) | Native synchronous sink/source optimization and zlib-rs routing. No corresponding native handle exists in the TypeScript adapter. |
| EventTarget/Event/AbortSignal (`527fab1ea`, `d3f320b7b`, `517c5b91a`, `04e05af1b`, `895a5e1`, `79e36b4`, `c1a453082`, `ccd6dafa0`, `b1a224a2e`, `d8c9f92d4`, `0dc8a6c55`) | Native event constructors, listener dispatch, signal dependencies, and trusted-event flags remain host behavior. Handwritten cancellation adapters were corrected above. Managed on-handler positioning changes affect AbortSignal/EventSource/MessagePort; target workerd WebSocket retains its legacy handler-first dispatch. The local socket wrapper still calls its on-handler after registered listeners; this predates the range. Synthetic socket events cannot become trusted UA events, and native EventTarget does not reproduce workerd's listener-exception/fail-socket policy. |
| RPC wire hydration (`6f295da`, `d8089f4`, `7668f09`, `7b94e1a`, `11ee128`) | Native socket/stream branding and Cap'n Proto externals differ from Cap'n Web's protocol. There is no local TCP Socket binding to serialize. Public error-ID behavior was separately ported. |
| [RPC property depth, `69cb7bb29`](https://github.com/cloudflare/workerd/commit/69cb7bb29) | Workerd lowers its chained-property limit from 5120 to 64. Local proxies use Cap'n Web's protocol and do not enforce that workerd-specific limit. |
| Worker/isolate lifecycle and validation (`0471e912e`, `19149a564`, `5144596ac`, `522e611f9`) | Isolate lock scheduling, module registry agreement, CPU budgets, bootstrap, deployment validation, and observer callbacks have no local V8 embedder. The loader forwards module/configuration decisions to its host. |
| Reverts, source/test moves, build/include cleanup | Compared final trees before assigning behavior. Removed experimental stream adapters and migrated test suites do not mean the local public wrappers should be deleted. |

A final whole-history pass checked security and serialization changes outside
the main API paths: JSG stream external hooks/native casts (`861ae70a8`,
`7dca45727`), persistent multi-hop capability restoration (`f58c99c05`),
cross-isolate MPK context identity (`55dc2b229`), and promised-capability/async
scope ownership (`2476f5030`, `29d2b7b61`). These require native JSG/Cap'n Proto
facilities absent here; they add no separate local serializer or context port.

## SQLite engine work still required

Workerd now builds SQLite 3.53.4 ([`ddfde6c`](https://github.com/cloudflare/workerd/commit/ddfde6c))
and applies two additional semantic patches:

- [`70e4ecf`](https://github.com/cloudflare/workerd/commit/70e4ecf) rejects internal SQL functions reached from user expressions, including defaults.
- [`4456d7c`](https://github.com/cloudflare/workerd/commit/4456d7c) invokes function authorization for column defaults during creation, omitted-column inserts, replacement/foreign-key defaults, and related expression loading.

The installed Node 24.11.1 contains SQLite 3.50.4. The pinned and latest
published `@sqlite.org/sqlite-wasm` package at review time is `3.53.0-build1`,
containing SQLite 3.53.0; no published 3.53.4 package was available. Neither
engine has the above workerd patches.

Direct probes on both engines found:

- Native authorizer callbacks exist. Node exposes [`DatabaseSync.setAuthorizer`](https://nodejs.org/api/sqlite.html#databasesetauthorizercallback); WASM exposes `sqlite3_set_authorizer`. The runtime currently omits this callback seam.
- A native callback denying `sqlite_version()` rejects a direct SELECT, but a table with `DEFAULT(sqlite_version())` still inserts the engine version without that authorization.
- A default using `sqlite_drop_column(0, 'CREATE TABLE target(a, b)', 0)` still evaluates. Workerd's new regression requires insertion to fail.

Closing this gap requires patched engines and the native authorization policy,
including separation of trusted runtime SQL from application SQL. Exposing
callbacks alone closes some existing direct-function/name-resolution gaps but
does not supply the new default-expression protection. A text scanner cannot
implement those engine rules. The existing function allowlist omission and
these new engine differences remain explicit in the README and decisions.

## Changes requiring facilities this runtime does not supply

| Upstream area | Required facility / local boundary |
| --- | --- |
| Distributed actor fetch retries (`b27da2362`, `bbb8ded54`, `883c5bf36`, `376759b0e`, `515d89867`, `27238d649`, `f9c099a8a`, `afcbdc1e6`, `0201370a5`, `3441243ab`, `08e353e76`, `bdb81ee57`, `f2300a540`, `c36c8b505`, `a2e3c6679`) | Request nonce/deadline, delivered-state evidence, claim/deduplication protocol, replayable bodies, and replica routing. Local fetch/RPC ports lack that protocol. Blindly copying retries could repeat side effects. |
| Hibernation across code generations (`b36ab06`, `b374d17`) | Server holder tokens, parked loopback/event-ID registries, version re-resolution, and bounded deployment handoff. Local embedders explicitly supply per-actor mirrors and replacement sockets; there is no code-deployment service. Ordinary eviction/rehydration remains tested. |
| Trace delivery (`30c444dec`, `477f106ab`, `641862732`, `2264636ac`, `f436d9b94`, `5c9926b39`), SQLite Sentry routing (`54359a9`, `5844f17`) | Request/span observers, async context, trace transport, billing, and native exception-routing sinks. Only the existing public no-op tracing API was updated. |
| D1 RPC (`8cf8bb748`, `bf60ab740`), wrapped bindings (`b3b584c26`) | D1 service queries/bookmarks and serializable native service-binding identity. D1 is separate from local Durable Object `SqlStorage`. |
| Workflows RPC/deletion/subscriptions/location hints (`e54a45305`, `ae596b63a`, `aeb83ff65`, `d1b895fca`, `6fc037595`, `5ca9fbdd8`, `26531531f`) | A Workflows service binding and engine. Local entrypoint/step declarations do not implement that service; updated Workers types supply the ambient binding types. |
| Images/Markdown (`9c97ada7d`, `63393f681`, `355b03f97`, `adbfacdac`, `81681765a`, `93173cd10`, `67ff5430b`, `2c86b876a`) | Remote image transformation/list/upload/text rendering and Markdown conversion services. Host bindings remain responsible. |
| Docker Containers (`0d55e4e59` and server container changes), Hyperdrive (`a30d6b9`), Access/debug-port (`5ef8a1f`, `47eb376`) | Native container/TCP/deployment/authentication services; unrelated to this package's actor execution container. |
| DigestStream (`20aa62715`, `6e54da279`, `d414e8f1a`, `66ddc9bdb`), EventSource (`1883e0fcd`) | Workerd-specific native digest/CRC/WTF-8 bootstrap and EventSource adapters. The local crypto scope exposes gated native WebCrypto; it does not implement DigestStream or EventSource.from. |
| Node compatibility modules, Python interpreter/packages, Rust/V8/KJ, schemas, build/release tooling | Host or upstream implementation dependencies. Dynamic loader input semantics were reviewed and ported independently of interpreter/compiler implementation. |

## Validation

Behavioral changes used the existing test framework with failing regressions
before implementation. Observable cross-runtime contracts were first measured
against the pinned workerd oracle, then exercised through Node and browser
hosts. Native engine limitations above were measured directly rather than
hidden by skipped parity assertions.

Final validation used Node 24.11.1 in an isolated checkout of main `170a111`
plus this sync. Concurrent SDK and async-context work in the shared checkout
was excluded; these results describe the sync independently of that work.

| Check | Result |
| --- | --- |
| Unit tests | 925 passed across 35 files |
| workerd conformance, `1.20260907.1` | 74 passed across 10 files |
| Node conformance | 74 passed across 10 files |
| Browser conformance and host smoke tests | 82 passed across 14 files |
| `pnpm sdk:setup` / `pnpm sdk:sync` | Passed |
| `pnpm typecheck` | Passed, including both examples |
| `pnpm check:oracle` | Pins agree on `v1.20260907.1` |
| `pnpm check:package` | Passed, including packed consumer smoke |
| `pnpm test:examples` | Extension and vibe-platform end-to-end runs both passed |
| `git diff --check` | Passed |

The 1,155 unit/conformance tests use the repository's existing Vitest configs.
Package and example builds ran sequentially because they share `dist`.
