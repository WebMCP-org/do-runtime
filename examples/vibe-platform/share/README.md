# Fern guest links

[Open Fern](https://do-runtime-fern-share.alexmnahas.workers.dev/) in a regular browser.
Try **Group signup** with a player limit of one. Publish, then open the guest link in
two separate browsers. Join from both and leave from the first. The second player
moves off the waitlist automatically.

The gallery renders the shared apps with example data. Signups and invitations
start with no responses. Change the cover in **Edit details**. On **Team calendar**,
choose **Use these shifts** to keep the example week or **Start empty** to build your
own. Move to the next empty week to copy the previous schedule and edit what changed.
Filter by person in Week, Month or Agenda. Shift times follow the venue’s clock.
End times are optional and must fall on the same day.

**Use my assistant** exposes only the open draft to WebMCP while the dialog is open.
The creator reviews the result before publishing.

## Who can do what

- Anyone holding the [guest link](https://www.w3.org/TR/capability-urls/) can forward it.
  They can see the signup roster, read the team calendar or send an RSVP.
  The host sees every RSVP. Guests see only their own. Use non-sensitive data.
- The browser keeps a random participant key for each app. The same person using
  a different browser can respond again. Names are unverified.
- **My apps** uses local storage. Clearing it loses drafts and the keys needed to
  manage published apps. There is no account recovery.
- Publishing an update preserves the link and replies. **Reset link** replaces it.
  **Disable link** stops sharing. Both close connected guest sessions and reject
  further reads and writes. Neither erases saved responses or copies already received.

The [Worker](worker.ts) serves a separate origin from Studio. Each SQLite Durable
Object accepts [validated blueprint data](model.ts) and stores one published snapshot,
up to 150 shifts and up to 300 responses. The guest key travels in the URL fragment.
[Hibernating sockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
signal changes. Each browser fetches its own authorized view. The host never runs
uploaded source code.

## Local check

From `examples/vibe-platform` after repository setup, run the following commands.

```sh
pnpm exec vite build share
pnpm exec wrangler dev -c share/wrangler.jsonc --local --port 8795
```

In another terminal run `node share/e2e.mjs` with Playwright Chromium and WebKit installed.
Pass an origin as the first argument to test a deployed instance. The suite publishes
sample apps, exercises both browser roles and disables the test links. Disabled data
remains in storage.
