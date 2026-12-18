# Historical SDK fork audit

See the [current fork inventory](../fork-diff.md) for Agents 0.37.

Audited 2026-09-12 (Pacific), after merging Agents 0.23 / Think 0.18 with
[the released continuation fixes](https://github.com/WebMCP-org/do-runtime/pull/61),
[reconnect identity](https://github.com/WebMCP-org/do-runtime/pull/62) and Rook's
stable React approval command. The original refresh checkout was left untouched;
the integration and gates use an isolated worktree. On 2026-09-23 the baseline
moved to Agents 0.24 / Think 0.19. The October 2 refresh moves it to Agents
0.26 / Think 0.20 after reviewing all 104 intervening commits and the complete
package diff. Method identity, React cleanup dispatch and address reset now use
upstream implementations; retained continuation descriptors compose with its
new replay ledger. The October 9 refresh moves it to Agents 0.27 / Think 0.20.1
after reviewing all 34 intervening commits. It retires no divergence and adds
no runtime divergence: the auto-continuation fix composes with the fork's Stop-aware `finish`,
and 0.27's socket-close protection release overlaps the fork's reopen reset.
The October 31 refresh moves it to Agents 0.32 / Think 0.23
([`be174922`](https://github.com/cloudflare/agents/tree/be1749221ab3efc8be4e976d8e7d8344d1446032)).
The [December 16 integration](../../../../docs/cloudflare-sync-2026-12-16.md)
moves the baseline to Agents 0.34.1 / Think 0.24.0 and records the upgrade
and restart checks. The earlier measurements below retain their original scope.
[VENDOR.md](../../VENDOR.md) owns provenance and the
[current inventory](../fork-diff.md) records retained owners and retirement
conditions. Historical audits remain in Git.

## Findings

The ledgers overstated the live surface by retaining removed implementations
and superseding corrections. The 0.23 refresh retired experimental-memory projections and role-update
repairs, per-chunk progress KV updates and the old stream/recovery substrate.
The remaining prior correctness fixes survived reconciliation: the audit found a missed sibling caller, an inherited React cleanup
failure and a continuation replay gap. All three now have failing-before,
passing-after regressions and fixes at their existing SDK owners.

| Priority                       | Evidence                                                                                                                                                                                                                                                                                                                                        | Smallest next action                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Method identity — fixed        | The real native `chat()` regression emits two provider errors with reactive recovery enabled and the inherited default classifier. Before the fix, the expected one-time warning never fires. [#2165](https://github.com/cloudflare/agents/issues/2165#issuecomment-5629567318) describes the same sibling comparison.                          | Retired the fork WeakMap/helper in favor of upstream Think `snapshotDeclaredMembers` and `isMethodOverridden` (#2165). Existing behavior regressions remain.                                                                                                                                                                                                                                                                                                                                                                                         |
| React cleanup dispatch — fixed | A long unthrottled stream, one queued socket task per frame, and a busy transcript reproduce `Maximum update depth exceeded` through the real hook. Upstream 0.26 now includes the pre-dispatch fix (#2403); [#2217](https://github.com/cloudflare/agents/issues/2217) supplies the exact lead.                                                 | Check the committed map before dispatch and include it in effect dependencies. The functional updater filters current state, preserving concurrent results still in history. The long-stream and public result-retention/pruning checks pass; all 11 related React tests pass. The replay-burst check waits for the replayed prefix before live data instead of requiring a 20 ms paint; throttle is unchanged.                                                                                                                                      |
| Continuation replay — fixed    | A real hook remount reproduced duplicate live text, reasoning and tool parts through both transport resume and observer replay. Native Think and AI Chat tests verify the producer boundary; a stale replay also reproduced transcript loss. [#1951](https://github.com/cloudflare/agents/issues/1951) describes the same continuation overlap. | Refresh canonical history before offering an active continuation on reconnect, releasing the prior socket’s replay state. Store the assistant ID and original part lengths in the existing continuation start chunk. Restore that prefix at the transport snapshot or accumulator seed boundary, after request ownership checks. Plaintext and SSE consumers need a text-start even when server persistence reuses a text part. Legacy chunks without the descriptor remain readable with their prior behavior; no row rewrite or storage migration. |
| Upstream owner simplification  | Agents 0.23 / Think 0.18 introduce Streams, Tasks recovery, Sessions and derived progress. The old per-chunk KV progress counter disappears upstream.                                                                                                                                                                                           | The package closure now uses those upstream owners and removes their old equivalents. Run retained replay/Stop/storage tests against these owners. Preserve store/broadcast ordering; the new producer still awaits an async helper.                                                                                                                                                                                                                                                                                                                 |

On 2026-09-13, real-profile measurement retired Think’s two-message read-window
override. Among 241 recent assistant messages, the median was 26.3 KB and the
maximum 586.4 KB; none exceeded 1 MB. Replaying the retained histories preserved
additional detail at 81 of 239 user-message endpoints with upstream’s four-message
window. Keep the compaction head/tail floors and structured-output truncation
separate: they address different boundaries. Native model-conversion tests cover
the third/fourth intact messages and fifth-message truncation.

The fixes stay in the SDK owners. They add no Rook shim, transcript store or
application storage migration. Package publication and consumer verification
use the gates below.

## Measured production footprint

| Package   | Changed source files | Added lines | Removed lines |
| --------- | -------------------: | ----------: | ------------: |
| Agents    |                   37 |       3,145 |           653 |
| AI Chat   |                    1 |         153 |            46 |
| Think     |                   17 |       3,313 |           831 |
| Voice     |                    0 |           0 |             0 |
| Shell     |                    8 |         340 |           146 |
| Codemode  |                    3 |         211 |           264 |
| **Total** |               **66** |   **7,162** |     **1,940** |

Trend per pin, same method: 0.24 (`c076e4c9`) 66 files, 7,995 added / 2,224
removed; 0.27 (`e3351863`) 68 files, 7,875 / 1,575; 0.32 (`be174922`,
2026-11-07) 76 files, 9,995 / 2,140, of which 20 fork-only files held 4,199
lines; 0.32 after the browser-filesystem extraction (2026-11-08) 66 files,
7,162 / 1,940, of which 13 fork-only files hold 1,411 lines. The 0.27 to 0.32 growth was Rook features moved into the fork as new
files (native-directory workspace, `workspace-file-system.ts`, codemode schema
printer; the first two have since left Shell for `@mcp-b/browser-workspace`), the `think/src/workspace-read.ts` hand-port, and more `think.ts`
edits. Edits inside upstream-owned files are the merge surface: `think.ts`
alone carries about 2,600 changed lines, `agents/src/index.ts` about 1,000.

These are textual differences, not a count of independent patches or removable
code. Thirteen fork-only browser-messenger/workspace files account for 1,411 added lines;
those implementations moved out of Rook and now have one SDK owner. The browser
filesystem (about 3,000 source lines) is `@mcp-b/browser-workspace`, a package the
fork owns outright, so it is outside this table. Tests,
fixtures, declarations outside `src`, build scripts, manifests, dependencies and
documentation are excluded. Removing an unused upstream skill integration also
counts as a source difference. The six upstream packages' build/export configuration
remains part of the maintained surface even though it is excluded here.

Measured with `git diff --no-index --numstat`, one file at a time, between
upstream `be174922` (Agents 0.32 / Think 0.23) and this fork. Include
`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs` under the six upstream `packages/*/src` trees
(`browser-workspace` is fork-owned and not compared);
exclude paths with `test` or `fixture` in any component and `__mocks__`.
Count files present on only one side against `/dev/null`. This classification
counts added browser files as well as edits; Voice moved into Agents.
For refreshes, compare against the exact release, not a moving `main`.

## Upstream research

Source and issue comments were checked directly on GitHub. The latest release
at audit time was
[Agents 0.23.0](https://github.com/cloudflare/agents/releases/tag/agents%400.23.0),
with Think 0.18.0, at
[`5f7ad7e4`](https://github.com/cloudflare/agents/tree/5f7ad7e4edac2ec8dd1d6a31758f251cb52373fa).
Main was
[`43a58a10`](https://github.com/cloudflare/agents/tree/43a58a1014fbe6f1fe3a1fcc38ad08d53bb5b112).
The baseline after the 2026-09-23 refresh (historical; the current pin is in
[VENDOR.md](../../VENDOR.md)) was
[Agents 0.24.0](https://github.com/cloudflare/agents/releases/tag/agents%400.24.0),
with Think 0.19.0, at
[`c076e4c9`](https://github.com/cloudflare/agents/tree/c076e4c9ff6cfb72931085226edfd3ee7965ac48),
which was also main on 2026-09-23.
An issue being closed is not enough: match its reproduction, changed owner and
release inclusion to the retained behavior.

| Primary source                                                                                                                                                                                                                                                                            | What it establishes                                                                                                                                                                | Decision for this fork                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [#1951 continuation replay](https://github.com/cloudflare/agents/issues/1951)                                                                                                                                                                                                             | Open; contributor recommends immutable pre-continuation seed or segment identity.                                                                                                  | Producer-declared boundaries restore the exact prefix for transport and observer remounts. Legacy starts retain their prior behavior.                                                                                                |
| [#1733 / #1742 duplicate resume](https://github.com/cloudflare/agents/issues/1733), [#1837 / #1838 finalizer overlap](https://github.com/cloudflare/agents/issues/1837), [#1361 burst updates](https://github.com/cloudflare/agents/issues/1361)                                          | Older closed reports: #1742/#1838 fixes precede our baseline; #1361 was closed as apparently resolved without identifying a fix. Similar symptoms do not establish the same cause. | Do not restore extra ACK guards, initial-loader workarounds or explicit throttle defaults. They do not close #2217.                                                                                                                  |
| [#2217 React cleanup](https://github.com/cloudflare/agents/issues/2217), [contributor change](https://github.com/Konan69/agents/commit/ce283f35)                                                                                                                                          | Open; the reporter identifies unconditional cleanup dispatch. A queued-task long-stream reproduction confirms the same failure in our real hook.                                   | Fixed with a pre-dispatch stale-entry check, a functional updater over current results and complete dependencies. The regression verifies stream completion; a public-hook check preserves visible results and prunes removed calls. |
| [#2166 terminal snapshot](https://github.com/cloudflare/agents/issues/2166)                                                                                                                                                                                                               | Open; suggests a text-prefix mitigation for accumulator/replay overlap.                                                                                                            | Do not add it: text prefixes cannot establish reasoning/tool identity. Prevent duplicate producers and test terminal reconciliation.                                                                                                 |
| [#1983 optimistic user snapshot](https://github.com/cloudflare/agents/issues/1983)                                                                                                                                                                                                        | Open; visible optimistic messages can be erased by reconnect snapshots.                                                                                                            | A trailing-user merge concerns UI reconciliation, not server request acceptance; it cannot replace the outbox.                                                                                                                       |
| [#2132](https://github.com/cloudflare/agents/issues/2132), [#2196 Sessions](https://github.com/cloudflare/agents/pull/2196)                                                                                                                                                               | Closed via the new released Sessions change feed; comments separate additional sync/reparent cases.                                                                                | Adopted the new owner. Do not import private `_syncMessages`/`_broadcastMessages` overrides into Rook.                                                                                                                               |
| [#2173 Streams](https://github.com/cloudflare/agents/pull/2173), [#2194 Tasks recovery](https://github.com/cloudflare/agents/pull/2194), [#2216 atomic cutover](https://github.com/cloudflare/agents/pull/2216), [#2223 derived progress](https://github.com/cloudflare/agents/pull/2223) | Released structural replacements for stream/session/recovery storage and bookkeeping.                                                                                              | Adopted; the old stream/session/recovery machinery is removed. Keep acceptance, replay ordering and cancellation regressions as the contract.                                                                                        |
| [#2165 method identity](https://github.com/cloudflare/agents/issues/2165)                                                                                                                                                                                                                 | Open; discussion identifies both the skills warning and reactive-overflow sibling comparison. The native regression confirms the missing warning.                                  | Fixed both callers with the existing original-method helper; no second wrapper layer. All 209 Think Session tests pass.                                                                                                              |
| [#2206 / #2233 facet connect state](https://github.com/cloudflare/agents/pull/2233)                                                                                                                                                                                                       | Released fix waits queued connection operations after `onConnect`.                                                                                                                 | Keep that fix on upgrade. It replaces none of our refusal, deleted-child, cleanup or no-resurrection guards; those move to `DynamicAgentsInternal`.                                                                                  |
| [#1677 native facet history](https://github.com/cloudflare/agents/issues/1677)                                                                                                                                                                                                            | Later comments confirm upstream #1679 fixed the original reproduction, before our baseline.                                                                                        | Do not revive earlier suggestions to write internal SQL, clear context or defer mounting the socket.                                                                                                                                 |
| [#1894 routing](https://github.com/cloudflare/agents/issues/1894#issuecomment-5255204682)                                                                                                                                                                                                 | Maintainer recommends separate conversation DOs and discusses Worker-level routing.                                                                                                | Aligns with Rook's namespace conversation ownership; no need for a second session overlay.                                                                                                                                           |
| [#2106 recovered delivery](https://github.com/cloudflare/agents/issues/2106), [#1842 repeated apology](https://github.com/cloudflare/agents/issues/1842)                                                                                                                                  | Related messenger recovery reports remain distinct from live completion/capability lifetime.                                                                                       | Do not overclaim the retained delivery hooks solve every recovery route.                                                                                                                                                             |
| [#1849 voice settlement](https://github.com/cloudflare/agents/issues/1849), [#2225 voice/channel move](https://github.com/cloudflare/agents/pull/2225)                                                                                                                                    | Response-pipeline settlement workaround is a different boundary; new release moves Voice ownership.                                                                                | 0.27 removes `agents/channels/voice` without a replacement; keep final-audio flush/error/meter contracts in `agents/src/voice`; do not add the unrelated settled-promise workaround.                                                 |
| [#2179 State capability](https://github.com/cloudflare/agents/pull/2179)                                                                                                                                                                                                                  | Released in 0.24; moves the old corrupt-row fallback into `agents/state`.                                                                                                          | Re-homed, not retired: `State` takes the fork's `migratePersistedState` option and Agent passes its hook. Plain `State` hosts keep the upstream fallback.                                                                            |
| [#2014 truncation](https://github.com/cloudflare/agents/issues/2014), [#1997 persistence failure](https://github.com/cloudflare/agents/issues/1997)                                                                                                                                       | Open reports suggest host before-step restoration and an external database retry.                                                                                                  | Do not stack those workarounds here. Fix opaque output at its SDK owner; external Postgres retry is not evidence for a native Agent SQL retry layer.                                                                                 |

No exact upstream browser-messenger or browser-workspace OPFS replacement was found.
Storage-extensibility issue [#1554](https://github.com/cloudflare/agents/issues/1554)
is not an OPFS implementation. Rook's own current shim inventory covers MCP
browser-validator and AI SDK multipart-media issue findings; those are separate
upstream repositories and local package-resolution/provider boundaries.

## Upgrade and verification boundary

Keep a behavior only if its caller and regression still require it after an
upstream refresh. Do not mechanically replay chronological commits around new
Streams, Sessions, Tasks, DynamicAgents or State owners. Preserve frozen released
storage fixtures; a failed fixture calls for a migration, not regeneration.
Tests for request acceptance, ordinary and continuation replay, Stop with a
possibly live child, retained tails, malformed state and browser callback context
are the deletion criteria.

Run the actual scripts in `vendor/agents/package.json`: `pnpm build && pnpm check
&& pnpm test`, then root runtime conformance/examples/package checks. Rook
verifies the built SDK package release and its browser/application contracts.
Its UI must not carry a second dedupe or storage migration implementation.

The audited runtime source previously passed
[SDK CI 34626049531](https://github.com/WebMCP-org/do-runtime/actions/runs/34626049531)
and Rook's pin passed
[CI 34665711668](https://github.com/WebMCP-org/rook/actions/runs/34665711668).
Those runs establish the pre-fix tested baseline. The SDK
fixes have the local red/green checks described above; publishing
them still requires the owning package gates. Documentation edits require
formatting and link checks.

## Integration release verification

The release joins refresh commits `c947880a` through `3f8f444b`, PR #61,
PR #62, and the stable-command change from `efc45034`. The continuation merge
keeps 0.23 Sessions sanitization imports and combines both migration and
continuation regression lanes. Root lockfile resolution follows the built
0.23 manifests. No source aliases or runtime package changes are introduced.

The source fixture guide's earlier measurements excluded entirely new files;
the table above consistently includes them. The original guide's recorded gate
results apply to its refresh commit only; this merged release reruns the full
SDK and runtime CI on its exact source commit before packing release assets.

The merged gate initially failed two imported AI Chat continuation regressions:
their immediate provider response reached the 0.23 persist cutover before
the socket ACK, so the old post-completion chunk replay no longer existed.
The test provider now holds EOF until the client observes replay, then releases
completion and retains every AI SDK/persisted text assertion. Both files pass
(18 tests, retries disabled). This is deterministic storage-lifetime adaptation
to upstream #2216, not a timeout increase or a production retention change.

Rook's Q5 real-browser probe passed all 17 delegation and Stop tests with zero
physical facet sockets throughout. The unused protected `Agent.webSockets`
getter and its changeset are therefore deleted before release; virtual
broadcast remains upstream-owned.

Local merged verification: all six package builds and exports, full SDK
format/lint/typecheck, 81 React tests, 309 chat primitives, 386 Agents native,
85 AI Chat, 670 Think, 21 Voice, 193 Shell and 71 browser tests passed with
retries disabled (1,816 SDK regressions). Root typecheck, 938 runtime unit
tests and package validation passed. The final CI gate additionally runs
workerd/Node/browser conformance and both example E2E lanes.

## Compaction synchronization

The legacy session status/error bridge was removed after the sole consumer
adopted native chat updates. Think now broadcasts canonical history at its two
compaction change-listener cases. Native socket tests cover manual, automatic,
direct-overlay and virtual-facet delivery; React tests preserve active sender
and observer parts through that replacement. See the
[historical divergence](../fork-diff.md#retired-patches).
