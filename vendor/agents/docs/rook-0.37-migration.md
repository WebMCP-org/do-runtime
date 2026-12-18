# Rook consumer migration to Agents 0.37

Use local Rook branch `alex/rook-agents-037-current` at `4b22a064a` with
do-runtime branch `alex/agents-037-integration` at `0b6b96a1`.
The Rook port started at `0e398ee0c` after
[PR #293](https://github.com/WebMCP-org/rook/pull/293) and includes the
[coverage cleanup in #294](https://github.com/WebMCP-org/rook/pull/294)
at `2b0d7e3fd`. Its catalog and lockfile
still name [the published SDK](https://github.com/WebMCP-org/do-runtime/releases/tag/rook-sdk-c28192dcb392).
The source needs the packages below before it can build.

The first comparison against untouched Rook found six failing contracts
and a WXT failure on the removed `UnfinishedToolInputError` export. The
extension, Think app and CLI reported 83, 16 and 7 overlapping type
diagnostics. See the [integration report](../../../docs/cloudflare-sync-2026-12-17.md)
for the first port, the [upgrade report](../../../docs/cloudflare-sync-2026-12-18.md)
for release and reconnect checks, and the [fork inventory](fork-diff.md)
for the remaining SDK changes.

The [0.37.1 patch](https://github.com/cloudflare/agents/pull/4094) updates
Agents and Code Mode. It keeps Think 0.26.0, AI Chat 0.13.0 and the same
Computer 0.10.0 requirement as the first 0.37 build.

## Choose the matching component branch

Both pairs use the same runtime and SDK. The versions in this table are
the sources the local components were built from. The published components
still declare the older SDK peers.

| Local Rook branch                                    | Local design-system branch                     | Scope                                                                                                                                                                            |
| ---------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `alex/rook-agents-037-current` at `4b22a064a`        | `alex/agents-037-components-084` at `2e7e5178` | SDK upgrade alone, including the full [release rehearsal](../../../docs/cloudflare-sync-2026-12-18.md#candidate-verification).                                                   |
| `alex/rook-agents-037-components-085` at `264e1b7c6` | `alex/agents-037-components-085` at `35ce2290` | Integration preview with [Rook #287](https://github.com/WebMCP-org/rook/pull/287) at `0b1ba0394` and [design-system #376](https://github.com/WebMCP-org/design-system/pull/376). |

The 0.85 UI requires a Passwords settings host and removes
`EmployeePasskeyVault`. Pairing it with the SDK-only branch produced three
type errors. A clean Git merge of #287 exposed two more. Both branches
assigned `tools` in `beforeTurn`, so the second assignment would discard
provider search. The submission tracing fixture also needed the sandbox
credential reader. The merge at `b6c49f288` combines the tool sets and
uses the harness's in-memory credential store for tracing.

The browser integration suite caught two more failures in that merge.
Think treats a tool returned by `beforeTurn` as local to the turn. On the
next turn a saved read became raw JSON and a model without media support
received image and PDF bytes. At `15ccecb47`, Rook wraps its durable tools
for redaction in `getTools` so Think retains their `toModelOutput` on
replay. The turn hook wraps the remaining executable tools. The direct
test bridge uses the registered tool too. At `264e1b7c6`, the password
tests check the exact value inside the sandbox and the redacted handle
in the tool result. Keep the replay, model history and credential tests
together when changing this boundary.

The 0.85 component build passed 801 component tests, 51 story tests and
four focused Settings stories. Rook passed workflow validation and all
35 tasks in `ci:verify` with 1,543 Vitest checks and 17 tooling tests.
Two live Codex tests stayed off. After the two Playwright tests changed,
lint and all 18 typecheck tasks passed again. On Chrome 159, the staging
extension passed 15 application tests for
Passwords and telemetry and three browser tests for passkeys, a second
profile and saving logins. Retries were off. The preview still needs
its own release and upgrade rehearsal before rollout. Keep it separate
while #287 is under review.

Both pairs still report the [Effect and AI peer mismatches](../../../docs/cloudflare-sync-2026-12-18.md#local-verification)
when running `pnpm peers check` in Rook.

## What to adopt next

- **MCP renewal.** Rook already handles initial consent and reconnects
  failed servers in place. Catch [`MCPAuthorizationRequiredError`](../packages/agents/CHANGELOG.md#0340)
  at the root when consent expires during a call. Offer renewal through
  the existing UI and use `reconnectMcpServer(id)` for an explicit retry
  of the connection. Test that renewing access never replays a tool that
  may have written data.
- **Connection failures.** The existing `useAgent` hook exposes
  `connectionError` for a terminal close. Distinguish a refused connection
  from waiting for the first directory state. The Chrome 145 timeout alone
  does not establish which happened.
- **Tracing.** [Think 0.26](../packages/think/CHANGELOG.md#0260) can export
  model and tool spans directly. The opt-in exporter captures content by
  default. Keep Rook's existing filters and test with `content: false`
  before enabling another export path. Check for duplicate spans.
- **Restart recovery.** Rook already marks its read-only workspace tool
  with `recovery: "rerun"`. Review other tools individually. Sending a
  message or submitting a form could repeat an external effect.

## Reproduce the paired build

Use pnpm 11.9.0. We used Node 24.11.0 in do-runtime and 24.11.1 in
the two consumer repos. Start in a clean do-runtime checkout.
The SDK build supplies the package entry points for the examples. Run
`sdk:pack` before packing the runtime because it replaces `.sdk-pack`.

```sh
pnpm sdk:setup
pnpm install --frozen-lockfile
pnpm sdk:sync
pnpm check:package
pnpm sdk:pack
pnpm pack --pack-destination "$PWD/.sdk-pack"
export ROOK_TARBALLS="$PWD/.sdk-pack"
```

Define this installer in the same shell. Run it only in disposable
checkouts. It replaces four SDK URLs in the design system or six in
Rook plus the two standalone CLI URLs. Both use Computer 0.10.0.
pnpm 11.9 rejects `file:` entries in the catalog, so the installer serves
the packages over loopback until installation completes. Keep changes to
`pnpm-workspace.yaml`, `packages/cli/package.json` and `pnpm-lock.yaml` out
of commits. Start each install from the original files.

```sh
install_rook_candidate() {
python3 - "$ROOK_TARBALLS" <<'PY'
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re, subprocess, sys, threading

packages = Path(sys.argv[1]).resolve()
catalog = Path("pnpm-workspace.yaml")
cli = Path("packages/cli/package.json")
handler = partial(SimpleHTTPRequestHandler, directory=str(packages))
with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
    def local(name):
        (tarball,) = packages.glob(name + "-*.tgz")
        return f"http://127.0.0.1:{server.server_port}/{tarball.name}"
    def rewrite(path, expected):
        updated, count = re.subn(
            r"https://github.com/WebMCP-org/do-runtime/releases/download/rook-sdk-c28192dcb392/(.+?)-[.0-9]+\.tgz",
            lambda match: local(match[1]), path.read_text())
        assert count == expected, (path, count)
        return updated
    workspace = rewrite(catalog, 6 if cli.exists() else 4)
    if cli.exists() and list(packages.glob("mcp-b-react-components-*.tgz")):
        (ui,) = packages.glob("mcp-b-react-components-*.tgz")
        version = ui.name.removeprefix("mcp-b-react-components-").removesuffix(".tgz")
        old = f'"@mcp-b/react-components": {version}'
        assert old in workspace, "Choose the component build matching the Rook checkout"
        workspace = workspace.replace(old, '"@mcp-b/react-components": ' + local("mcp-b-react-components"))
    assert '"@cloudflare/computer": 0.8.0' in workspace
    if cli.exists():
        cli.write_text(rewrite(cli, 2))
    catalog.write_text(workspace.replace('"@cloudflare/computer": 0.8.0', '"@cloudflare/computer": 0.10.0'))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        subprocess.run(["pnpm", "install", "--no-frozen-lockfile", "--ignore-scripts"], check=True)
    finally:
        server.shutdown()
PY
}
```

For the coordinated build, change to a clean design-system checkout
from the [pairing table](#choose-the-matching-component-branch). Use
a separate tarball directory for each pairing. Skip this block to
exercise the published UI with its older peer declarations as a control.

```sh
install_rook_candidate
pnpm exec vp check
pnpm exec vp run @mcp-b/react-components#build
pnpm -C packages/react-components pack --pack-destination "$ROOK_TARBALLS"
```

Change to the matching clean Rook checkout. The installer picks up the
component tarball if present. For a subsequent control build, first
recreate the SDK directory with the runtime commands above.

```sh
install_rook_candidate
pnpm exec vp run @rook/extension-tools#build
pnpm exec vp run @mcp-b/rook#build
pnpm exec vp exec --filter @rook/extension -- wxt prepare
pnpm exec vp exec --filter @rook/extension -- playwright install chromium
pnpm exec vp run ci:validate-workflows
pnpm exec vp run ci:verify
cd packages/extension
pnpm exec playwright test --project=application --workers=1 --retries=0 \
  cli.application agent-telemetry.application agent-telemetry-signals.application \
  thread-admission.application thread-switch.application offscreen-host.application
```

`ci:verify` runs lint, type checks, the integration suites and package
tests. The browser suite builds the staging extension with the test Agent
graph. Use that build for Playwright. To cover both full suites, replace
the last command with `pnpm exec playwright test --project=application
--project=browser --workers=1 --retries=0`. Finish SDK builds before
starting source tests so the package entry points stay available.

For the 0.85 preview, exercise the intersection with #287 from the
extension directory.

```sh
pnpm exec playwright test --project=application --workers=1 --retries=0 \
  passwords.application agent-telemetry.application agent-telemetry-signals.application
pnpm exec playwright test --project=browser --workers=1 --retries=0 \
  passkeys.browser second-profile.browser used-logins.browser
```

## What changed in Rook

- **Turns and history.** Rook uses Think's session and stable operation ID
  across recovery attempts. It replays browser context by stored user ID,
  clears private context on reset and lets Think persist skill reminders.
  Assistant tool exchanges can expand into several model messages. Their
  positions cannot identify the original user. A skill edit adds one tool
  notice. The next request has a stable prefix again.
- **Stop and tab loans.** A queued tab gets a terminal receipt even when
  the user stops the entire thread. Resume uses the original request ID.
  Rook checks that the child stopped before calling `confirmAgentToolStopped`.
  The parent task retains that confirmation for connected and returning tabs.
  Until then Rook keeps the loan and concurrency slot and checks again on
  startup. The child supplies a schema to Think's final-answer tool.
- **Opening a child.** A retained active run can precede its facet.
  For up to one Rook call timeout from the run's start, the route sends
  a 503 so the native socket retries. A missing or stale record still
  gets a 404. Only a retained run with a registered facet grants access.
- **Setup.** Think can take an unstarted first submission from pending
  to aborted. Rook records the stop for the idle thread even when the
  running callback never fired. A later queued cancellation cannot
  change the outcome owned by another turn.
- **Providers.** Rook detects truncated tool inputs at the stream boundary
  and distinguishes them from provider token limits. It authorizes the
  model before rendering media, including during replay. Its short,
  expensive histories still need the two optional compaction bounds.
  Stateless OpenAI replay requires both the encrypted reasoning and its
  grouping ID. A provider can report quota exhaustion with a 429. Rook
  surfaces a confirmed allowance limit and its reset time. Temporary
  throttling still follows Think's retry policy. The provider SDK can
  spend about a minute retrying before classification.
- **Overdue follow-ups.** After a cold start, the alarm can reach model
  selection before Chrome reports the current profile and managed policy.
  The root waits for the first report for up to fifteen seconds, covering
  the ten-second background connection and the five-second profile read.
  A missing report or mismatched identity still blocks the turn. Direct
  tool calls keep their immediate identity check.
- **Chrome alarm delivery.** Rook uses `projectChromeAlarm` at the
  offscreen hop to the service worker. A closed Chrome reply channel
  permits one resend of the same projection. The coordinator compares
  the generation to its journal before touching the physical alarm.
  A rejected journal write still fails. Never apply this resend to
  the actor's alarm handler or a model request.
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
  separate. The CLI also skips the numbered prefix it already printed when
  a stream resumes. The UI adopts history received during hydration,
  including an empty replay. A first turn can finish during that read.
  The trace checks the retained submission for its final outcome.
- **Lost sends.** Rook opts in with the conversation's `connectionKey`.
  A socket may still look open after the offscreen renderer has gone away.
  The panel holds one unacknowledged user request in memory for up to a
  minute. Only a matching idle probe can trigger one resend with the same
  ID and bytes. A server receipt, a conflicting transcript, Stop or clear
  cancels the resend. The panel also checks the loaded history for the
  user message ID, since newer replies can evict the last 16 receipts.
  Closing the entire panel loses this in-memory record. If a host drops
  both the receipt and the message it must still deduplicate by request ID.
- **Activity.** Rook records when a prompt entered the queue and how long
  its answer took. A stopped operation can report a synthetic message ID,
  so Rook uses the submission's retained message to find the saved partial.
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

Run Rook's `docs/release-upgrade.md` checks with the previous release
artifact. For scheduled work, also run the staging upgrade test described
there against an earlier staging build with the mock model.
The release tests use disposable profiles, a loopback provider and
synthetic credentials. They check completed chats, a live failure
and rollback through the backup UI. Interrupting the old host during a
reply should cause one recovery request. Losing the connection while
the host is still running should leave an error until the user retries.
Preserve an untouched copy of any canary before the candidate wakes.
Include representative open work and pending decisions in the canary check. The synthetic
[rehearsal](../../../scripts/rehearse-sdk-migration.mjs) does not cover
every application state. The [AI Chat 0.12.3 drain procedure](../../../docs/migrations.md#drain-in-memory-ai-chat-turns-before-an-upgrade)
is separate from the Think submissions Rook uses.

The local rehearsal leaves published pins alone. Release in dependency order.

1. Publish immutable SDK and runtime assets from the verified revision.
2. In design-system, update the four SDK URLs and pin Computer 0.10.0.
   Regenerate the lockfile and verify a frozen install before releasing
   a new compatible version of `@mcp-b/react-components`. The published
   0.85.0 package still targets the earlier SDK.
3. In Rook, update the six catalog URLs, both CLI URLs, Computer and the
   component version together. Regenerate the lockfile and repeat the
   checks above from a frozen install before rollout.

The extension, Think app and companion take the shared catalog. The
[standalone CLI](https://github.com/WebMCP-org/rook/blob/2b0d7e3fd3fd942de097408db597e8c9ac4b011f/packages/cli/package.json)
has its own URLs. The [release workflow](https://github.com/WebMCP-org/rook/blob/2b0d7e3fd3fd942de097408db597e8c9ac4b011f/.github/workflows/release-artifact.yml#L264-L288)
mirrors it into `rook-plugin`. Keep changes in the source CLI. Rook Cloud's
operator console, Sigvelo's landing app, Nanites and the internal app
template consume older UI releases independently. They can test a UI
upgrade on their own schedules.
