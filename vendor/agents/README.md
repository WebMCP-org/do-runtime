# Rook Agents SDK fork

This workspace owns the Cloudflare Agents SDK behavior that Rook depends on.
It preserves the upstream package names, except the fork-owned
`@mcp-b/browser-workspace`, and builds JavaScript and declarations from the
same source.

**Integration branch.** Agents 0.37 and Think 0.26 require a
[Rook source migration](docs/rook-0.37-migration.md). The [integration
report](../../docs/cloudflare-sync-2026-12-17.md) separates storage results
from consumer compatibility. The [follow-up](../../docs/cloudflare-sync-2026-12-18.md)
covers Chrome upgrades, rollback and reconnects.

## Setup

Use Node 24 and pnpm 11:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm check
pnpm test
```

`pnpm test` covers the maintained SDK suites, including release migrations,
ThinkHarness, Chat, recovery, replay, React, browser transport, voice and
Codemode schema generation. Run the Rook consumer checks separately.
`pnpm test:browser` builds and exercises the browser messenger leaves and the
`@mcp-b/browser-workspace` OPFS and directory-handle suites in Chromium,
including native sockets in a real Worker. See
[the integration guide](docs/think/browser-messengers.md) and
[current browser integrations](docs/browser-compatibility.md).

The native Agents and Think files run serially. Agents has a recorded
parallel-worker bridge-test flake; Think's expanded suite hit its 60-second
module-warmup deadline locally when loaded in parallel. The suites run with retries disabled.

## Packages

- `agents@0.37.1`
- `@cloudflare/ai-chat@0.13.0`
- `@cloudflare/think@0.26.0`
- `@cloudflare/voice@0.5.0`
- `@cloudflare/shell@0.5.0`
- `@cloudflare/codemode@0.5.10`
- `@mcp-b/browser-workspace@0.2.0` (fork-owned, no upstream counterpart; 0.1.0 shipped in `rook-sdk-576d9f3fe35a`, 0.2.0 from `rook-sdk-19cd4c3db334` on)

Think requires `@cloudflare/computer ^0.10.0`. Rook consumes these built packages. `@mcp-b/do-runtime` remains a lower
layer and has no dependency on the SDK.

See [VENDOR.md](VENDOR.md) for the upstream pin and
[docs/fork-diff.md](docs/fork-diff.md) for the maintained changes.
