# Cloudflare review, December 16, 2026

The [December 17 integration](cloudflare-sync-2026-12-17.md) continues from
this checkpoint on a separate branch. It tests Agents 0.37 with existing
storage and identifies the Rook source changes needed before adoption.

**Review the runtime and SDK separately. The SDK candidate stops at Agents
0.34.1.** The runtime uses the [December 16 workerd release](https://github.com/cloudflare/workerd/releases/tag/v1.20261216.1)
and Workers types 5.20261216.1. It has no SDK dependency. The SDK candidate
requires Computer `^0.10.0`. The Rook checkout, deployed versions, existing
databases and compatibility date are unchanged. The starting point was
`def1db41` (PR #138).

## Review by commit

| Scope | Local commits |
| --- | --- |
| Runtime and conformance | `def1db41..fe6843f9`, then the socket fix in `2d5daf5f` |
| Original SDK audit and isolated patches | `139fc456`, `02433e29` |
| Package refresh and workspace paths | `0939be2a`, `3da40944` |
| Extension bridge, late tool answers and child alarms | `7cf417ae`, `43439f09`, `dfbfc800` |

The socket fix is the one runtime change discovered during SDK integration.
Keep it with the runtime when splitting the review.

## Runtime

- `storage.sync()` accounts for a coalesced move to a later alarm. Abandonment
  flushes under the input gate, clears only the matching alarm and reschedules
  a replacement. Late promises from a stopped actor can no longer send a
  parked deletion over a new actor's wake.
- SQL cursors support explicit close and disposal. Classic WebSocket handler
  assignments keep their registration order. Calling `WebSocket.prototype.close`
  on an accepted pair half now works in an actor. That lets a rejected
  connection receive a 1011 close instead of an illegal receiver error.
  A pre-aborted `scheduler.wait()` preserves its reason, including `null`.
- Tracing supports `withActiveSpan`, links and array attributes. The built-in
  OTLP exporter accepts linked identities and continues to apply the host's
  scalar span attribute policy. It omits link attributes and arrays.
- Both examples and the SDK workspace use the same Workers declarations.
  The extension's email fixture reports that it cannot forward mail. The
  SDK test double can forward it.

The [runtime audit](workerd-sync.md#december-16-2026-audit) covers the
[1,915-commit range](workerd-sync-2026-12-16.csv). The ledger indexes all
commits. Individual patch review focused on supported behavior. The next
runtime tests should cover Blob and close ordering under backpressure,
classic socket accounting and duplicate alarm delivery. Local stubs still
ignore retry options. The transport has no way to tell whether a failed
call already ran.

## SDK candidate

The [original audit](../vendor/agents/docs/audit/agents-sync-2026-12-16.md),
[990-commit ledger](../vendor/agents/docs/audit/agents-0.37-triage.csv)
and [file comparison](../vendor/agents/docs/audit/agents-0.37-overlap.csv)
measure the 0.32 fork at `def1db41` against five upstream targets.

- First, 15 focused tests on 0.32 covered generic setup errors (#2829),
  cancellation during task claims (#2859) and host-closed sockets (#2867).
  The extension bridge also checks that a rejected client cannot run queued
  calls.
- Reconciled the maintained packages through [0.34.1](https://github.com/cloudflare/agents/tree/9802cee151094fce642ec1a91c968b74929f1393),
  a range of 47 commits. The [package inventory](../vendor/agents/VENDOR.md)
  includes Think 0.24.0 and AI Chat 0.12.3. The changes cover MCP
  reconnection, superseded jobs, queued request cancellation and recovery
  of an interrupted continuation with its original message and one terminal
  receipt. The fork retains Shell and its browser workspace.
- Backported workspace filename handling (#4019) and late tool answers
  (#2865). An answer can update its own message without starting inference
  for a newer turn. Stop still wins over a delayed write. If cancellation
  interrupted an approved call before it acquired its lease, a fresh
  approval can resume that call. A completed action stays completed.
- Testing 0.32 storage exposed a child that tried to set its own alarm before
  it had recovered its route. A second restart could leave an existing job
  with no physical alarm. The SDK now restores the route before Tasks starts
  and asks the root to rearm an unchanged deadline. The regression in
  `sub-agent.test.ts` removes the alarm while retaining the job.
  The [fork inventory](../vendor/agents/docs/fork-diff.md) records the
  consumers and conditions for retiring these changes.

## Reproduce the storage checks

Use Node 24 from the repo root with `def1db41` in local Git history and a
local clone of Cloudflare Agents containing both release commits. The
[rehearsal](../scripts/rehearse-sdk-migration.mjs) runs offline after setup.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm sdk:setup
node scripts/rehearse-sdk-migration.mjs /path/to/cloudflare/agents 0.35.1
node scripts/rehearse-sdk-migration.mjs /path/to/cloudflare/agents 0.37.0
```

Each command first opens the 0.32 fork's data twice on the 0.34.1 candidate
in a root and a child. It checks messages and dates, queue and schedule
jobs, task deadlines, submissions, approvals and stream rows. It removes
the physical alarm and verifies that one root job still owns the wake.

Each command then exercises eight cases on upstream 0.35.1 (`8f26a43e`)
or 0.37.0 (`c0b41c0c`). Both roots and child facets use four starting
states. Two come from the 0.32 and 0.34.1 fork writers with supplemental
task and approval records. Two come from upstream Think and AI Chat release
dumps. An injected exception at the end of the constructor transaction
rolls back schema, rows and KV. The script reopens the database, retries
twice and runs startup twice. Jobs, pending approvals and submissions survive
the checks. Both releases also exhibit two compatibility problems.

1. Think's `getMessages()` changes top-level `createdAt` from a `Date` to a
   string while keeping the ISO metadata. Preserve the fork's public
   projection before switching Rook.
2. AI Chat completes `open-long` once but leaves `u-open-queued` in history
   without an answer or pending run. This matches the [0.12 queue limitation](https://github.com/cloudflare/agents/blob/c0b41c0c2c0b839eb3232860bf87afc0134960d6/docs/agents/chat-agents.md#upgrading-from-cloudflareai-chat-012).
   Drain active queues before a restart or upgrade. Avoid replaying historical
   user messages automatically because the transcript alone cannot establish
   whether their side effects ran.

A successful run reports the observed `QUEUE GAP`. It does not approve
deployment. The script uses disposable Node SQLite files, a proxy to a
root actor, the checkout's installed dependencies for all source builds
and a synthetic AI Chat stream. Think alarms stay parked. The injected
failure tests transactional rollback. Process termination, live model calls,
production data, full upstream dependency trees and a Rook port to the new
chat engine are outside this test. Keep 0.35 and later separate until the
[remaining runtime and consumer checks](../vendor/agents/docs/audit/agents-sync-2026-12-16.md#runtime-tests-needed-before-035)
pass.

## Verification

Node 24.11.1, pnpm 11.9.0 and workerd 1.20261216.1 on macOS.
The runtime and SDK use the root oracle for their workerd tests. The SDK
suites ran as separate commands with retries disabled. The SDK count
includes one new child task regression verified in a separate run of the
sub-agent file. Repeat runs of existing tests are counted once.

| Check | Result |
| --- | --- |
| Frozen installs, SDK build, oracle pin and runtime typecheck | Passed |
| Runtime unit tests | 1,158 passed |
| workerd, Node, Chromium | 100, 100 and 115 passed |
| Transformed Node and Chromium | 100 and 100 passed |
| SDK exports, format, lint and types | Passed for the maintained workspace |
| SDK regression suite | 5,124 passed, 2 existing TODOs |
| Additional Pi harness and email suites | 115 and 56 passed |
| Vibe production build, extension and vibe journeys | Build passed, 95 and 16 checks passed |
| Runtime package validation | Passed, 116 files in package smoke test |

An isolated Rook checkout at `ff8c2a5d5` used local SDK and runtime tarballs
and Computer 0.10.0. The extension build, typecheck and Chromium test build
passed. The selected runs covered 49 host, 100 offscreen, 524 contract and
70 Chromium checks (743 total). Chromium covered turn context, alarm
workers, facet reentry, Stop, delegation, workspace upgrades, browser
workspace and MCP context. No packages were published.

Two extra fixture-only typechecks outside the SDK gate still report
diagnostics also present at `139fc456` under the same dependencies. Running `tsgo -p src/tests/tsconfig.json --noEmit`
inside Think reports seven and inside AI Chat reports sixteen. These include
stale fixture options and callback narrowing. The maintained package and
consumer typechecks pass.

One repeat on workerd exposed a race in the detached reaction fixture.
The competing read arrived after the 20 ms timer had expired. The timer
now yields until the read observes the first write. The test still requires
the exact prefix, then polls for the second write. Six consecutive workerd
runs of the reaction file passed before the full suite passed again.

The Workers test pool reports its rename to `@cloudflare/vitest-plugin`
and some test isolates fall back to compiling bootstrap scripts from
source. Keep the runner change separate and verify the binary selection
again when adopting it.
