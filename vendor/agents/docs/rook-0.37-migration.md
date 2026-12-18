# Rook consumer migration to Agents 0.37

Use local Rook branch `alex/rook-agents-037-current` at `5e2ac96f7` with
do-runtime `769107cf`. Rook's branch starts at `0e398ee0c` after
[PR #293](https://github.com/WebMCP-org/rook/pull/293). Its catalog and lockfile
still name [the published SDK](https://github.com/WebMCP-org/do-runtime/releases/tag/rook-sdk-c28192dcb392).
The source needs the packages below before it can build.

The first comparison against untouched Rook found six failing contracts
and a WXT failure on the removed `UnfinishedToolInputError` export. The
extension, Think app and CLI reported 83, 16 and 7 overlapping type
diagnostics. See the [integration report](../../../docs/cloudflare-sync-2026-12-17.md)
for results after the port and the [fork inventory](fork-diff.md) for
the remaining SDK changes.

## Reproduce the paired build

Use Node 24 and pnpm 11.9.0. From the do-runtime checkout, build the
runtime and the SDK. The runtime tarball belongs in the same directory
after `sdk:pack` recreates it.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm sdk:setup
pnpm sdk:pack
pnpm pack --pack-destination "$PWD/.sdk-pack"
export ROOK_TARBALLS="$PWD/.sdk-pack"
```

In the same shell, change to a disposable, clean Rook checkout of
`5e2ac96f7`. This replaces six release URLs with local tarballs and
selects Computer 0.10.0. pnpm 11.9 rejects `file:` entries in the catalog,
so the installer serves the packages on a temporary loopback port. The
server closes after installation. Keep these local catalog and lockfile
changes out of commits. To repeat the install, start with the original
two files and a fresh port.

```sh
python3 - "$ROOK_TARBALLS" <<'PY'
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re, subprocess, sys, threading

packages = Path(sys.argv[1]).resolve()
catalog = Path("pnpm-workspace.yaml")
handler = partial(SimpleHTTPRequestHandler, directory=str(packages))
with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
    def local(match):
        (tarball,) = packages.glob(match[1] + "-*.tgz")
        return f"http://127.0.0.1:{server.server_port}/{tarball.name}"
    updated, count = re.subn(
        r"https://github.com/WebMCP-org/do-runtime/releases/download/rook-sdk-c28192dcb392/(.+?)-[.0-9]+\.tgz",
        local, catalog.read_text())
    assert count == 6 and '"@cloudflare/computer": 0.8.0' in updated
    catalog.write_text(updated.replace('"@cloudflare/computer": 0.8.0','"@cloudflare/computer": 0.10.0'))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        subprocess.run(["pnpm", "install", "--no-frozen-lockfile", "--ignore-scripts"], check=True)
    finally:
        server.shutdown()
PY
pnpm exec vp run @rook/extension-tools#build
pnpm exec vp run @mcp-b/rook#build
pnpm exec vp exec --filter @rook/extension -- wxt prepare
pnpm exec vp run typecheck
pnpm -C packages/think-app test
pnpm -C packages/companion test
pnpm -C packages/cli test
pnpm exec vp run @rook/extension#test:integration-contract
pnpm exec vp run @rook/extension#test:integration-offscreen
pnpm exec vp run @rook/extension#test:integration-host
pnpm exec vp run @rook/extension#test:integration-browser
cd packages/extension
pnpm exec playwright test --project=application --workers=1 --retries=0 \
  cli.application agent-telemetry.application agent-telemetry-signals.application \
  thread-admission.application thread-switch.application offscreen-host.application
```

The browser command builds the staging extension with the test Agent
graph. Use that build for Playwright. Finish SDK builds before starting
source tests so the package entry points stay available.

## What changed in Rook

- **Turns and history.** Rook uses Think's session and stable operation ID
  across recovery attempts. It replays browser context by stored user ID,
  clears private context on reset and lets Think persist skill reminders.
  Assistant tool exchanges can expand into several model messages. Their
  positions cannot identify the original user. A skill edit adds one tool
  notice. The next request has a stable prefix again.
- **Stop and tab loans.** A queued tab gets a terminal receipt even when
  the user stops the entire thread. Resume uses the original request ID.
  Rook persists child shutdown confirmation on the parent task, retains the
  loan and concurrency slot until confirmed and checks again after startup.
  The child supplies a schema to Think's final-answer tool.
- **Providers.** Rook detects truncated tool inputs at the stream boundary
  and distinguishes them from provider token limits. It authorizes the
  model before rendering media, including during replay. Its short,
  expensive histories still need the two optional compaction bounds.
  Stateless OpenAI replay requires both the encrypted reasoning and its
  grouping ID.
- **Messengers and tools.** Browser workers route Slack and Discord to
  the owning conversation after a credential change. The provider posts
  binary attachments once at reply completion. Rook owns MCP cancellation
  by request ID and reads the next declared occurrence through
  `listDeclaredSchedules`.
- **Clients.** The CLI uses typed calls. For an uncertain `startThread`
  result it recognizes the pinned client's plain close and timeout errors
  and inspects the durable submission before reporting failure. It never
  resends that call. Recheck the error strings on the next bump. A running
  submission can greet a joining CLI with `STREAM_RESUME_NONE`. The CLI
  asks for the transcript immediately and keeps the later error query
  separate. The UI adopts history received during hydration, including
  an empty replay.
  For existing chats it records acknowledgement at the first observed
  assistant response or terminal receipt. This timing differs from the
  old admission callback.
- **Tracing.** Rook reads carriers from designated RPC arguments or chat
  request fields. Think captures the host parent at admission and resumes
  it around alarm execution. The importer carries the old fork's native
  column. Arbitrary message metadata cannot choose the parent. Chrome
  checks separate concurrent submissions, sandbox calls and reconnects.

## Before changing the release catalog

The earlier local branch `alex/rook-agents-037` at `43c222b99` preserves
the first port against `ff8c2a5d5`. It predates the CLI greeting fix.
Use the current branch for release testing.

Rehearse the one-way upgrade against a copy of representative released
storage with open delegations and
pending decisions. Preserve an untouched copy for rollback. The synthetic
[rehearsal](../../../scripts/rehearse-sdk-migration.mjs) does not cover
every application state. The legacy AI Chat 0.12 in-memory queue gap is
separate from the Think submissions Rook uses.

When a release exists, replace the six URLs with its immutable assets and
regenerate the integrity entries together with the Computer bump. Repeat
the checks from a frozen install. No production catalog changes are part
of this local rehearsal.
