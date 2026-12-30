# Current SDK divergences

Compare this tree with the [release pin](../VENDOR.md). The
[December 17 report](../../../docs/cloudflare-sync-2026-12-17.md) measures the
initial changes. The [December 18 report](../../../docs/cloudflare-sync-2026-12-18.md)
records the Chrome upgrade and reconnect checks. For the former inventory, run
`git show e8300bc3:vendor/agents/docs/fork-diff.md` from the runtime root.

## Local maintenance policy

Upgrade forward. Keep migrations that read existing actor data and queued
work. Treat upgraded storage as incompatible with older code. Keep the
original copy when rehearsing an upgrade.

Keep Evalite, `packages/agents/evals/` and the credentialed evaluation command
out of the workspace. Runtime scheduling and deterministic tests stay in scope.
See the [October decision](audit/agents-sync-2026-10-02.md#optional-evaluation-runner-exclusion).

When changing a patch, record its consumer, the reason it belongs in this
package, the regression test and the condition for removing it. Remove
obsolete entries. Check the built exports as well as the TypeScript source.

## Storage and execution

- **Application state.** Agent calls `migratePersistedState` before caching
  parsed state. A changed value uses the normal write path without firing
  change hooks. An oversized result raises the same `SQLITE_TOOBIG` diagnostic.
  A failed parse, migration or write leaves the old row available for retry. A host
  hook after hydration would be too late. Keep until upstream offers lossless
  hydration. See `state.test.ts`, `schema-and-state-optimization.test.ts`
  and the independent State capability suite.
- **Alarm visibility.** Report a failed fallback alarm write while preserving
  the startup exception. A caller can only see the startup exception.
  Retire when upstream exposes both failures. The seven tests under
  `agents/src/do-runtime-tests` also exercise transformed input locks,
  alarm ordering, facet dispatch and stale replies against the runtime.
- **Compaction.** A few large tool turns can exhaust Rook's context window
  while the default five protected messages prevent compaction. Expose the
  two boundary counts inside the upstream algorithm, which alone sees
  omitted pages and tool boundaries. Retire when upstream supports this.
  See `compaction-utils.test.ts` and Rook's compaction boundary contract.
- **Provider replay.** Sessions retain nonempty OpenAI encrypted reasoning
  and its grouping ID. Rook uses stateless requests and cannot recover
  discarded content after a write. Keep upstream handling for ordinary IDs
  and provider-executed tools. Recheck `sessions/sanitize.test.ts`,
  AI Chat's `sanitize-messages.test.ts` and Rook's OpenAI replay suite
  before dropping this exception.
- **Delegation and RPC.** The fork exports the existing Agent tool result
  projection and stub property guard. Direct callers share validation,
  failure and retry semantics with the tool factory. Remove when Rook
  uses the upstream factory or the helpers become public. Exercise
  `agent-tools-failure.test.ts`, RPC bridge tests and delegated runs in Rook.
- **Retained runs.** Rook reads parent task snapshots to return browser
  loans, enforce prepared input identity and restore its roster. An abort
  can arrive before the child exits. `confirmAgentToolStopped` stores the
  later acknowledgement on the task and sends it to connected tabs.
  A late replay cannot undo it. Retire this method when upstream can
  distinguish a cancellation request from confirmed shutdown in live and
  replayed events. See the reducer and Rook's `agent-tool-stop` tests. A child
  supplies a schema to Think's existing workflow final-answer tool. The
  harness exposes the active operation during tool assembly, before the
  chat turn's async context exists. Retire these hooks when upstream
  supports retained inspection and structured child answers. Exercise
  `agent-tools.test.ts` and the cold child answer in `submissions.test.ts`.
- **Turn context and Stop.** The Think hook exposes stored user ids
  aligned to the model request, excluding synthetic entries. Rook replays
  each turn's original browser context even when an assistant message
  expands into several tool exchanges. Stop waits for the harness and
  routes queued tab requests through the same cancellation path as a
  single request. Remove when the upstream hooks expose those identities
  and a stop of all turns sends each waiting client a terminal receipt.
  See `submissions.test.ts`, `client-tools.test.ts` and Rook's
  `turn-context-replay` and `agent-tool-stop` browser tests.
- **Transcript cache.** A session write during a history read can leave a
  stopped question in SQLite but absent from the live conversation. The
  Think mirror detects that write and refreshes stale reads. Remove when
  the upstream cache preserves intervening writes. The queued cancellation
  in `client-tools.test.ts` holds the old read until the question is saved.
- **Submission traces.** An alarm starts outside the submitting RPC.
  Forward the host's chat span hook and capture the optional native
  trace parent in the operation input. The release importer reads the
  browser fork's dedicated column. Client metadata never supplies this
  parent. [Upstream #4108](https://github.com/cloudflare/agents/pull/4108)
  keeps the OTLP span across retries once a turn starts. It does not carry
  this native parent into the first attempt.
  Retire when an upstream host hook spans admission, cold dispatch
  and the model call, and the released rows have migrated. Check
  `harness.test.ts`, the [storage rehearsal](../../../scripts/rehearse-sdk-migration.mjs)
  and Rook's queued submission, CLI and Chrome telemetry tests.

## Browser integrations

- **Messengers.** Think exports browser Slack and Discord transports and
  adapter leaves. Node sockets are unavailable in extension Workers. Drop
  each alias once the corresponding native adapter passes the
  [Chromium transport suite](browser-compatibility.md).
- **Messenger delivery.** Allow credentials to change after startup and
  resolve a conversation in another worker. The callback crosses RPC.
  Rook posts binary files once after the last text segment, and needs to
  distinguish delivery from a subsequent bookkeeping error. Recheck
  `messengers.test.ts` and Rook's Slack and Discord contracts when upstream
  supports these routes and a completed-reply callback.
- **MCP OAuth clients.** `addMcpServer` takes an `oauthClient` registered
  ahead of time, for authorization servers without dynamic registration.
  Rook connects such servers from an exact URL, and storing the client
  belongs beside the provider and server row that `addMcpServer` already
  owns; Rook used to repeat that sequence against the manager. The provider
  keeps such a client when a server rejects it, where a dynamically registered
  one is dropped and registered anew. `MCPServer` also declares the
  `not-connected` state it already sends. `preregistered-client.test.ts`
  covers the flow, a restart, the secret and a rejection.
  Drop both when upstream accepts a pre-registered client and types the state.
- **React clients.** The published Rook UI loads history before mounting
  chat and expects a stable connection key and a delegated-run collection.
  Retain the latest transcript during hydration and signal the end of
  roster replay, including an empty or failed enumeration. A child can
  finish while the parent is reading an older child's transcript. Hold
  that finish until the matching start supplies the identity, and let the
  stored chunks rebuild the text. Discard unmatched finishes when the
  replay ends. A panel can observe a whole turn without owning the
  request. Show its failure on the live panel and keep local client
  errors separate across reconnects. Remove these patches once the UI
  consumes upstream React directly and passes the address change, initial
  messages, `useAgentToolEvents`, observer error and companion browser tests.
- **Reconnect.** Rook's Chrome port can report a successful send after
  its renderer has gone away. The optional `retryUnacknowledgedKey` lets
  a mounted panel recover one user submit across navigation. The transport
  owns the wire ID, buffered-send result and correlated idle handshake.
  History from before mount can prove delivery after receipt eviction.
  Remove when upstream handles this loss without duplicating accepted
  work. See `recovered-reply-no-error.test.tsx` and the two directions
  of port loss in Rook's `application.spec.ts`.
- **Interrupted stream.** A single replay can include several attempts
  at the same reply. A duplicate start clears text the tab just rebuilt.
  Keep the upstream offer while recovery is pending. In `replayTurn`,
  pass through any new metadata on the duplicate start without restarting
  the reply. Retire this change when upstream passes the replay case in
  `chat-functions.test.ts`, Think's `one-reply.test.ts` and
  `chat-recovery-public.test.ts`, and Rook's ten-interruption test.
- **Early model preparation and media.** Think exports the optional Computer read wrapper
  for model-specific image and PDF rendering and bounded reads. The host
  must supply model capabilities and install the wrapper. Replace it when
  Computer handles these cases directly or the host owns the adapter.
  See `workspace-read-media.test.ts` and the Rook host tests.
- **Schedules.** Rook and the design system import the upstream parser
  directly from `agents/schedules/declared-timing`. This browser-safe
  entry lets the editor and worker validate the same grammar as the
  scheduler. Drop the entry when upstream exports these functions.
  Check `schedules/declared.test.ts` and the editor tests in both
  component branches.
- **Skills.** Rook uses a serializable summary and the same path-safe name
  predicate as the loader, including names with authoring warnings. Drop
  the exports once upstream exposes those contracts. Run the skill catalog,
  omission, type and browser tests.
- **Voice.** The voice pipeline accounts for accepted PCM and waits for
  final audio and close failures before becoming idle. Those events occur
  inside the pipeline. Revisit when upstream exposes equivalent accounting
  and completion signals. See `voice-input.test.ts`.
- **Tool schemas.** Codemode exposes a framework-independent printer and
  shares it with the tool adapters. Rook needs compact, valid types for open
  objects, intersections, malformed branches and cyclic inputs. The MCP test
  snapshot includes `[key: string]: unknown` on both open objects. Retire when
  upstream satisfies the schema and output budget cases in `test:codemode`.
  Recheck the browser and Codemode adapters against TanStack AI 0.54 and
  the channel adapter against Chat 4.38 as upstream dependencies converge.
- **Filesystem.** The fork owns `@mcp-b/browser-workspace`, including
  the third-party notice. Shell stays at the previous checkpoint. Drop
  the local filesystem implementation when a replacement passes the
  OPFS and directory handle suites. Mount identity remains a host concern.

## Deliberate product omissions

The browser host has no Worker Loader. Omit the public skill script runner,
its types, Think hook and tool. Keep the unreachable runner sources aligned
with upstream, including `skill-runner.test.ts`. The skill omission tests
protect the package surface. The upstream `scripts/optional-peers.ts` check
bundles a minimal Think Worker with optional peers unavailable.

ThinkHarness includes upstream opt-in Codemode and approval handling,
including migration coverage. This does not enable another executor in
Rook. The browser host owns execution policy.

## Retired patches

The upstream chat engine, scheduler, job dispatch, session migrations and
client replace the previous fork implementations. The exceptions above
apply to the new code. Check the
[Rook migration guide](rook-0.37-migration.md) before adopting these packages.
