# Agents 0.32 to 0.37 review, December 16, 2026

**This review led to the Agents 0.34.1 checkpoint.** See the [0.37.1 comparison](../../../../docs/cloudflare-sync-2026-12-18.md#reproduce-the-upstream-comparison) for the current status.
The [integration report](../../../../docs/cloudflare-sync-2026-12-16.md)
records the changes, tests against Rook, and migration results for 0.35.1
and 0.37.0. The comparisons and original review plan below describe the
starting tree at `def1db41`. Use them to reproduce the scope of this review.
Recompute overlap against the new pin before the next integration.

The [upstream range](https://github.com/cloudflare/agents/compare/be1749221ab3efc8be4e976d8e7d8344d1446032...c0b41c0c2c0b839eb3232860bf87afc0134960d6)
ends at the commit behind the annotated `agents@0.37.0` tag.
The first 990 rows of the [triage ledger](agents-0.37-triage.csv) cover this range, including
three merges. Of these, 814 touch at least one of the six upstream package
paths and 592 touch a path where our fork differs from 0.32. The ledger
assigns each SHA to the first release containing it. Paths are relative to
the first parent, with renames counted as delete/add. Fork overlap includes
deliberate omissions. Most recommendations come from the paths. The 40
review notes identify specific comparisons or tests to make. The ledger records
initial triage. The implementation and test results supersede those plans.
The last five rows cover 0.37.1 and are excluded from the counts here.

## How much will need reconciling?

| Candidate           | Additional commits since previous row | Changed paths since 0.32 | Both sides changed | Text conflicts | Modified here, removed upstream | Omitted here, edited upstream |
| ------------------- | ------------------------------------: | -----------------------: | -----------------: | -------------: | ------------------------------: | ----------------------------: |
| 0.33.0 (`5684e278`) |                                     8 |                       45 |                  4 |              2 |                               0 |                             0 |
| 0.34.1 (`9802cee1`) |                                    39 |                      235 |                 33 |             10 |                               0 |                             1 |
| 0.35.0 (`fdaa2973`) |                                   881 |                    1,067 |                145 |             57 |                              28 |                             6 |
| 0.36.0 (`680e16ee`) |                                    37 |                    1,087 |                145 |             58 |                              28 |                             6 |
| 0.37.0 (`c0b41c0c`) |                                    25 |                    1,129 |                145 |             62 |                              28 |                             6 |

The [path comparison](agents-0.37-overlap.csv) lists each overlapping file
at all five targets. `unchanged` means upstream still matches 0.32 at this
path. `clean` means a three-way text merge succeeded. `mod/del` flags local
edits to a path removed upstream, and `omitted` flags upstream edits to a
path we leave out. For 0.34.1, start with the chat React hook, resume
handshake, Agents and AI Chat entrypoints, Think and its session fixture.
The other conflicts are three manifests and the TanStack browser tools.

For each target, compare blob IDs under `packages/{agents,ai-chat,think,voice,shell,codemode}`
in upstream 0.32, the target and `def1db41:vendor/agents`. On paths present
and changed on both sides, run `git merge-file -p local base target`.
Counts are by path, so a move like `resumable-stream.ts` to `reply-stream.ts`
looks like a removal. This excludes root tooling and docs. A textual merge
can succeed while leaving the wrong behavior.

## Initial checks against the 0.32 fork

- [#2829](https://github.com/cloudflare/agents/pull/2829) keeps setup stacks
  in server logs. At `def1db41`, Lifecycle.fetch returns a stack in an HTTP
  500 body or a WebSocket frame. Check both a generic 500 and a 1011 close
  without an error frame.
- [#2859](https://github.com/cloudflare/agents/pull/2859) checks a task's
  generation after awaiting the wake write. Hold that write, cancel and
  assert the handler never starts. Both this and #2829 pass
  `git apply --check` for their upstream package patches at `def1db41`.
  Add the new tests to the fork's explicit `test:agents` list.
- [#2867](https://github.com/cloudflare/agents/pull/2867) also passes
  the package patch check. It records a host-initiated close in the socket
  attachment. Verify that a rejected connection cannot invoke a callable
  after `onConnect` closes it. Also verify that valid frames sent before
  a client-initiated close still run. Check both classic and hibernating
  sockets, including the extension bridge.
- [#4019](https://github.com/cloudflare/agents/pull/4019) confines media and
  fetch filenames to their workspace directories. The fork interpolates
  message IDs and image MIME subtypes. The patch needs adapting. Check that
  ordinary IDs keep their paths and other IDs produce distinct filenames
  within the intended directory.
- Compare the regressions in [#2805](https://github.com/cloudflare/agents/pull/2805)
  and [#4071](https://github.com/cloudflare/agents/pull/4071) before porting.
  The fork already calls `observeServerTurn` on a live broadcast. Its
  `JsonRpcClient` removes expired calls from its own queue and sends only on
  an open socket. Keep this ownership instead of reaching into PartySocket.

## Changes that need their dependencies

These three upstream package patches fail `git apply --check` individually
on the fork. Reconcile them as part of the 0.34.1 review.

- [#2781](https://github.com/cloudflare/agents/pull/2781) requires Agents
  and Think together. Preserve the original message ID and `basePartCount`,
  including zero. Recover a tool result for an earlier part after eviction
  and verify that the continued message keeps both metadata and part order.
- [#2818](https://github.com/cloudflare/agents/pull/2818) overlaps the
  AI Chat request path. Cancel a queued request before it can replace the
  prior request context. The next tool continuation must use the original
  body and client tools.
- [#2863](https://github.com/cloudflare/agents/pull/2863) assumes MCP client
  authorization modules absent from 0.32. Review #2782 and #2856 first.
  Hold a refresh across server removal, then verify that the old provider
  cannot restore credentials when a new server reuses the ID.

## Integration sequence and proof

1. **0.33 through 0.34.1.** Reconcile Stop, stale ACKs and continuation
   recovery against the [fork's replay rules](../fork-diff.md). Exercise
   one interrupted continuation, one assistant message and one terminal
   receipt across a cold restart. Take job supersession (#2858) with its
   scheduler and queue changes. Upgrade Computer to `^0.10.0` with Think
   and run the browser workspace tests. Keep the scheduling eval excluded.
2. **0.35 with the 0.35.1 fixes.** Move Agents, AI Chat and Think together.
   [The migration](https://github.com/cloudflare/agents/blob/c0b41c0c2c0b839eb3232860bf87afc0134960d6/packages/agents/src/release-migration.ts)
   runs synchronous SQL and KV steps in one `transactionSync`. Test actual
   0.32 fork fixtures as well as 0.34 fixtures. Users may skip the intermediate
   build. Force a failure in the last step, reopen and retry. Check tasks,
   scheduled jobs, partial streams, submissions and pending approvals once
   on a root and once on a facet. Old tables can intentionally stay empty
   on facets. Verify the [documented queue limitation](https://github.com/cloudflare/agents/blob/c0b41c0c2c0b839eb3232860bf87afc0134960d6/docs/agents/chat-agents.md#upgrading-from-cloudflareai-chat-012)
   before rollout. AI Chat 0.12 can leave a message queued behind a streaming
   response stored without an answer at upgrade. Exercise #4001 and #4005
   for per-turn tools and prior tool steps before accepting the new harness.
3. **0.36 through 0.36.3.** Check the readonly boundary together (#4043,
   #4049, #4051, #4082, #4083, #4085). A replacement socket with the same ID
   must not inherit authority over a turn. Test approvals and tool answers
   after disconnect, and verify MCP auth URLs stay with writable clients.
   Assess these fixes for earlier backports where readonly clients are used.
4. **0.37.** The matching versions are Think 0.26.0, AI Chat 0.13.0,
   Codemode 0.5.9 and Voice 0.5.0. Both chat packages require Agents 0.37
   or later within 0.x. [Tracing](https://github.com/cloudflare/agents/blob/c0b41c0c2c0b839eb3232860bf87afc0134960d6/packages/agents/CHANGELOG.md#0370)
   is opt-in, but enabling it records content by default. Keep it off or
   set `content: false` and test against private markers. Check for duplicate
   spans and missing Think setup spans in Rook's telemetry tests.

### Runtime tests needed before 0.35

The [new facet wake path](https://github.com/cloudflare/agents/blob/c0b41c0c2c0b839eb3232860bf87afc0134960d6/packages/agents/src/lifecycle/durable-object-lifecycle.ts#L1517)
reports a child's next wake to the root without an explicit sync. Hold the
child commit and show that the output gate blocks the report. Test a late
drive reply after a newer wake and a root restart while the child is asleep.

Keep the fork's alarm serialization and handoff tests. In upstream Lifecycle
the alarm queue calls `.then(write)` and the facet drive calls `settle` from
a promise reaction that writes KV. JobDriver also settles detached work in
`.then()`. Exercise all three after a real task boundary under the await
transform. Check both timely and over-budget replies. A passing workerd run
alone cannot prove the local input lock is held. Include child deletion
during RPC teardown (#4048).

Upstream moved to `@cloudflare/vitest-plugin` (#3098). If changing the runner,
verify the exact oracle used by `scripts/test-sdk.mjs` and preserve the
do-runtime tests. Keep the existing root
`scripts/vitest/strip-node-modules-source-map-references.ts` helper.
Think's replay suite reads `design/models/traces/`. Include that suite in
the explicit gate alongside browser tests and both example journeys.

## Rook consumers to protect

Checked against Rook `ff8c2a5d5`, which pins `rook-sdk-c28192dcb392` and
Computer 0.8.0. Paths below are relative to Rook's `packages/`.

- **Shell stays local.** Upstream removed it in #2896. The fork's browser
  workspace still has a Shell peer. Rook's extension worker uses
  `@cloudflare/shell/git` and `@cloudflare/shell/state-methods` at runtime
  in `connectors/github.ts` and `connectors/workspace.ts`.
- **Recheck imports.** `agents/chat` drops `AbortRegistry` used by
  `root-agent.ts` for cancelling MCP calls and `STREAM_RESUME_NONE_REASONS`
  used by the alarm/facet integration test. Preserve cancellation ownership
  while replacing these imports.
- **Rebuild the fork hooks on ThinkHarness.** `conversation-agent.ts`
  uses `TurnContext.messageIds` to replay per-message context and
  `listRecoverableChatRequests()` to restore activity. `worker-agent.ts`
  uses `prepareModel` and the workspace media overrides. These hooks need
  explicit equivalents. Run the context replay, Stop and media fixtures.
- **Keep the receipt tied to the displayed reply.** Upstream
  `ChatTurnEndEvent.messageIds` names user messages.
  `think-app/app/conversation/telemetry.ts` waits for
  `assistantMessageId` to reach the rendered transcript. Verify this
  across reconnect, interrupted continuation and compaction.
