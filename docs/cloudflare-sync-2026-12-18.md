# Agents 0.37.1 and Rook upgrade checks, December 18, 2026

Keep the published Rook catalog on its existing pin until the release
checks below pass against immutable release assets and a backed-up canary.
The [consumer guide](../vendor/agents/docs/rook-0.37-migration.md) pairs
the local branches and reproduces the install. The
[fork inventory](../vendor/agents/docs/fork-diff.md) tracks the remaining
patches and their removal conditions.

## Current candidate

Pair do-runtime `0b6b96a1` with Rook `4b22a064a` and the 0.84 component port
`2e7e5178`. The [workerd review](workerd-sync.md#december-17-2026-audit)
advances the oracle to December 17. The compatibility date stays at July 1.
Rook's application code is unchanged since `f698b0030`. The follow-up
commits change two tests and the flake log. The earlier
[verification results](#local-verification) apply to the revisions named there.

For the newer component base and [Rook #287](https://github.com/WebMCP-org/rook/pull/287),
see the [separate 0.85 preview](../vendor/agents/docs/rook-0.37-migration.md#choose-the-matching-component-branch).

### Candidate verification

The [SHA-256 file](cloudflare-sync-2026-12-18.sha256) identifies the nine
local packages and production ZIP used here. Rook built the ZIP at
`f698b0030`. Its later test changes leave the extension code unchanged.
Keep the published catalog pinned pending the [release checks](#storage-and-release-boundaries).

| Check | Result |
| --- | --- |
| SDK | 7,565 passed and two upstream TODOs on both workerd pins. The optional Pyodide suite passed 34 separately. |
| Runtime | 1,176 unit tests, 109 shared checks each on workerd, Node and both transformed runtimes, and 124 on Chromium. All 1,736 passed in the clean build and again in the development checkout. |
| Examples | 117 passed, including cold actor replacement and service worker shutdown. |
| Upgrades | Four storage rehearsals passed with the same [AI Chat drain requirement](migrations.md#drain-in-memory-ai-chat-turns-before-an-upgrade). |
| Consumers | 801 component and 51 Storybook tests passed. Rook passed 1,545 integration, nine passkey, 122 companion and 185 standalone CLI checks. Two live Codex cases stayed off in both Rook and the CLI. |
| Rook application and browser | Each of Chrome 145, 159 and 160 passed 162 application and 95 browser tests. All 771 passed with one worker per suite and retries disabled. The opt-in upgrade case ran separately with the earlier staging build. |
| Production ZIP | 60 passed across both baselines and Chrome 145, 159 and 160. The managed storage schema also passed validation. |
| Scheduled follow-ups | All three Chrome versions delivered both replies exactly once and reopened with an empty schedule. The panel was closed across the first deadline and Chrome across the second. |

These counts overlap. The packaging, type, format, lint, workflow and
export checks passed. The development check also rejected stale Workers
types in a separate vendor install and an outdated peer rule.
Rook's `pnpm peers check` still exits with the two [dependency mismatches](#local-verification)
for Effect and AI. No live account, release or deployed profile changed.

### Reproduce the upstream comparison

Cloudflare's [Agents release](https://github.com/cloudflare/agents/tree/4a34d575f859d6e65d786e386749d4a510c411d6)
is the SDK baseline. We reconciled release trees in stages. An entry in the
[triage ledger](../vendor/agents/docs/audit/agents-0.37-triage.csv) records
upstream ancestry, including changes outside the shipped packages. Local
commits group the selected changes and the tests that explain them.

All 995 Agents SHAs match the range, including three merges. Of those, 818
touch one of the six package directories and 594 touch a path changed in
the original fork. We checked subjects, first release and paths against
each commit's first parent, including merges. The workerd ledgers cover
1,953 commits. We checked subjects and parents for all of them, plus paths
for the 1,514 single-parent commits. The 439 merges record ancestry only.

Run this in Bash at the runtime root with full upstream clones and release
tags. Both comparisons should produce no output. The last command lists
the current differences by file, including tests and manifests.

```bash
agents=/path/to/cloudflare/agents
workerd=/path/to/cloudflare/workerd
diff <(git -C "$agents" rev-list agents@0.32.0..agents@0.37.1 | sort) \
     <(sed 1d vendor/agents/docs/audit/agents-0.37-triage.csv | cut -d, -f1 | sort)
diff <(git -C "$workerd" rev-list v1.20261031.1..v1.20261217.1 | sort) \
     <(awk -F, 'FNR > 1 {print $1}' docs/workerd-sync-2026-12-16.csv docs/workerd-sync-2026-12-17.csv | sort)
upstream=$(git -C "$agents" rev-parse 'agents@0.37.1^{}')
GIT_ALTERNATE_OBJECT_DIRECTORIES=$(git -C "$agents" rev-parse --path-format=absolute --git-path objects) \
  git diff --no-renames --name-status "$upstream:packages" HEAD:vendor/agents/packages -- \
    agents think ai-chat voice codemode
```

Across those five packages, 1,561 of 1,657 upstream files match byte for
byte with the same file mode. Of the rest, 92 differ and four are omitted
(the three Evalite files and a test importing an excluded payment example).
The fork adds 45 files. The narrower [production count](cloudflare-sync-2026-12-17.md#how-much-fork-code-remains)
is 50 TypeScript files, 2,710 added lines and 669 removed. At Rook's
[published 0.32 pin](https://github.com/WebMCP-org/do-runtime/releases/tag/rook-sdk-c28192dcb392),
the same measure was 74 files, 8,500 added and 4,330 removed
(`sdk_delta be1749221ab3efc8be4e976d8e7d8344d1446032 c28192dcb392`).
That reduces the production diff from 12,830 to 3,379 lines, about 74%.
This measures maintenance scope. It says nothing about latency. The shared State
write helper moves existing code, increasing the line diff while removing
the second SQL write implementation. Shell stays at its previous pin.
Browser Workspace is local.

### Changes since the first rehearsal

- State hydration and normal writes use the same SQL error handling.
  An oversized upgrade leaves the old row readable and the cache empty.
  The regression retries hydration without issuing change notifications.
- The SDK checks now run the upstream optional-peer bundle check, all
  Code Mode Worker and Agents observability tests, and AI Chat turn spans.
  The MCP snapshot includes the open object signatures produced by the
  fork's schema printer. The restored skill runner suite needs Pyodide and
  remains a separate check.
- A queued alarm cannot rearm the old actor's wake over its replacement.
  Shutdown releases stalled callers. A callback refused before dispatch
  leaves the shared shutdown error unchanged.
- Classic WebSockets and hibernatable sockets have independent limits.
  Close delivery respects the input gate and permits a final reply where
  workerd does. The pair and MessagePort tests distinguish an empty close
  frame from an explicit reserved status.
- The three Worker base classes respect inherited context and environment
  accessors. CI checks the installed workerd and Workers types, the
  Miniflare binary path and the executable's reported date before SDK tests.
  A deliberate override to the December 16 binary failed that check.

### Upgrade diagnostics

One Chrome 145 Store upgrade at `6b67fb41` timed out after 20 seconds.
The panel was still connecting to the directory. It had no transcript or
model failure notice. Six independent repetitions there and six at
`0b6b96a1` recovered the interrupted reply exactly once. Some successful
runs also replaced the initial service worker. One successful diagnostic
run logged an error reading `onMessage` during startup. The earlier full
ten-test release suite passed on a fresh profile. The cause of the timeout
remains open in Rook's `docs/flaky-tests.md`. The original deadline and
request counts remain in force.

The 0.32 staging panel could mark a completed first answer read before
the rehearsal observed its notification. Wait for the actual answer and
for streaming to stop before scheduling both follow-ups. A separate Node
22 CLI check exhausted its 50 ms lease between two real HTTP requests.
The test relay now uses Effect's TestClock to assert the conflict at
49 ms and a successful grant at 50 ms.

Keep the tested tarballs together. Comparing two clean builds found a
different order of generated imports and aliases in three Agents harness
files. The other 587 files in that package matched. Recheck release assets
by digest before changing the catalog.

## Five commits after 0.37.0

The [previous checkpoint](cloudflare-sync-2026-12-17.md) covered the first
990 commits. The [patch release](https://github.com/cloudflare/agents/compare/agents@0.37.0...agents@0.37.1)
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

The initial 0.37.1 build kept the December 16 oracle and July compatibility date. To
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
include experimental hibernation hooks, RPC target lifetimes, stub retries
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

The follow-up at `2e7e5178` changes only the Workspace Explorer tests.
Chrome could reject the example image before the late resolver assertion.
The test now uses separate object URLs backed by a real one-pixel PNG, so
the browser can display the second file even after the first request resolves.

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
a half hours. Three used the earlier runtime at `0a083fe2` with Rook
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
