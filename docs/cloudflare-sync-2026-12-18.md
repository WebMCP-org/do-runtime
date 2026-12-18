# Agents 0.37.1 and Rook upgrade checks, December 18, 2026

Keep the published Rook catalog on its existing pin until the release
checks below pass against immutable release assets and a backed-up canary.
The [consumer guide](../vendor/agents/docs/rook-0.37-migration.md) pairs
the local branches and reproduces the install. The
[fork inventory](../vendor/agents/docs/fork-diff.md) tracks the remaining
patches and their removal conditions.

## Five commits after 0.37.0

The [previous checkpoint](cloudflare-sync-2026-12-17.md) and
[triage ledger](../vendor/agents/docs/audit/agents-0.37-triage.csv)
cover the first 990 commits. The [patch release](https://github.com/cloudflare/agents/compare/agents@0.37.0...agents@0.37.1)
adds five more.

| Cloudflare change | Decision |
| --- | --- |
| [#4093](https://github.com/cloudflare/agents/pull/4093) | Take the Code Mode fix and test for a provider named `result`. |
| [#4096](https://github.com/cloudflare/agents/pull/4096) | Keep the fork's newer Vite 8.3.0 development dependency. |
| [#4097](https://github.com/cloudflare/agents/pull/4097) | Move the vendor lockfile's semver resolution to 7.8.6. |
| [#4108](https://github.com/cloudflare/agents/pull/4108) | Take the durable OTLP turn identity, including usage across retries. Keep the native parent from the submitting RPC through the first cold wake. |
| [#4094](https://github.com/cloudflare/agents/pull/4094) | Build locally with Agents 0.37.1 and Code Mode 0.5.10. Think stays at 0.26.0. |

[Cloudflare #4100](https://github.com/cloudflare/agents/pull/4100)
follows the release. It widens the MCP client and server peer ranges
to `^2.4.0`. Keep the release's exact `2.4.0` peers until the next sync.

The workerd oracle and compatibility date stay unchanged. To
measure the production delta, use the [same counting function](cloudflare-sync-2026-12-17.md#how-much-fork-code-remains)
with `sdk_delta 4a34d575f859d6e65d786e386749d4a510c411d6 0a083fe2`.

At both `c22e1c83` and `0a083fe2` the fork changes 50 production files,
with 2,697 lines added and 655 removed. That is 3,352 changed lines,
down 75% from 13,443 at the 0.34.1 checkpoint. This uses the same
exclusions, including tests, generated files, Shell and the fork-owned
browser workspace.

## Two runtime fixes after the SDK checkpoint

The [workerd ledger](workerd-sync.md#december-16-2026-audit) tracks
1,915 commits separately. The following changes leave the SDK delta
above unchanged.

- At `0b540e9a`, duplicate deliveries for the same alarm time share the
  pending or running result. Only the owner receives the detailed error.
  A new timestamp replaces a waiting delivery. After a successful run,
  the deferred SQLite deletion must flush before a late duplicate arrives.
  This covers duplicate delivery to one actor. External side effects
  still need to tolerate retries after a crash.
- At `0a083fe2`, a WebSocket peer reads a Blob before dispatching later
  messages or close. The same mixed batch queues 29 bytes on workerd,
  Node and the browser. Classic sockets default to Blob and support
  `binaryType = "arraybuffer"`. Hibernatable sockets and the MessagePort
  bridge consume bytes. External transport buffering is observable only
  when the transport exposes it.

The [remaining differences](workerd-sync.md#reviewed-differences-and-next-probes)
include classic socket limits, experimental hibernation hooks, stub retries
and SQLite versions.

## What the browser caught

- A panel can lose a user send or just its acknowledgement. Rook opts
  into a single retry of the original frame on a matching idle probe.
  The SDK checks the transcript loaded before the listener mounted, too.
  In a two-panel check, 16 newer replies evicted the receipt. Counting
  provider requests after one further turn caught the duplicate, 19
  calls instead of 18. The regression requires 18.
- A cancelled question remained in SQLite while the panel showed the
  previous transcript. The regression holds a snapshot across the write.
  A changed session now invalidates the late read for both full and
  byte-limited histories.
- A replay cursor can include previous attempts. Delaying the stream
  until the next attempt failed two upstream tests where recovery waits
  for a decision. Keep the immediate replay. When the same reply starts
  again during that replay, forward any new metadata without clearing
  the text. The ten-interruption test checks the visible partial and
  the user's Retry. The CLI skips sequence numbers it already printed.
- A parent can finish before its child actually stops. The owner confirms
  shutdown on the retained task so a reconnecting tab sees the same
  result as a live tab. Rook can then return the loaned tab.
- A live finish can arrive before the replayed start. A workerd test held
  an older child's read while a second child finished. The tab still
  reported the second child as running. The React hook now holds the
  finish through that replay and drops unmatched results at its end.
- A user can open the child between the parent's announcement and facet
  registration. Delaying the identity digest in Chrome reproduced a
  permanent 4404. Rook now returns a retryable response for a known,
  active child within one call timeout. The same selection then opens
  without a second click. A missing facet never grants access.
- A follow-up that fell due with Chrome closed reached model selection
  before profile verification. A six-second delay reproduced the same
  error during recovery of a Store chat. The root now budgets for the
  background connection and the profile read. A missing report still
  rejects the model call. Direct tool calls still check immediately.
- Chrome can stop the service worker after a scheduler commit and
  before the first wake reaches the Chrome journal. Closing the offscreen
  document then left the event pending until another startup. The runtime
  [Chrome helper](../src/browser/alarm-coordinator.ts) sends that same
  projection once more if the reply channel closes. Rook and the example
  opt in. Stale generations lose to newer ones. A storage refusal still
  reaches the caller. The example now releases its child stores when the
  root breaks so a replacement can reopen them.
- A panel observing a server-started reply could show partial text and
  no error until the user reopened it. The hook now keeps the observed
  failure until the next reply or dismissal. Cloudflare's reconnect test
  caught an early version that also dismissed independent client errors.
  The live panel must show a cut stream immediately and clear the notice
  after a successful Retry.
- Chrome 160 reproduced a [setup failure from CI](https://github.com/WebMCP-org/rook/actions/runs/49988560951/job/154086545419).
  When Skip beat the first alarm, Think correctly reported an aborted
  submission with no start time. Rook's outcome still said completed.
  The Rook test holds the first delivery and checks the saved outcome
  and roster. Only a never-started first submission can correct the idle
  row. Later cancellations cannot overwrite another operation.
- Rook restores its actor and caller context after Chrome grants a Web
  Lock. A project link write exposed this when it entered SQLite after
  losing the actor context. The general runtime needed no new shim.

[Rook #294](https://github.com/WebMCP-org/rook/pull/294) consolidated
messenger and mounted workspace tests while the port was underway. The
updated Rook branch keeps the shared delivery test and splits a file
link between posts in Slack and Discord. Each provider must post both
pieces of text before sending the attachments once.

## Shared components

The published Rook UI can run against the candidate, but its peer ranges
still specify Agents 0.32, Think 0.23 and Computer 0.8. Compiling either
[0.84.0](https://github.com/WebMCP-org/design-system/pull/373) or
[0.85.0](https://github.com/WebMCP-org/design-system/pull/376) against
the candidate exposed 48 diagnostics. The hook reports a running child
as soon as the parent announces it. Only the server has a separate
`starting` state. The collection type now comes from the hook. The
fixtures also used a removed recovery callback and expected an older
empty snapshot to hide a newer saved first prompt.

The local component port at `2c16861e` starts from the same 0.84.0
source as Rook. It keeps the [password settings change](https://github.com/WebMCP-org/design-system/pull/375)
separate. That change requires a new settings host and removes
`EmployeePasskeyVault`. Moving Rook to that interface is independent of
the runtime upgrade.

## Local verification

These checks pair do-runtime `0a083fe2`, Rook `f698b0030` and the
0.84 component port `2c16861e`. The runtime and SDK counts come from a
clean checkout with the frozen lockfiles. Rook and the components used
local tarballs in disposable clones. The four shell blocks in the
[guide](../vendor/agents/docs/rook-0.37-migration.md) ran from the local
branches, including Rook's workflow validation, `ci:verify` and 24 focused
Playwright checks. The full browser matrix ran at `2b82b8653`.
Its successor `f698b0030` adds only the two-deadline staging test and
its instructions. The rows overlap. Do not add them together.

| Check | Result |
| --- | --- |
| SDK build, formatting, lint and types | Passed. The SDK tests passed 7,179 cases. Two upstream model tests remain marked to do. |
| Runtime, oracle and package exports | 1,702 checks passed across the runtime projects. The workerd pin, type checks, package validation and example builds passed. |
| Examples | 117 checks passed, including loss of the service worker before the journal write and during delivery. |
| Shared components | 801 focused tests and 51 Storybook cases passed. |
| Rook integration | 1,545 passed. The two opt-in live Codex checks over HTTP and WebSocket stayed off. |
| Independent consumers | Nine passkey cases, 122 companion tests and 185 standalone CLI tests passed. The CLI also skipped the two live checks. |
| Rook application and browser | 162 application and 95 browser tests on each of Chrome 145, 159 and 160. All 771 passed with one worker per suite and retries off. |
| Production ZIP | Ten checks for each baseline on Chrome for Testing 145, 159 and 160. All 60 passed with one worker per suite and retries off. |

The production ZIP matrix passed on both local Rook revisions. On
Chrome 159, three extra runs against the Store baseline passed all 30
checks at `2b82b8653`. The final clean build at `f698b0030` also passed
the managed schema and artifact checks. The setup Skip regression
passed 12 consecutive runs on Chrome 160.

Separate staging probes upgraded profiles from the 0.32 baseline. On
each Chrome version the probes carried forward a completed delegated
task, a running one and one waiting for human input. They also upgraded
a scheduled follow-up before and after its deadline. All 15 cases passed.
A separate test on each version delivered four simultaneous overdue
follow-ups to their two original chats.

Rook now includes the opt-in `follow-up-upgrade.application.spec.ts`
test. It passed on all three Chrome versions at `f698b0030`. The
earlier staging build schedules two follow-ups in one conversation.
After the in-place upgrade the first deadline passes with the panel
closed. Chrome must then project the second deadline. The browser
stays closed across that deadline. Reopening the original chat must
show both answers, and a further restart must yield an empty schedule
and exactly one reply per prompt.

Longer runs of this scenario used 20 disposable profiles across
successive builds. All 20 had one reply per prompt and no pending
follow-ups after the second restart. The longest run lasted four and
a half hours. Three used the final runtime at `0a083fe2` with Rook
`2b82b8653`, one per Chrome version. Those ran for 41, 45 and 47
minutes, respectively, with real deadlines and no clock overrides.

Rook's `pnpm peers check` still reports two mismatches.
`@effect/platform-node-shared@4.1.4` requests `effect ^4.1.4` with
4.1.1 installed.
`@openai-oauth/ai-sdk@2.0.0` requests `ai ^6.0.116` with 7.0.133
installed. The paired component build removes the Agents, Think and
Computer peer warnings. No real account or live model was used.

## Storage and release boundaries

The [storage rehearsal](../scripts/rehearse-sdk-migration.mjs) passed with
the fork and, separately, the stock 0.35.1, 0.37.0 and 0.37.1 targets.
All four runs exposed the same AI Chat queue gap.
The fork uses Cloudflare's migrations. An old AI Chat owner can hold
requests only in memory. [Drain it before stopping](migrations.md#drain-in-memory-ai-chat-turns-before-an-upgrade).
A user message in history alone cannot tell an upgrader whether a tool
already ran. Rook uses Think's durable submissions.

Two inputs exercise different upgrade paths.

- The [Store build workflow](https://github.com/WebMCP-org/rook/actions/runs/41345339710)
  produced Rook 1.1.0.1060 at `f553e1189f46ef4c5254175bc2850db15912bae1`.
  It uses Agents 0.27 and do-runtime 0.12.1. Artifact `13099647938`
  has outer SHA-256
  `cae7df72a328556b395c8edcc9d4235dc58dd6a51fbd94f6958f7bdaf70e655a`.
- A local production build of Rook 1.1.0.1372 at `0e398ee0c` uses the
  [published 0.32 SDK](https://github.com/WebMCP-org/do-runtime/releases/tag/rook-sdk-c28192dcb392).
  It exercises the current source baseline independently of the Store build.

Chrome 159 and 160 sometimes showed a failed stream during the Store
upgrade check. The original logs could not identify the writer. Cutting
the loopback socket while the old host could still write reproduced the
error without a recovery request. The release test now exercises both
outcomes. For an interruption it closes the panel and its offscreen host
while the stream is open. For a failed request it closes the socket first.
Only the interruption should resume without a user action. Both paths
check the number of requests after another turn and a cold restart.

Use a disposable Chrome profile and loopback provider. Keep an untouched
pre-upgrade backup. Roll back by restoring that backup under the previous
build. Never let an older writer open a database the candidate migrated.
