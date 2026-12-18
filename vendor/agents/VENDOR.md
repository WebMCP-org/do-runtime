# Vendor provenance

Upstream: <https://github.com/cloudflare/agents>

Release pin: `agents@0.37.1`
(`4a34d575f859d6e65d786e386749d4a510c411d6`).

The package versions in this integration are

- `agents@0.37.1`
- `@cloudflare/think@0.26.0`
- `@cloudflare/ai-chat@0.13.0`
- `@cloudflare/voice@0.5.0`
- `@cloudflare/shell@0.5.0` (retained from the 0.34.1 checkpoint)
- `@cloudflare/codemode@0.5.10`

`packages/browser-workspace` (`@mcp-b/browser-workspace`) is fork-owned and
has no upstream counterpart, so syncs leave it alone.

See the [upstream comparison](../../docs/cloudflare-sync-2026-12-18.md#reproduce-the-upstream-comparison) and
[Rook migration guide](docs/rook-0.37-migration.md) before changing any consumer pin. Compare future
upstream releases against the commit above, reconcile
[current divergences](docs/fork-diff.md), update each affected row in place
(remove retired rows; Git preserves history), then run `pnpm build && pnpm check &&
pnpm test` here and the runtime's example gate.

A sync covers more than `packages/` and `docs/`: copy any vendor-root helper the
package tests import (0.32 added `scripts/vitest/expose-workerd-gc.ts`), and run
`oxfmt` over copied upstream changelogs, which do not pass the fork's format
check as published.

`packages/agents/src/do-runtime-tests/` holds lifecycle tests that run only on
do-runtime: a Node project with a real actor container and the await
transform, appended to `test:agents`. Add a test there only when the behavior
depends on do-runtime's input lock, which a transformed `await` re-acquires in
the caller's continuation and a detached promise reaction does not. workerd
cannot lose an input lock that way, so its upstream lane passes on both shapes
and cannot catch the regression. Upstream has no such directory, so a sync must
keep it; the package `tsconfig.json` excludes it.
