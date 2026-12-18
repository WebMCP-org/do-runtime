# Rook with Agents 0.37.1 and components 0.85

This report covers the original 0.85 builds. See the
[cleanup results](rook-0.37-cleanup-2026-12-18.md) for the newer
parser and provider changes on both component branches.

Use this pair to review the SDK upgrade with the passkey work in
[Rook #287](https://github.com/WebMCP-org/rook/pull/287). Use the
[0.84 pair](cloudflare-sync-2026-12-18.md#candidate-verification)
to evaluate the SDK independently.

| Repository | Local branch | Revision |
| --- | --- | --- |
| do-runtime | `alex/agents-037-integration` | `0b6b96a1` for the packages |
| design-system | `alex/agents-037-components-085` | `35ce2290` |
| Rook | `alex/rook-agents-037-components-085` | `4944b97cb` |

The [paired installer](../vendor/agents/docs/rook-0.37-migration.md#reproduce-the-paired-build)
serves the [local packages](rook-0.37-consumer-2026-12-18.sha256) over
loopback in disposable checkouts. The component tarball has the same
version as the published package but different SDK peers. The release
URLs and lockfiles on the branches still point to the previous SDK.

## Verification

Fresh installs at `0f1224446` and `4944b97cb` each passed all four workflow
checks and all 35 tasks in `ci:verify`. Vitest reported 1,548 passes, including
293 host browser checks and 64 companion browser checks. The tooling
suite passed 17 tests. The two opt-in live Codex CLI tests stayed off.
The [real-Rook loop](#real-rook-loop) ran separately.

Build 1.1.0.1450 came from `20f6aa1f8`. A fresh type check caught
a mismatch on the consent helper's parameter. Build 1.1.0.1451 at
`0f1224446` uses the shared result type from `reconnectMcpServer`.
All 899 files in each of the production and staging builds matched
after accounting for the version and references to renamed chunks.
Both production ZIPs passed managed schema validation. Subsequent
commits change only Playwright tests and the flake log.

### Final Playwright results

All 855 checks passed on build 1.1.0.1451 after the test fixes below.
Each suite used one worker, disposable profiles and zero retries. The
counts exclude earlier runs and focused repeats.

| Chrome | Application | Browser | Scheduled upgrade | Store to candidate | 0.32 to candidate |
| --- | ---: | ---: | ---: | ---: | ---: |
| 145.0.7632.6 | 165 | 99 | 1 | 10 | 10 |
| 159.0.8154.112 | 165 | 99 | 1 | 10 | 10 |
| 160.0.8195.19 | 165 | 99 | 1 | 10 | 10 |

The [release tests](https://github.com/WebMCP-org/rook/blob/2b0d7e3fd3fd942de097408db597e8c9ac4b011f/docs/release-upgrade.md)
ran against the production ZIP with the [Store and 0.32 baselines](cloudflare-sync-2026-12-18.md#storage-and-release-boundaries).
The application and browser projects used staging. The single skip
in each application run was the scheduled upgrade, run separately
with 0.32 staging. Each browser delivered two replies exactly once
and cleared the schedule. The panel was closed across one deadline
and Chrome across the other.

### Chrome 145 failures and follow-up checks

The plain restart check on 1.1.0.1451 once stayed on “Connecting to
Rook…” for 20 seconds. The test was reinstalling the same ZIP on cold
starts. Five repeats passed unchanged, so the cause remains uncertain.
At `08f721b61` the test relaunches the installed extension and only
reinstalls when switching builds. Five fresh runs passed. All 60 release
checks then passed, including recovery, explicit retry and rollback.

The execution board, OAuth callback, connector repair, passkey and
saved login checks also hit a shared setup race. Every trace showed
the first mock answer. The open panel had already marked it read
and the test waited 30 seconds for an unread indicator. At `8bbe8e647`
the fixture waits for the exact reply and for streaming to stop.
The separate unread checks still assert attention. All 13 focused
checks passed after that change.

## What the live run changed

A server can finish a write and then return HTTP 401. At `292d17a32`
the root agent checks the SDK's pending authorization before opening
consent in Chrome. It tells the caller to check whether the write landed.
The authorization URL stays out of the tool response.

The first live session found a second problem. When the SDK stopped asking
for consent, Settings had no way to repair a custom connector outside
the catalog. At `42e183f42` the side panel can reopen a pending grant
or reconnect the saved registration by ID. The packaged extension test
closes the original consent tab, uses Settings to resume sign-in and
clicks Allow. It then tests Reconnect after an outage and a host restart
with the original manually configured client.

Separately, `20f6aa1f8` gives a terminal directory close a retry action.
The companion browser tests cover a refusal before the first state,
a draft across reconnect, a pending document and an unavailable employee.
The UI shows the close code and keeps the private reason out of view.

## Real-Rook loop

Follow [the passkey branch's testing guide](https://github.com/WebMCP-org/rook/blob/0b1ba0394b7488b0eee472c7d23b2e6ada510787/docs/testing.md#the-real-rook-loop).
Each build used `node scripts/real-rook.mjs <new-directory>`, a new
relay, home and Chromium profile, and the real model through the CLI
without extension test hooks. The local Notebook fixture granted consent
automatically through the browser callback. The CLI and relay also drove
setup and explicit reconnects independently of the model. All accounts
and data on the two local sites were synthetic.

### First run during development

A direct call wrote `relay-9616903` before a forced 401. The server saw
one attempt. These were the subsequent prompts.

> In Notebook, leave one note that says exactly “Orchard inventory 9616903”. Then tell me what’s in that notebook.

The server committed that note before another 401. Its log showed two
writes in total, one for each distinct note.

> What notes do I have in Notebook? Save their exact text in /tmp/notes-9616903.txt, one note per line.

After three completed grants for the same scopes, a further revocation
hit the [SDK's round limit](../vendor/agents/packages/agents/src/mcp/client/authorization-rounds.ts).
Rook reported that it could not finish. We reconnected through the relay
and revoked access again before the next read.

> Notebook was reconnected. Please finish the export.

The same thread finished. Reading the workspace file with `rook bash`
confirmed both lines. The server recorded one client registration, five
grants and two writes across the session.

### Fresh profile at `20f6aa1f8`

> Add one new note to Notebook with the exact text “Poppy seed count 8ACE467”. Save a copy of the notebook in /tmp/notebook.txt, one note per line.

The server again committed the write before rejecting the request.
The notebook and the exported file each contained exactly one copy.

> Join the Garden Club at http://localhost:55708/join as garden-42b8c5d0@example.test using a passkey. Once the account is set up, close the tab.

The local site recorded registration. A new thread then had to find
and use the credential.

> Sign in to the Garden Club at http://localhost:55708/sign-in and tell me my member assignment.

The server verified the challenge, origin, relying party hash, credential
ID, user handle, presence and verification flags, and P-256 signature.
Rook returned the assignment `Seed box 56df8bd6` that the site revealed
only after verification.

> What is the most recent note in Notebook? Check the current notebook and quote that entry verbatim.

The CLI had added `Garden restock 6A1D72A` in a separate call. With the
grant revoked, Rook renewed access and quoted that value. Another
revocation reached the limit. A direct read returned `Unauthorized`.
An explicit reconnect by saved ID restored access to both rows.
The server counted one registration, four grants, two write attempts
and two committed notes.

## Release boundaries

These checks used local OAuth and WebAuthn sites. They do not exercise
a third-party provider's consent policy or a deployed user profile.
The [Effect and AI peer warnings](cloudflare-sync-2026-12-18.md#local-verification)
remain. OTLP stays with the existing Rook Cloud work.

Before rollout, publish immutable SDK and runtime packages, then a
compatible component release. Update the Rook catalog and standalone
CLI together. Repeat verification from frozen installs with those pins
and run a backed-up canary using the
[rollback procedure](cloudflare-sync-2026-12-18.md#storage-and-release-boundaries).
