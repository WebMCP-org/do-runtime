# Fern and DO Studio

[Share a Fern app](https://do-runtime-fern-share.alexmnahas.workers.dev/).
Choose **Group signup**, **Team calendar** or **Event invitation**. Edit a private copy,
review the guest view and approve it. Open the link on another device. Back in **My apps**,
publish changes under the same link or use **Share** to reset or disable it.
[How guest links work and how to run the tests](share/README.md).

[Make a restaurant schedule](https://do-runtime-fern.alexmnahas.workers.dev/?blueprint=restaurant).
Choose a week, service hours and staff. Try the sample names. Clear a shift to see the gap,
refill it, then tick the two sign-offs to download the week. Sign-off is a manual checklist.
The [calendar file](https://support.google.com/calendar/answer/37118) imports once in local time.
Later changes clear sign-off and need a new download. No calendar account is connected.

![Fern’s illustrated restaurant schedule, market, tennis, reply list and game blueprints](../../docs/assets/fern-home.webp)

[Try another blueprint](https://do-runtime-fern.alexmnahas.workers.dev/). Claim a market shift,
manage a doubles waitlist or keep a manual reply list. **Saved** holds bookmarks. **Your apps**
reopens working copies. **Share** can send the original blueprint without your answers or rows.
**Download project** includes your source and setup answers, including names.

In **High ground**, pass the device or [start a hosted table](https://do-runtime-high-ground.alexmnahas.workers.dev/)
and copy its invite link. Each hosted table runs the original game with anonymous seats.
Anyone with the link can make moves and reset the board. The hosted demo receives no project files.

Click an app’s name to rename it in the gallery. **Advanced** opens Studio’s editor, terminal,
inspector and export controls. [The original Studio](https://do-runtime-studio.alexmnahas.workers.dev/)
hosts the guestbook demo and a private Cloudflare publisher. The two sites have separate storage.
The Fern preview supports ZIP export. See the [experiment checklist](PLAN.md) for what’s next.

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

Each project has its own SQLite files, Agent state and tab lock. The gallery reads OPFS directory
names and local display labels without executing saved apps. `/?project=fern&advanced` opens the
original guestbook with its existing storage paths. Old `?project=` names still work.
Project URLs select local data in this browser. Sharing a URL does not transfer files.
**Export** before clearing site data. Local app data is separate from the exported source.

## Use your assistant

1. Open Fern in a [desktop browser with Site tools](https://learn.chatgpt.com/docs/webmcp)
   or in Chrome with [Rook](https://chromewebstore.google.com/detail/opojeelojlkcinlhkbahpcekdolfjmhi).
2. Choose **Start from scratch**, type “Count my swimming laps. Give me a big plus button
   and remember my count.” Choose **Continue**. In an existing app, use **Customize**.
3. Review and copy the request, then paste it into your assistant with the app open in the same tab.
   Fern holds the initial text in tab storage until copy or a successful edit. It has no built-in model
   or API key. Your assistant’s own usage limits apply.
4. Check the result, add a lap and reload. If the client loses its tool handle when the preview
   changes, have it discover the page tools again.

For a local MCP client, expand **Claude Desktop or a local MCP client**, configure the command and
enable the [local relay](https://github.com/WebMCP-org/npm-packages/tree/main/packages/webmcp-local-relay).
Allow loopback access if prompted. Verify the tab with `webmcp_list_sources`. Reload to disconnect.
The relay is off by default. Its origin filter limits websites. Only connect trusted local processes.

**Only run trusted code.** The preview iframe has an opaque origin. Authored server code runs in a
Worker on Studio’s origin, with browser storage and network capabilities. Projects share this origin.
A connected agent can read, edit and execute project code. Keep credentials out of the workspace.

For a coding agent or files on your computer, pair the [Artifact CLI](../artifact/README.md)
under **Customize → Local CLI**. Use `artifact cp` to move source and binary files in either
direction. **Disconnect CLI** or reload to stop access. The CLI also supports MCP over stdio.

The terminal, CLI and WebMCP tool `bash({ script, cwd?, stdin? })` use the same command runner.
Use `list_assets` to see available files. In React, import a URL with
`import logo from "/assets/logo.png"` or read bytes with `fetch("/assets/map.bin")`.
Run `cat AGENTS.md` in `/project`. The shell mounts a [short guide](guide/AGENTS.md) with the
installed versions and optional UI, Agent and hosting recipes. These files never enter the app
database or ZIP. Try this patch in the original guestbook.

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

The [schedule](starter/restaurant) and [game](starter/game) blueprints each carry their own
`src/`, `server/` and `guide.md`. First boot writes the answers to `server/config.ts`. The
shell mounts the matching guide as `guide/blueprint.md` on demand. The game loads
[React Three Fiber](https://r3f.docs.pmnd.rs/getting-started/installation) and Three.js on demand.
For styling, write plain CSS in `src/style.css` or start it with `@import "tailwindcss";`.
To use [Rook design tokens](https://github.com/WebMCP-org/design-system/tree/main/packages/design-tokens),
place `@import "@mcp-b/design-tokens";` above either. The component library stays separate.
New apps include [theme colors and three common styles](starter/style.css). The in-tab compiler
reads complete [Tailwind classes](https://tailwindcss.com/docs/detecting-classes-in-source-files)
from JS and TS sources. Use `"text-red-700"`, avoiding dynamic fragments like `"text-" + color`.
Preview, export and publish embed the same compiled style in `app.js`.

Export one named Agent or Durable Object from `server/agent.ts`. Server imports support
`agents`, `cloudflare:workers` and local modules. Studio compiles edits in the tab using the
same standard decorator transform as [agents/vite](https://developers.cloudflare.com/agents/agent-class/callable-methods/#set-up-decorators).
Preview uses HTTP. Test live subscriptions in the exported Worker with `pnpm exec wrangler dev`.
Authored modules load outside Vite's await transform. Development builds can warn about an input
lock after `await request.json()`. The guestbook tests check the resulting state across restarts.

## Files uploaded by app users

Add `export const useR2 = true;` to `server/agent.ts` to get `this.env.BUCKET` in an Agent or Durable Object.
Use a [local OPFS bucket](../../docs/browser-hosting.md#object-storage) for photos and attachments.
Store permissions and object keys in the actor. Check access on every read and write.

**Export** includes a Wrangler binding named `BUCKET`. The ZIP omits local bucket contents.
On deployment, Wrangler can [provision a new R2 bucket](https://developers.cloudflare.com/workers/wrangler/configuration/#automatic-provisioning).
Storage and requests can incur [R2 charges](https://developers.cloudflare.com/r2/pricing/).
One-click Deploy supports apps without the bucket. Public files under `/assets/` ship in either flow.

For live updates, publish a small revision through [Agent state](https://developers.cloudflare.com/agents/agent-class/state/)
after the upload commits. A connected client can fetch the file through an authorized route.
Preview supports HTTP. The exported Worker also accepts Agent WebSockets under `/api/`.

## Publish

The optional [hosted game](rooms/index.ts) has its own origin, per-table SQLite Agent and
[request limit](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).
Its [WebSocket](https://developers.cloudflare.com/agents/agent-class/state/) is read-only.
Only validated HTTP moves with the current revision advance the board. Table state persists
until reset. Keep the room link private. To test a separate host locally, run `node rooms/build.mjs`,
then `pnpm exec wrangler dev -c rooms/wrangler.jsonc --local --port 8792`. Run `node rooms/check.mjs`
to verify two players and a separate table. Set
`VITE_GAME_HOST=http://localhost:8792/` when starting or building Fern to show it under **Share**.

**Export** downloads the original files plus a built frontend, Wrangler config and SQLite migration.
All active assets go into `public/assets/`, including unused files. Remove private files before sharing.
Unzip, run `pnpm install` and `pnpm exec wrangler deploy --dry-run`. Check the generated Worker
name before running `pnpm exec wrangler deploy`.

**Deploy** on a configured host creates a new public Worker with a new database for every successful
authorization. The boards seed sample entries and allow anyone with the address to add or
remove entries. Use sample data until you add access controls. Local rows stay local. The browser
stages the approved build in Cache Storage during authorization. Studio limits this flow to 16 MiB
including public assets. Use Export for larger projects. Cloudflare’s plan limits still apply.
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

`pnpm e2e` runs Chromium, a real stdio relay, a Wrangler dry run and workerd.
The publisher test substitutes Cloudflare’s external APIs, then boots the captured upload and
checks persistence, competing writes, approval rules and live moves between browser profiles.
Set `STUDIO_URL` to exercise a hosted editor. The suite creates no cloud
resources. For a live check, edit both files, deploy through consent, sign the public guestbook,
reload, and compare `/api/visits` to `project test /api/visits` in the original tab.
