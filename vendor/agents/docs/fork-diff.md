# Current SDK divergences

Compare this tree with the [release pin](../VENDOR.md). The
[December 17 report](../../../docs/cloudflare-sync-2026-12-17.md) measures the
changes and records the upgrade checks. For the former inventory, run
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
  parsed state. A changed value is written silently. A failed parse or
  migration leaves the original row untouched and permits a retry. A host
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
  loans, enforce prepared input identity and restore its roster. A child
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
- **Submission traces.** An alarm starts outside the submitting RPC.
  Forward the host's chat span hook and capture the optional native
  trace parent in the operation input. The release importer reads the
  browser fork's dedicated column. Client metadata never supplies this
  parent. Retire when an upstream host hook spans admission, cold dispatch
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
- **React clients.** The published Rook UI loads history before mounting
  chat and expects a stable connection key and a delegated-run collection.
  Retain the latest transcript during hydration and signal the end of
  roster replay, including an empty or failed enumeration. Remove when
  the UI consumes upstream React directly and still passes the address
  change, initial messages, `useAgentToolEvents` and companion browser tests.
- **Workspace reads.** Think exports the optional Computer read wrapper
  for model-specific image and PDF rendering and bounded reads. The host
  must supply model capabilities and install the wrapper. Replace it when
  Computer handles these cases directly or the host owns the adapter.
  See `workspace-read-media.test.ts` and the Rook host tests.
- **Schedules.** The editor uses a public export of the upstream declared
  timing parser. Think keeps the existing editor name. Drop the alias when
  the editor can import the parser directly. Keep the declared schedule
  and parser tests in sync.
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
  objects, intersections, malformed branches and cyclic inputs. Retire when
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
with upstream. The skill omission tests protect the package surface.

ThinkHarness includes upstream opt-in Codemode and approval handling,
including migration coverage. This does not enable another executor in
Rook. The browser host owns execution policy.

## Retired patches

The upstream chat engine, scheduler, job dispatch, session migrations and
client replace the previous fork implementations. The exceptions above
apply to the new code. Check the
[Rook migration guide](rook-0.37-migration.md) before adopting these packages.
