# Fern guest links

[Open Fern](https://do-runtime-fern-share.alexmnahas.workers.dev/) and try **Request shift**
as Leo, then **Approve Leo** as the manager. His hours go from 10 to 15. On a
phone the example switches roles for you. Try the waitlist in **Pickup game**
or change your RSVP in **Event invitation**. Nothing you do in an example is
saved or published.

**Make my own** creates a private draft in **My apps**. For a staff schedule,
keep the sample shifts, start empty or paste rows from a spreadsheet. Copy
tab-separated columns in this order.

| Name | Date | Start | End | Role |
| --- | --- | --- | --- | --- |
| Leo | 2027-04-16 | 17:00 | 22:00 | Server |
| | 2027-04-16 | 16:00 | 21:00 | Bar |

A blank name opens the shift for requests. Use venue time and a same-day end
time or leave the end blank. You can copy last week into an empty week.

**Use my assistant** exposes the open draft to WebMCP while the dialog is open.
Review and approve the guest view before sharing. To test with another person,
open the guest link in a second browser and request a shift. Approval assigns
it immediately and clears competing requests. Other edits stay private until
you publish an update.

## Who can do what

- Anyone holding the [guest link](https://www.w3.org/TR/capability-urls/) can forward it.
  Use non-sensitive data. Guests can see the whole roster or team schedule.
  Only the organizer and the responding browser can see a pending request or RSVP.
  Everyone with the link sees approved assignments.
- The browser keeps a random participant key for each app. The same person using
  a different browser can respond again. Names are unverified.
- **My apps** uses local storage. Clearing it loses drafts and the keys needed to
  manage published apps. There is no account recovery.
- Publishing an update preserves the link, signups and RSVPs. A pending request
  carries over only if the opening keeps the same date, times and role.
- **Reset link** replaces the guest link. **Disable link** stops sharing. Both
  close guest sessions and clear pending shift requests. Signups, RSVPs and
  approved assignments remain saved.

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
