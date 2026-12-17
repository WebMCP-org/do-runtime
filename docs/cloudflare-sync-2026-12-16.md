# Cloudflare review, December 16, 2026

**Review the runtime independently. Keep Agents at 0.32.0.** The runtime can
use the [December 16 workerd release](https://github.com/cloudflare/workerd/releases/tag/v1.20261216.1)
and Workers types 5.20261216.1 with the existing SDK fork. No application
upgrade, compatibility date change or storage migration is required by
these changes. The starting point was `def1db41` (PR #138).

## What changed

- `storage.sync()` accounts for a coalesced move to a later alarm. Abandonment
  flushes under the input gate, clears only the matching alarm and reschedules
  a replacement. Late promises from a stopped actor can no longer send a
  parked deletion over a new actor's wake.
- SQL cursors support explicit close and disposal. Classic WebSocket handler
  assignments keep their registration order. A pre-aborted `scheduler.wait()`
  preserves its reason, including `null`.
- Tracing supports `withActiveSpan`, links and array attributes. The built-in
  OTLP exporter accepts linked identities and continues to apply the host's
  scalar span attribute policy. It omits link attributes and arrays.
- Both examples and the SDK workspace use the same Workers declarations.
  The extension's email fixture reports that it cannot forward mail. The
  SDK test double can forward it. No vendored SDK implementation changed.

The [runtime audit](workerd-sync.md#december-16-2026-audit) covers the
[1,915-commit range](workerd-sync-2026-12-16.csv). The ledger indexes all
commits. Individual patch review focused on supported behavior. The next
runtime tests should cover Blob and close ordering under backpressure,
classic socket accounting and duplicate alarm delivery. Local stubs still
ignore retry options. The transport has no way to tell whether a failed
call already ran.

## SDK review order

The [SDK review](../vendor/agents/docs/audit/agents-sync-2026-12-16.md)
includes a [990-commit triage ledger](../vendor/agents/docs/audit/agents-0.37-triage.csv)
and [file comparison](../vendor/agents/docs/audit/agents-0.37-overlap.csv).
The overlap counts use the original fork at `def1db41`.

1. Test isolated changes for error disclosure, task cancellation, rejected
   sockets and workspace paths against 0.32. The first three package patches
   apply cleanly in a dry run. Each still needs a regression on the fork.
2. Reconcile 0.33 through 0.34.1 with Think 0.24.0 and Computer 0.10.0.
   There are ten textual conflicts and no locally modified paths removed
   upstream. Prove cancellation and continuation recovery across a restart.
3. Treat 0.35 as a separate storage and chat migration. Test upgrades from
   both 0.32 and 0.34, including an interrupted migration. Keep Shell for
   current Rook consumers. A direct move to 0.37 would involve 62 textual
   conflicts and 28 modified paths removed upstream. Resolve each hook's
   owner before moving the Rook dependency.

## Verification

Node 24.11.1, pnpm 11.9.0 and workerd 1.20261216.1 on macOS.
The runtime and SDK use the root oracle for their workerd tests. The SDK
test command disables retries.

| Check | Result |
| --- | --- |
| Frozen installs, SDK build, oracle pin and runtime typecheck | Passed |
| Runtime unit tests | 1,158 passed |
| workerd, Node, Chromium | 100, 100 and 115 passed |
| Transformed Node and Chromium | 100 and 100 passed |
| SDK exports, format, lint and types | Passed for the maintained workspace |
| SDK regression suite | 4,763 passed, 2 existing TODOs |
| Extra email routing suite | 46 passed |
| Vibe production build, extension and vibe journeys | Build passed, 93 and 16 checks passed |
| Runtime package validation | Passed, 116 files in package smoke test |

One repeat on workerd exposed a race in the detached reaction fixture.
The competing read arrived after the 20 ms timer had expired. The timer
now yields until the read observes the first write. The test still requires
the exact prefix, then polls for the second write. Six consecutive workerd
runs of the reaction file passed before the full suite passed again.

The Workers test pool reports its rename to `@cloudflare/vitest-plugin`
and some test isolates fall back to compiling bootstrap scripts from
source. Keep the runner change separate and verify the binary selection
again when adopting it. The results above cover the maintained fork and
examples. They exclude a 0.37 build, live providers, Rook deployment and
migration of user data.
