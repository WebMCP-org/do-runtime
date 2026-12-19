# DO Studio

[Open Studio](https://do-runtime-studio.alexmnahas.workers.dev/) to edit a React app and a Cloudflare
Agent in the same tab. Sign the guestbook, edit `server/agent.ts`, save, and reload. The visit count
survives both the Agent restart and the page reload. Watering the fern changes only React state.

![Studio with the starter code, terminal and preview](../../docs/assets/browser-agent-runtime.png)

## Run locally

After the [repository setup](../../README.md), run these commands from this directory.

```sh
pnpm dev
pnpm build
pnpm e2e
```

Use Chromium on localhost or HTTPS. Vite and [the static host](public/_headers) set COOP and COEP
for Rolldown's WebAssembly threads. SQLite uses synchronous OPFS access handles in dedicated Workers
and can run without those headers.

The project menu opens or creates a project by name. Each project has its own source database,
Agent database and tab lock. The original Fern project keeps the demo's existing storage paths.
A project URL selects a name on **this device**. Sharing it does not transfer files. Export a ZIP
before clearing site data.

## Use an agent

In [Codex Browser](https://learn.chatgpt.com/docs/webmcp), enable Site tools. Try asking
“Use Studio's bash tool to change the heading in src/App.tsx, add a garden field to the API
response in server/agent.ts, and verify both changes.” Rediscover tools if a preview navigation
invalidates your client’s handle.

For a stdio MCP client, choose **Connect**, configure the command displayed there and enable
the [local relay](https://github.com/WebMCP-org/npm-packages/tree/main/packages/webmcp-local-relay).
Allow loopback access if prompted. Verify the tab with `webmcp_list_sources`. Reload to disconnect.
The relay is off by default. Its origin filter limits websites, and local processes still need to be trusted.

**Only run trusted code.** The preview iframe has an opaque origin. Authored server code runs in a
Worker on Studio’s origin, with browser storage and network capabilities. Projects share this origin.
A connected agent can read, edit and execute project code. Keep credentials out of the workspace.

The terminal and the single WebMCP tool `bash({ script, cwd? })` use the same command runner.
Start in `/project`. Try `rg --files`, `cat src/App.tsx` or a patch.

```bash
apply_patch <<'PATCH'
*** Begin Patch
*** Update File: src/App.tsx
@@
-const TITLE = "The fern that lives in a Durable Object";
+const TITLE = "A garden in a browser tab";
*** End Patch
PATCH
```

Each command gets a fresh [just-bash](https://github.com/vercel-labs/just-bash) filesystem.
The shell has no host filesystem, network, package manager or deploy command. Use `/tmp` for scratch
files. Exit zero commits UTF-8 files under `src/` and `server/` in one SQLite transaction. Nonzero
exit or cancellation before commit discards the changes. A subsequent build failure leaves saved
source available for repair. Resolve unsaved editor changes before calling the tool.

| Standalone command | Result |
| --- | --- |
| `project build` | Rebuild the saved preview and retry a failed Agent startup. |
| `project test /api/visits` | Read the local Agent’s HTTP status and response. |
| `project logs` | Read recent build and runtime diagnostics. |
| `project inspect` | Read the file, element and revision selected with **Inspect**. Rebuilding clears the selection. |

**Inspect** picks a preview element without activating it. Put `data-source="/src/App.tsx"` on a
container and `data-testid` on a control to give feedback a stable target. On supported hosts,
**Comment** requests a [native annotation](https://learn.chatgpt.com/docs/annotations-extensibility)
from a user click. The browser can decline during automation. The selection remains available to the tool.

## How the app runs

[Workspace](src/worker/workspace.ts) owns the SQLite file table. The page sends HTTP-shaped requests
over [Cap’n Web](src/wire.ts). Rolldown bundles relative TypeScript imports and the pinned React
modules locally. No CDN is needed. The preview forwards `/api/*` requests to the [Agent Worker](src/worker/agent.worker.ts).
Saving a server file drains requests, releases the old OPFS pool and places the new class over the same data.

Export exactly one named Agent or Durable Object from `server/agent.ts`. Server imports support
`agents`, `cloudflare:workers` and local modules. Studio exercises HTTP and SQLite state. The
[extension example](../extension/README.md) covers sockets, alarms and broader SDK behavior.
Authored modules load outside Vite's await transform. Development builds can warn about an input
lock after `await request.json()`. The guestbook tests check the resulting state across restarts.

## Publish

**Export** downloads the original files plus a built frontend, Wrangler config and SQLite migration.
Unzip, run `pnpm install` and `pnpm exec wrangler deploy --dry-run`. Check the generated Worker
name before running `pnpm exec wrangler deploy`.

**Deploy** on a configured host creates a new public Worker with a new database for every successful
authorization. Local rows stay local. The browser stores the build in this tab for the redirect.
The [publishing Worker](publish/index.ts) checks the origin, OAuth state and snapshot digest, exchanges
the code, uploads the modules and requests revocation. The token never enters project code.
The private client works only for members of its Cloudflare account.

To host your own copy, [create a private client](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/)
with Code, Authorization Code, None (PKCE), and the exact callback `https://<studio-host>/publish/callback`.
Choose only [Workers Admin](https://developers.cloudflare.com/workers/authorization/workers/).
That grant covers the account’s Workers, including deletion. Editor cannot create Workers. Use a
dedicated account if possible. Set `CLOUDFLARE_ACCOUNT_ID`, `CLIENT_ID` and `SUBDOMAIN` (the
account’s workers.dev prefix) in your shell. Choose an unused host name in [wrangler.jsonc](publish/wrangler.jsonc).

```sh
pnpm build
pnpm build:publisher
pnpm exec wrangler deploy -c publish/wrangler.jsonc \
  --var "ACCOUNT_ID:$CLOUDFLARE_ACCOUNT_ID" --var "CLIENT_ID:$CLIENT_ID" --var "SUBDOMAIN:$SUBDOMAIN"
```

`pnpm e2e` runs Chromium, a real stdio relay, a Wrangler dry run and two workerd instances.
The publisher test substitutes Cloudflare’s external APIs, then boots the captured upload and
checks a write and read. Set `STUDIO_URL` to exercise a hosted editor. The suite creates no cloud
resources. For a live check, edit both files, deploy through consent, sign the public guestbook,
reload, and compare `/api/visits` to `project test /api/visits` in the original tab.
