# Rook consumer migration to Agents 0.37

Rook `ff8c2a5d5` pins `rook-sdk-c28192dcb392` and Computer 0.8.0.
An isolated checkout passed its extension build, typecheck and selected
integration suites on the 0.34.1 fork with Computer 0.10.0. For the 0.37
comparison the checkout retained the same runtime, Shell and browser
workspace. It used Computer 0.10.0 with Agents 0.37.0, Think 0.26.0 and
Codemode 0.5.9. The published SDK lacks the browser messenger exports in
the extension's `src/offscreen/worker/host/vite-aliases.ts`. The fork
keeps them. The Rook source migration below remains separate from the
Durable Object data migration. Keep Rook on its existing pin until tested.

## Release blockers

The isolated checkout failed WXT bundling at `UnfinishedToolInputError`.
The extension, Think app and CLI emitted 83, 16 and 7 TypeScript diagnostics
respectively. They overlap because projects import shared source. Run all
three checks after changing the client and turn interfaces.

The final contract run passed 518 of 524 tests. Preserve these cases when
changing the consumer.

| Failing fixture                            | Failures | What to verify                                                                                            |
| ------------------------------------------ | -------: | --------------------------------------------------------------------------------------------------------- |
| `reply-attachment-hook.contract.test.ts`   |        4 | One whole reply, correct delivery surface, attachment order, and no duplicate delivery if the hook throws |
| `discord-turn-boundaries.contract.test.ts` |        1 | A failure after delivery cannot turn a completed response into an interruption                            |
| `workspace-context.contract.test.ts`       |        1 | The bounded memory index still renders inside the system prompt                                           |

Replacing the two standalone block calls with `renderSystemPrompt()` in a
temporary copy passed all seven workspace-context tests. The table counts
the unchanged Rook tests. The three earlier compaction failures passed
against the updated SDK with no consumer edit.

## Storage and replay

- Rook uses Think and its React client. The extension has no AIChatAgent
  subclass. The unanswered 0.12 AI Chat queue fixture is specific to that
  in-memory queue. Test the durable Think submissions that Rook actually
  sends from `root-agent.ts`. Do not infer a missing submission from
  transcript text.
- No direct consumer requiring a top-level message `createdAt` Date was
  found in the extension or Think app. The numeric timestamps on threads,
  waits and submissions are separate. Test persisted message metadata in
  UI history before adding a conversion.
- Rook's stateless OpenAI requests require the encrypted reasoning and
  grouping ID. Verify both the provider request and the replay in
  `openai-reasoning.integration.test.ts`. Keep upstream's handling for
  plain reasoning IDs and provider-executed tools.
- For submission tracing, use `beforeTurn({ requestId })` to look up
  `inspectSubmission(requestId).metadata`. Bind a trusted, server-generated
  parent around the model call with `withWorkerTraceparent`. A scope around
  the lookup ends too early. The [rehearsal](../../../scripts/rehearse-sdk-migration.mjs)
  checks both old and new submissions. Keep untrusted client metadata out
  of trace propagation.

## Consumer work

Paths below are relative to `packages/extension/src/offscreen/worker`
unless a package is named.

1. In `agents/worker-agent.ts` and `agents/conversation-agent.ts`, import
   the Think `Session` from `@cloudflare/think` for `onCompactionError`.
   Keep `conversation/compaction.ts` and its boundary contract. The fork
   retains `protectHead` and `minTailMessages` for oversized turns.
   Replace `worker-agent.ts`'s import of `UnfinishedToolInputError` with
   detection at the provider stream boundary. Test a truncated tool input
   separately from a reported token limit. Only the former should retry.
   Resolve the authorized model before the first workspace tool reads its capabilities.
   Test image and PDF parts, a provider interruption, and recovery.
2. Move turn context replay and history clearing to the harness. Correlate
   each stored user ID with the model messages it generated after
   truncation, compaction and tool expansion. Array indexes alone do not
   establish that correspondence. Exercise `turn-context-replay.integration.test.ts`.
   In `workspace-context.contract.test.ts`, render standalone blocks with
   `ContextBlocks.renderSystemPrompt()`. The stateful `Context` owns
   `freezeSystemPrompt()`. Keep the cap on the memory index read.
3. Use `this.harness.session().pending()` as the basis for recovering
   roster activity. It includes queued and running operations. Verify
   which operations are submissions and which should own a displayed
   recovery. Use the stable operation ID across recovery. Session
   `abort()` stops open chat operations and continuations. Keep explicit
   cancellation and confirmation of delegated runs. Reconcile the tab
   handoff, release and structured results in `agents/delegated-run-agent.ts`,
   `connectors/agents.ts` and the conversation agent. Run the delegation,
   Stop and facet reentry tests.
4. In `agents/root-agent.ts`, own pending MCP controllers by request ID.
   Register before awaiting I/O, reject duplicate live IDs, propagate the
   abort reason and remove the entry when the call settles. Reconnect the
   dynamic messenger routes in `messengers/runtime.ts` and test Slack and
   Discord text, attachments and exactly one completion per delivery.
   `onReplyComplete` and the old file surface are gone. Think's native
   attachment renderer posts text or markdown. Retain binary delivery in
   the provider adapter and correlate it with a completed turn. Track
   completion separately from subsequent bookkeeping failures.
5. Update `packages/cli/src/client.ts` and `packages/think-app/host/think-host.ts`
   for upstream typed calls, timeout and disconnect behavior. Update
   `packages/think-app/app/conversation` for initial history, request
   acknowledgement, trace propagation and terminal receipts. Upstream
   `ChatTurnEndEvent.messageIds` names user messages. A visible completion
   still needs its rendered assistant reply. Check the first-run UI's
   run collection and statuses after reconnect.
6. Run extension, Think app and CLI typechecks separately. Build WXT,
   then run host, offscreen, contract and Chromium tests with the same
   packed SDK. Check schedules via the public API because
   `_runDeclaredScheduledTask` was an internal callback. Use observed
   behavior for fixtures that imported old chat protocol constants.
