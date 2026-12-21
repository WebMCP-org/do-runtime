import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:8795").origin;
const desktop = await chromium.launch();
const phone = await webkit.launch();
const errors = [];
async function open(browser, url = origin) {
  const mobile = browser === phone;
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 930 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.goto(url);
  return page;
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
const click = (page, name) => button(page, name).click();
const seen = (page, text) => page.getByText(text, { exact: true }).first().waitFor();
const fill = (page, label, value) => page.getByLabel(label, { exact: true }).fill(value);
const link = (page) => page.getByLabel("Guest link").inputValue();
const closed = (page) => seen(page, "This link is no longer available");
async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name);
  if (process.env.SHOTS) await page.screenshot({ path: "test-results/" + name + ".png", fullPage: true });
}

async function publish(page, update = false) {
  await click(page, update ? "Review changes" : "Review & publish");
  await click(page, update ? "Approve update" : "Approve & publish");
  await seen(page, "Share your app");
  return link(page);
}
async function control(page, action) {
  await click(page, action);
  await page.locator("dialog .caution").click();
  // Wait for the owner to receive the new edition before a subsequent action
  // or cleanup can attempt to revoke the same link.
  if (action === "Disable link") await button(page, "Create new link").waitFor();
  else await page.getByLabel("Guest link").waitFor();
}
async function tryExamples(host) {
  const requests = [];
  const watch = (r) => {
    if (r.url().includes("/api/")) requests.push(r.url());
  };
  host.on("request", watch);
  await click(host, "Request shift");
  await click(host, "Approve Leo");
  await seen(host, "15 hrs");
  await click(host, "Reset example");
  await seen(host, "10 hrs");
  await click(host, "Pickup game");
  await click(host, "Join waitlist");
  await seen(host, "You’re on the waitlist.");
  await click(host, "Simulate Inez cancelling");
  await seen(host, "You’re on the team.");
  await click(host, "Event invitation");
  await click(host, "Maybe");
  await seen(host, "Host’s guest list · You — Maybe");
  assert.equal(await host.evaluate(() => localStorage.length), 0);
  assert.deepEqual(requests, []);
  host.off("request", watch);
  await click(host, "Staff schedule");
  console.log("Examples · try both roles, waitlist and RSVP without saving or publishing");
}
async function signup(host) {
  await shot(host, "home");
  await click(host, "Pickup game");
  await click(host, "Make my own");
  await click(host, "Edit details");
  await fill(host, "Name", "Wednesday football");
  await fill(host, "Player limit", "1");
  await click(host, "Save changes");
  await click(host, "Use my assistant");
  await host.getByText(/Draft tools ready/).waitFor();
  await host.evaluate(async () => {
    const context = document.modelContext;
    const tools = await context.getTools();
    const tool = (name) => tools.find((t) => t.name === name);
    const app = JSON.parse(await context.executeTool(tool("read_draft"), {}));
    if ("owner" in app || "link" in app) throw new Error("Leaked controls");
    await context.executeTool(tool("edit_draft"), { ...app, where: "Bellevue Park" });
  });
  await click(host, "Close");
  await seen(host, "Bellevue Park");
  await host.waitForFunction(async () => !(await document.modelContext.getTools()).length);
  await shot(host, "draft");
  const url = await publish(host);
  // Exercise Copy link without overwriting the developer’s system clipboard.
  await host.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copiedLink = text;
        },
      },
    });
  });
  await click(host, "Copy link");
  assert.equal(await host.evaluate(() => window.copiedLink), url);
  const [, id, access] = new URL(url).hash.split("/");
  const path = origin + "/api/" + id;
  const owner = await host.evaluate((id) => JSON.parse(localStorage.getItem("fern.draft." + id)).owner, id);
  assert(!url.includes(owner));
  const request = (key, data, site = origin) =>
    host.request.post(path, { headers: { origin: site, authorization: "Bearer " + key }, data });
  const read = { action: "read" };
  const snapshot = await (await request(access, read)).json();
  assert(!("link" in snapshot));
  assert(!JSON.stringify(snapshot).includes(owner));
  assert.deepEqual(snapshot.replies, []);
  assert.equal((await request(access, { action: "disable", edition: 1 })).status(), 403);
  assert.equal((await request(access, { action: "publish", app: snapshot.app, edition: 1 })).status(), 403);
  assert.equal((await request(access, read, "https://example.org")).status(), 403);
  assert.equal(
    (await request(owner, { action: "publish", edition: 1, app: { ...snapshot.app, source: "x" } })).status(),
    400,
  );
  assert.equal((await request(id, read)).status(), 404);
  await click(host, "Close");
  const a = await open(desktop, url),
    b = await open(phone, url);
  async function prepare(p, name) {
    await click(p, "Join game");
    await fill(p, "Your name", name);
  }
  // Both people must see the open spot before either submits.
  await Promise.all([prepare(a, "Morgan"), prepare(b, "Sky")]);
  await Promise.all([click(a, "Join"), click(b, "Join")]);
  await Promise.all([a, b].map((p) => button(p, "Leave game").waitFor()));
  for (const page of [host, a, b]) {
    await page.locator(".lists>div:nth-child(2) .person").waitFor();
    assert.equal(await page.locator(".person").count(), 2);
    assert.equal(await page.locator(".lists>div:first-child .person").count(), 1);
  }
  await shot(b, "guest");
  const first = (await a.getByText("You’re on the team.").count()) ? a : b;
  const remaining = first === a ? b : a;
  await click(first, "Leave game");
  await seen(remaining, "You’re on the team.");
  await remaining.reload();
  await seen(remaining, "You’re on the team.");
  await click(host, "Edit details");
  await fill(host, "Name", "Updated title");
  await click(host, "Save changes");
  await seen(remaining, "Wednesday football");
  assert.equal(await publish(host, true), url);
  await seen(remaining, "Updated title");
  await seen(remaining, "You’re on the team.");
  assert.equal((await request(owner, { action: "disable", edition: 1 })).status(), 409);
  await control(host, "Reset link");
  await Promise.all([closed(a), closed(b)]);
  const replacement = await link(host);
  assert.notEqual(replacement, url);
  assert.equal((await request(access, read)).status(), 404);
  assert.equal((await request(access, { action: "join", edition: 3, name: "Late" })).status(), 404);
  await remaining.goto(replacement);
  await seen(remaining, "You’re on the team.");
  await host.reload();
  await click(host, "Share");
  assert.equal(await link(host), replacement);
  await control(host, "Disable link");
  await closed(remaining);
  await remaining.reload();
  await closed(remaining);
  await click(host, "Create new link");
  const fresh = await link(host);
  assert(![url, replacement].includes(fresh));
  await remaining.goto(fresh);
  await seen(remaining, "You’re on the team.");
  await control(host, "Disable link");
  await closed(remaining);
  console.log("Signup · last spot, promotion, private edits, republish, rotate, disable, reopen");
}

async function invitation(host) {
  await host.goto(origin);
  await click(host, "Event invitation");
  await click(host, "Make my own");
  await click(host, "Edit details");
  await host.getByLabel("Wildflowers").check();
  await click(host, "Save changes");
  const url = await publish(host);
  await click(host, "Close");
  const guest = await open(phone, url);
  await guest.locator('.invite[data-cover="flowers"]').waitFor();
  await click(guest, "I’m in");
  await fill(guest, "Your name", "Taylor");
  await click(guest, "Send RSVP");
  await seen(host, "Going");
  await click(guest, "Maybe");
  await seen(guest, "Your RSVP · Maybe");
  await host.locator(".responses").getByText("Maybe").waitFor();
  await guest.reload();
  await seen(guest, "Your RSVP · Maybe");
  const [, id, key] = new URL(url).hash.split("/");
  const other = await host.request.post(origin + "/api/" + id, {
    headers: { origin, authorization: "Bearer " + key },
    data: { action: "read" },
  });
  assert.deepEqual((await other.json()).replies, []);
  await click(host, "Share");
  await control(host, "Disable link");
  await closed(guest);
  console.log("Invitation · private replies and persistence");
}

async function calendar(host) {
  await host.goto(origin);
  await click(host, "Staff schedule");
  await click(host, "Make my own");
  assert(await button(host, "Review & publish").isDisabled());
  await seen(host, "Example week");
  await click(host, "Week");
  await host.getByLabel("Filter by team member").selectOption("Ari");
  assert.equal(await host.locator(".slot").count(), 3);
  await click(host, "Month");
  await click(host, "Next month");
  await click(host, "Today");
  await click(host, "Agenda");
  await click(host, "Use these shifts");
  assert(await button(host, "Review & publish").isEnabled());
  const count = await host.locator(".slot").count();
  assert(count > 3);
  await click(host, "Next week");
  await click(host, "Copy last week");
  assert.equal(await host.locator(".slot").count(), count);
  await click(host, "Undo");
  assert.equal(await host.locator(".slot").count(), 0);
  await click(host, "Copy last week");
  await click(host, "Previous week");
  assert.equal(await host.locator(".slot").count(), count);
  await host.reload();
  await click(host, "Agenda");
  await host.locator(".slot").first().waitFor();
  assert.equal(await host.locator(".slot").count(), count);

  // Starting fresh must not publish the names on the example week.
  await host.goto(origin);
  await click(host, "Staff schedule");
  await click(host, "Make my own");
  await click(host, "Start empty");
  await host.reload();
  await click(host, "Use my assistant");
  await host.getByText(/Draft tools ready/).waitFor();
  await click(host, "Close");
  assert.equal(await host.locator(".slot").count(), 0);
  await click(host, "Add shift");
  await fill(host, "Team member", "Mia");
  await fill(host, "Role", "Dinner");
  await fill(host, "Starts at", "16:30");
  await fill(host, "Ends at", "15:30");
  assert(await button(host, "Save shift").isDisabled());
  await fill(host, "Ends at", "20:30");
  await click(host, "Save shift");
  await click(host, "Add shift");
  await fill(host, "Team member", "Kai");
  await fill(host, "Starts at", "17:00");
  await click(host, "Save shift");
  const [a, b] = await host
    .locator(".slot")
    .evaluateAll((slots) => slots.map((el) => el.getBoundingClientRect().toJSON()));
  assert(a.right <= b.left && a.bottom > b.top, "Concurrent shifts must use separate columns");
  await host.locator(".slot").filter({ hasText: "Kai" }).click();
  await click(host, "Delete shift");
  const url = await publish(host);
  await click(host, "Close");
  const guest = await open(phone, url);
  await guest.locator(".slot").waitFor();
  await seen(guest, "4:30pm – 8:30pm");
  assert.equal(await guest.locator(".slot").count(), 1);
  assert.equal(await button(guest, "Add shift").count(), 0);
  assert(await guest.locator(".slot").isDisabled());
  const [, id, access] = new URL(url).hash.split("/");
  const write = await guest.request.post(origin + "/api/" + id, {
    headers: { origin, authorization: "Bearer " + access, "X-Participant": id },
    data: { action: "join", edition: 1, name: "Pat" },
  });
  assert.equal(write.status(), 403);
  await shot(guest, "week");
  await click(host, "Week");
  await host.locator(".slot").click();
  await fill(host, "Team member", "Leo");
  await click(host, "Save shift");
  assert.match(await guest.locator(".slot").innerText(), /Mia/);
  assert.equal(await publish(host, true), url);
  await guest.locator(".slot").filter({ hasText: "Leo" }).waitFor();
  await control(host, "Disable link");
  await closed(guest);
  console.log("Schedule · read-only guest, approved change arrives without a reload");
}

async function openShifts(host) {
  await host.goto(origin);
  await click(host, "Make my own");
  await click(host, "Paste shifts");
  const table = host.getByLabel("Spreadsheet rows");
  await table.fill("Leo\t2027-04-16\t17:00\t13:00\tServer");
  await host.getByRole("alert").waitFor();
  await table.fill(
    "Name\tDate\tStart\tEnd\tRole\nAri\t2027-04-16\t16:00\t21:00\tServer\n\t2027-04-16\t17:00\t22:00\tServer",
  );
  await click(host, "Add 2 shifts to draft");
  const url = await publish(host);
  await click(host, "Close");
  const [a, b] = await Promise.all([open(phone, url), open(desktop, url)]);
  async function request(page, name) {
    await click(page, "Request shift");
    await fill(page, "Your name", name);
    await click(page, "Send request");
    await seen(page, "Awaiting approval");
    await button(host, "Approve " + name).waitFor();
  }
  await request(a, "Leo");
  await click(a, "Withdraw request");
  await button(host, "Approve Leo").waitFor({ state: "detached" });
  await request(a, "Leo");
  await click(host, "Decline");
  await button(a, "Request shift").waitFor();
  await Promise.all([request(a, "Leo"), request(b, "Inez")]);
  await a.reload();
  await seen(a, "Awaiting approval");
  // Moving the opening to a new array index must preserve both requests.
  await click(host, "Add shift");
  await fill(host, "Team member", "Nico");
  await fill(host, "Date", "2027-04-14");
  await click(host, "Save shift");
  assert.equal(await button(host, "Approve Leo").count(), 0);
  assert.equal(await publish(host, true), url);
  await click(host, "Close");
  await button(host, "Approve Leo").waitFor();
  const [, id, key] = new URL(url).hash.split("/");
  const post = (key, body, participant = id) =>
    host.request.post(origin + "/api/" + id, {
      headers: { origin, authorization: "Bearer " + key, "X-Participant": participant },
      data: body,
    });
  const owner = await host.evaluate((id) => JSON.parse(localStorage.getItem("fern.draft." + id)).owner, id);
  const { requests, edition } = await (await post(owner, { action: "read" })).json();
  assert.deepEqual(
    requests.map((r) => r.slot),
    [2, 2],
  );
  assert.deepEqual((await (await post(key, { action: "read" })).json()).requests, []);
  const requestId = requests.find((r) => r.name === "Inez").id;
  assert.equal((await post(key, { action: "assign", edition, id: requestId })).status(), 403);
  assert.equal((await post(key, { action: "withdraw", edition, id: requestId })).status(), 409);
  await shot(host, "requests");
  await click(host, "Approve Leo");
  await seen(a, "5 hrs");
  await b.getByText("Awaiting approval").waitFor({ state: "detached" });
  assert.equal(await button(b, "Request shift").count(), 0);
  assert.equal((await post(owner, { action: "assign", edition, id: requestId })).status(), 409);
  await host.reload();
  await host.getByRole("button", { name: /Leo · Server · Fri.*5pm – 10pm/ }).waitFor();
  await shot(a, "approved");
  await click(host, "Add shift");
  await host.getByLabel("Open for shift requests").check();
  await fill(host, "Date", "2027-04-16");
  await click(host, "Save shift");
  assert.equal(await publish(host, true), url);
  await click(host, "Close");
  await request(b, "Inez");
  await click(host, "Share");
  await control(host, "Reset link");
  await Promise.all([closed(a), closed(b)]);
  assert.deepEqual((await (await post(owner, { action: "read" })).json()).requests, []);
  await control(host, "Disable link");
  console.log(
    "Schedule · paste, withdraw, decline, competing requests, privacy, republish, stale approval, reload, reset",
  );
}
const host = await open(desktop);
try {
  await tryExamples(host);
  const mobile = await open(phone);
  await click(mobile, "Request shift");
  await click(mobile, "Approve Leo");
  await seen(mobile, "15 hrs");
  await mobile.close();
  await signup(host);
  await invitation(host);
  await calendar(host);
  await openShifts(host);
  assert.deepEqual(errors, []);
} finally {
  // A failed run must also retire any sample links it managed to create.
  try {
    await host.evaluate(async () => {
      for (const key of Object.keys(localStorage).filter((k) => k.startsWith("fern.draft."))) {
        const { owner, started } = JSON.parse(localStorage.getItem(key));
        if (!started) continue;
        const send = (data) =>
          fetch("/api/" + key.split(".").at(-1), {
            method: "POST",
            headers: { authorization: "Bearer " + owner },
            body: JSON.stringify(data),
          });
        const read = async () => {
          const res = await send({ action: "read" });
          if (res.status === 404) return {};
          if (!res.ok) throw new Error("Could not check sample link (" + res.status + ")");
          return res.json();
        };
        const { link, edition } = await read();
        if (link) {
          const res = await send({ action: "disable", edition });
          if ((await read()).link) throw new Error("Sample link still active (" + res.status + ")");
        }
      }
    });
  } finally {
    await Promise.all([desktop.close(), phone.close()]);
  }
}
