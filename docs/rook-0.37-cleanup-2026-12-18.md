# Rook and Agents 0.37.1 cleanup

Use the [paired installer](../vendor/agents/docs/rook-0.37-migration.md#reproduce-the-paired-build)
with do-runtime `alex/agents-037-integration` at `1f8b605c`. Both published
component versions still import the removed `@cloudflare/think/schedules`
entry. The [checksums](rook-0.37-cleanup-2026-12-18.sha256) identify the
local packages and production ZIPs used for the browser runs.

| UI | Design system | Rook | Chrome extension |
| --- | --- | --- | --- |
| 0.84 | `alex/agents-037-components-084` at `99265903e` | `alex/rook-agents-037-current` at `8087202e4` | 1.1.0.1410 |
| 0.85 | `alex/agents-037-components-085` at `27b0540f3` | `alex/rook-agents-037-components-085` at `6c5bd4f1c` | 1.1.0.1456 |

## Two changes worth making now

**Schedule validation.** Rook and the form now use the
[parser used by the scheduler](https://github.com/cloudflare/agents/blob/4a34d575f859d6e65d786e386749d4a510c411d6/packages/agents/src/schedules/declared-timing.ts#L113-L148).
The fork exposes it through one browser-safe Agents entry. Replace
`tryParseDeclaredTaskSchedule` with `tryParseDeclaredSchedule` and
`ThinkScheduleFormTiming` with `ParsedDeclaredSchedule` from
`agents/schedules/declared-timing`. Pass the whole parser result to the
form, including `normalizedSchedule`. The editor can default to the
viewer's timezone. A saved wall-clock expression must carry its zone.

Creation and edits validate timing before reading an automation or writing
its inputs. An invalid interval with a timezone leaves the saved row alone.
Rook rechecks the revision after asynchronous preparation and carries the
original workspace pointer through edits. No stored shape changed.

Against [upstream](https://github.com/cloudflare/agents/tree/4a34d575f859d6e65d786e386749d4a510c411d6),
the [production diff](cloudflare-sync-2026-12-17.md#how-much-fork-code-remains)
went from 50 files (+2,710, −669) at `0b6b96a1` to 49 (+2,692, −669).
The remaining [fork entry](../vendor/agents/docs/fork-diff.md) can go
when Agents exposes the parser publicly.

**Provider recovery.** Rook still handles exhausted allowances, stalled
streams and unfinished tool input. For ordinary failures it lets
[Think](https://github.com/cloudflare/agents/blob/4a34d575f859d6e65d786e386749d4a510c411d6/packages/think/src/think.ts#L8244-L8268)
use the [SDK classifier](https://github.com/cloudflare/agents/blob/4a34d575f859d6e65d786e386749d4a510c411d6/packages/agents/src/chat/provider-errors.ts#L67-L98).
A new browser integration test failed with the old text matcher. A 503
saying “Context window service unavailable” during a partial tool call
sent a fresh conversation into compaction and left it without an answer.
It now recovers with one reply. A second test sends a 400 with the overflow
code only in the response body. The fixture returns a reply only once it
sees the compacted summary. Both errors come from the test model.

## SDK review

We reviewed the releases since Rook's [0.32 pin](https://github.com/WebMCP-org/do-runtime/releases/tag/rook-sdk-c28192dcb392)
through [0.37.1](https://github.com/cloudflare/agents/pull/4094).
That covers 11 [Agents](../vendor/agents/packages/agents/CHANGELOG.md)
releases, six [Think](../vendor/agents/packages/think/CHANGELOG.md),
six [AI Chat](../vendor/agents/packages/ai-chat/CHANGELOG.md) and four
[Code Mode](../vendor/agents/packages/codemode/CHANGELOG.md) releases.
Shell and Voice stayed at 0.5.0. See the [commit inventory](../vendor/agents/docs/audit/agents-0.37-triage.csv)
for the upstream changes.

1. **CLI startup is the next issue to resolve.** The 0.85 directory
   already uses [terminal connection errors](https://github.com/cloudflare/agents/pull/4071).
   CLI startup and receipt inspection await `client.ready`. In four
   loopback tests the first socket closed before identification.
   Codes 1008 and 4001 reported a terminal error. Codes 1012 and 1013
   reconnected and identified. In all four cases the original waiter
   remained pending because [a close replaces the promise](https://github.com/cloudflare/agents/blob/4a34d575f859d6e65d786e386749d4a510c411d6/packages/agents/src/client.ts#L788-L814).
   The CLI can wait until its deadline. Agree on the SDK lifecycle first.
   Preserve cancellation and never resend an unconfirmed submission.
2. **Keep long delegations readable after reconnect.** Finished runs share a
   [10,000-chunk replay budget](https://github.com/cloudflare/agents/blob/4a34d575f859d6e65d786e386749d4a510c411d6/packages/agents/src/agent-tool-parent.ts#L3696-L3738).
   The [SDK regression test](../vendor/agents/packages/agents/src/tests/agent-tool-connect-replay.test.ts)
   covers three 4,000-chunk runs. The oldest gets just its start and end.
   The component tests cover a completed lane with a summary and no
   progress. A useful next check is the combined case in a reconnected
   panel. Retain progress events for visible work. Page
   through `getAgentToolChunks` only where full history is needed.
3. **Use author metadata for display if needed.** A
   [messenger event](https://github.com/cloudflare/agents/blob/4a34d575f859d6e65d786e386749d4a510c411d6/packages/think/src/messengers/events.ts#L75-L117)
   can carry `ctx.messenger.author`. Keep each message's author for
   multi-author bursts. Authorization still belongs to the host.

Keep automatic reruns limited to safe reads. A browser submission or shell
command may already have taken effect. Coordinate [tracing](../vendor/agents/packages/think/CHANGELOG.md#0260)
with the existing Rook Cloud branch. For an actor last started before
Think 0.20, [start it once on 0.20–0.24](../vendor/agents/packages/think/CHANGELOG.md#0250)
to preserve pending workflow notifications. The [Store baseline](https://github.com/WebMCP-org/rook/blob/f553e1189f46ef4c5254175bc2850db15912bae1/pnpm-workspace.yaml)
already uses Think 0.20.1. Keep a pre-upgrade copy for rollback.

## Real Rook loop

Following the [passkey branch guide](https://github.com/WebMCP-org/rook/blob/0b1ba0394b7488b0eee472c7d23b2e6ada510787/docs/testing.md#the-real-rook-loop),
we started the 0.85 candidate with a fresh profile, a private relay and the
real model. After each CLI turn a separate Agents client read the directory
state through the relay. The directory started empty.

> Set up a recurring task called Orchard 0d2a1676 for every weekday at 9:10 AM in Los Angeles. Its job is to count the lines in /tmp/inventory.txt and save the count in /tmp/count.txt. Just schedule it for now.

The task was enabled at revision 0 with the next run on Monday, December
21 at 09:10 in America/Los_Angeles.

> Change the existing Orchard 0d2a1676 task to run every 6 hours. Keep its instructions the same.

The same ID advanced to revision 1. The instructions were identical and
the interval was 21,600,000 ms. Both snapshots showed zero executions.

> Remove the Orchard 0d2a1676 recurring task.

The directory was empty again. All three CLI turns completed successfully.
We stopped the isolated runtime before the first deadline.

## Verification

### Runtime and consumers

A fresh checkout passed the workerd 1.20261217.1 pin check, type checks,
package validation and 1,176 unit tests. The same conformance suite passed
on workerd, Node and both transformed hosts (109 each), plus 124 in the
browser. The runtime implementation and the Workers sync pin are unchanged.

The SDK passed static checks, package exports and optional peer checks.
The full run started before the schedule test selection expanded. It
passed 7,565 tests. A separate run of the final Agents selection on the
same workerd passed 2,967 cases plus seven transformed cases. Counting
the 29 additional schedule cases once gives 7,594 passes across 413
files with two existing upstream TODOs.

| Local check | 0.84 | 0.85 |
| --- | ---: | ---: |
| Design system tests | 1,709 | 1,709 |
| Focused schedule stories | 9 | 9 |
| Rook workflow checks | 4/4 | 4/4 |
| Rook CI tasks | 35/35 | 35/35 |
| Rook Vitest passes | 1,547 | 1,550 |
| Rook tooling tests | 17 | 17 |

Both component branches passed build, catalog, lint and type checks.
All 33,760 comparisons of parsing and timezone behavior with the old UI
agreed. Rook left the two opt-in Codex CLI tests off on each branch.
The installer rejected absent, mismatched and duplicate component builds
before modifying the checkout. Both matching installs succeeded.
A second build from clean checkouts reproduced the design-system test
counts and all Rook workflow, CI, Vitest and tooling results above.

The checksums identify specific builds. Repacking can change generated
chunk names, declaration layout and import order. The fresh runtime
archive also included a README update since the previous build. Its
other files and the Think archive matched. Publish and test a single
immutable set of packages before changing the catalogs. The [release
sequence](../vendor/agents/docs/rook-0.37-migration.md#before-changing-the-release-catalog)
still applies. The existing [peer warnings](cloudflare-sync-2026-12-18.md#local-verification)
remain for Effect 4.1.1 versus ^4.1.4 and AI 7.0.133 versus ^6.0.116.

### Chrome checks

Each project used one worker, zero retries and isolated profiles. The
[earlier 855 checks](rook-0.37-consumer-2026-12-18.md#final-playwright-results)
ran on the previous 0.85 build. This pass selected schedule, compaction,
telemetry and provider recovery cases and ran the release upgrade suites.

| UI | Chrome | Application | Browser | Scheduled upgrade | 0.32 upgrade | Store upgrade |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 0.84 | 159.0.8154.112 | 13 | 1 | 1 | 10 | 10 |
| 0.85 | 145.0.7632.6 | 13 | 1 | 1 | 10 | 10 |
| 0.85 | 159.0.8154.112 | 13 | 1 | 1 | 10 | 10 |
| 0.85 | 160.0.8195.19 | 13 | 1 | 1 | 10 | 10 |

All 140 checks passed with no skips. The scheduled upgrade delivered each
of two replies once, including a deadline with the panel closed and one
with Chrome offline. The release checks distinguished an interruption
that should resume from a failed stream that needs an explicit retry.
Each production ZIP also passed managed storage schema validation.

From the extension directory, use the [paired build](../vendor/agents/docs/rook-0.37-migration.md#reproduce-the-paired-build)
and the [two baselines](cloudflare-sync-2026-12-18.md#storage-and-release-boundaries).
Point `STAGING` and `PRODUCTION` at separate candidate unpacked directories.
Use the 0.32 staging build for `OLD_STAGING`. Run the last command once
with each unpacked production baseline as `PREVIOUS`.

```sh
export THINK_E2E_BUILD_DIR="$STAGING"
pnpm exec playwright test --workers=1 --retries=0 --project=application \
  -g 'schedule|/compact |a provider disconnect|a user submission traces|compaction export'
pnpm exec playwright test --workers=1 --retries=0 --project=browser -g 'scheduled getTab'
THINK_UPGRADE_BUILD_DIR="$OLD_STAGING" \
  pnpm exec playwright test --workers=1 --retries=0 --project=application follow-up-upgrade.application
THINK_RELEASE_SMOKE=1 THINK_E2E_BUILD_DIR="$PRODUCTION" THINK_UPGRADE_BUILD_DIR="$PREVIOUS" \
  pnpm exec playwright test --workers=1 --retries=0 --project=release
```
