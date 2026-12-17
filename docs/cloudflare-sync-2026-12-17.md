# Agents 0.37 integration, December 17, 2026

**Keep Rook on its existing pin.** This branch adopts
[Agents 0.37 and Think 0.26](https://github.com/cloudflare/agents/tree/c0b41c0c2c0b839eb3232860bf87afc0134960d6)
over the [0.34.1 checkpoint](cloudflare-sync-2026-12-16.md) at `e8300bc3`.
It uses the same runtime and compatibility date. Cloudflare's migration
code carried forward the tested data. Rook still needs a
[source migration](../vendor/agents/docs/rook-0.37-migration.md) before
it can use these packages. No live data, deployment or release pin changed.

## How much fork code remains

| Comparison | Files with differences | Added lines | Removed lines |
| --- | ---: | ---: | ---: |
| `e8300bc3` against upstream `9802cee1` (0.34.1) | 79 | 8,943 | 4,500 |
| This candidate against upstream `c0b41c0c` (0.37.0) | 34 | 1,796 | 526 |

The combined line count fell from 13,443 to 2,322, about 83%. This counts
production TypeScript changes against each release, including added and
omitted files. It excludes tests, specs, generated files, fixtures,
benchmarks, tooling, documentation, Shell and browser-workspace.
To reproduce the table from the repository root, point Bash at a local
Cloudflare Agents clone. Git reads the other object directory for that
command only.

```bash
agents=/path/to/cloudflare/agents
sdk_delta() {
  GIT_ALTERNATE_OBJECT_DIRECTORIES=$(git -C "$agents" rev-parse --path-format=absolute --git-path objects) \
    git diff --no-renames --numstat "$1:packages" "$2:vendor/agents/packages" -- \
      {agents,think,ai-chat,voice,codemode}/src/ |
    awk '$3 ~ /\.tsx?$/ && $3 !~ /(tests|tests__|tests-d|fixtures|benchmarks)\// &&
         $3 !~ /\.(test|test-d|generated|spec)\./ { files++; adds+=$1; dels+=$2 }
         END { print files, adds, dels }'
}
sdk_delta 9802cee151094fce642ec1a91c968b74929f1393 e8300bc3
sdk_delta c0b41c0c2c0b839eb3232860bf87afc0134960d6 HEAD
```

The largest remaining additions are the native Slack and Discord clients and
the optional Computer read adapter. Cloudflare owns the chat engine,
harness, job dispatch and React implementation. Three Rook tests demonstrated
that the upstream compaction defaults protected every row of short,
high-token histories. The two optional boundary counts remain available.
The SDK still aligns tool groups and accounts for messages outside the
current page.
The [inventory](../vendor/agents/docs/fork-diff.md) lists each retained
patch and when to remove it.

## Storage rehearsal

Run with Node 24 and Git history containing `def1db41` and `e8300bc3`.
The old Agents and Think source trees at `def1db41` are identical to
those at Rook's pinned `c28192dcb392`. The first command group needs
only this repository. The last two commands compare stock releases using
a separate Cloudflare Agents clone containing the release commits.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm sdk:setup
node scripts/rehearse-sdk-migration.mjs

node scripts/rehearse-sdk-migration.mjs /path/to/cloudflare/agents 0.35.1
node scripts/rehearse-sdk-migration.mjs /path/to/cloudflare/agents 0.37.0
```

All three runs gave the same observations across ten root and facet cases.
The [script](../scripts/rehearse-sdk-migration.mjs) builds historical source
with the installed dependencies and uses disposable SQLite files.

- The 0.34.1 checkpoint opened 0.32 storage twice on a root and child.
  The candidate then opened data from both fork writers and the upstream
  Think and AI Chat dumps. A forced exception after constructor migration
  rolled back schema, rows and key-value changes. Construction and startup
  retried successfully. Pending approvals, scheduled jobs, streams and
  completed submissions survived.
- In each fork-written root, the mock model answered the migrated Think
  submission and a fresh submission exactly once across cold starts. The
  harness checks message IDs, completion callbacks and status. Child queue
  rows are inspected while parked. The separate runtime facet test checks
  dispatch, a held output lock, detached completion and a delayed reply
  crossing a newer wake.
- Existing message timestamps retained their ISO value. Top-level
  `createdAt` changed from a Date to a string. The old assistant metadata
  survived. The mock model's new answer had no timing metadata.
- Neither queued turn carried an ambient trace parent into model execution.
  `activeTurnMetadata` exposed the test parent only for the migrated turn.
  `inspectSubmission(requestId).metadata` provided the trusted parent on
  both turns. Binding it around the actual model call restored each trace
  without modifying the SDK.
- **AI Chat 0.12 has an upgrade gap.** The active request finished, but the
  queued prompt remained in the transcript without a runnable turn. The
  two `QUEUE GAP` lines make this visible even on a successful run. Drain
  that queue before upgrading an AI Chat consumer. Avoid replaying a
  transcript automatically because side effects may have occurred.
  Rook uses Think's durable submissions.

These fixtures use a proxy root and synthetic streams. They do not cover
process death mid-write, every application schema or real provider calls.
Before rollout, rehearse against a copy of representative Rook storage,
including open delegations and pending user decisions. Keep an untouched
pre-upgrade copy. Older code cannot safely open upgraded storage.

## Verification

Node 24.11.1, pnpm 11.9.0 and workerd 1.20261216.1 on macOS.
The SDK switched to `@cloudflare/vitest-plugin`. The test wrapper still
points the Workers tests at the runtime's workerd binary. Run the following
from the repository root after setup.

```sh
pnpm check:oracle
pnpm typecheck
pnpm test
pnpm check:package
pnpm sdk:check
pnpm sdk:test
pnpm --dir examples/vibe-platform build
pnpm test:examples
```

| Check | Result |
| --- | --- |
| Runtime and examples typecheck, workerd pin | Passed |
| Unit tests | 1,158 passed |
| workerd, Node, Chromium | 100, 100 and 115 passed |
| Transformed Node and Chromium | 100 each passed |
| Runtime package validation | 116 files in smoke test |
| SDK exports, format, lint and types | Passed, including Think and AI Chat test fixtures |
| Agents, including chat host and transformed lifecycle tests | 2,806 passed, two existing TODOs |
| Chat, ThinkHarness, Think, Telegram replay | 658, 374, 2,056 and 10 passed |
| Agents and Think React, AI Chat worker and React | 224, 4, 372 and 118 passed |
| Voice worker and React, Codemode, Shell | 21, 50, 132 and 209 passed |
| Browser-workspace unit, Think Chromium, browser-workspace Chromium | 18, 68 and 26 passed |

The SDK suites ran as separate commands with retries disabled. The 7,146
passes include the five chat-host files, the two new compaction cases and
the explicit draft-mode replay after fixing the fixture. Each test counts
once. An additional 60 email cases and 119 Pi harness tests passed.
The React and voice commands now include the Think and voice React projects.

The extension checks cancel a streaming turn through the public API, wait
for an aborted submission and no open tasks, then verify the stored text
is a proper prefix of the complete output. They also exercise a subsequent
turn, recovery, worker restart and queued work. Vibe uses the existing
`browserHost` transform in development and production. See its
[scope and warning](../examples/vibe-platform/README.md) for the limits
on user-authored modules. All 96 extension and 16 Vibe checks passed,
including the Vibe export and Wrangler dry run.

## Rook checkout

The [migration guide](../vendor/agents/docs/rook-0.37-migration.md) records
the consumer failures and source changes. An isolated copy of `ff8c2a5d5`
used local package tarballs with Computer 0.10.0. The host and offscreen
suites passed 49 and 100 tests. Of 524 contract tests, 518 passed. The
six failures cover reply attachments, Discord completion and standalone
context rendering. Three projects still fail typechecking. The extension
build fails on the removed `UnfinishedToolInputError` export, so the Rook
Chromium journey remains unverified. Runtime example coverage does not
replace that check.
