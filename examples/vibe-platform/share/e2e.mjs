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
}
async function signup(host) {
  await shot(host, "home");
  await click(host, "Use blueprint · Group signup");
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
  await click(host, "Use blueprint · Event invitation");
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
  await click(host, "Use blueprint · Team calendar");
  assert(await button(host, "Review & publish").isDisabled());
  await seen(host, "Example week");
  await host.getByLabel("Filter by team member").selectOption("Mia");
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
  await host.locator(".slot").first().waitFor();
  assert.equal(await host.locator(".slot").count(), count);

  // Starting fresh must not publish the names on the example week.
  await host.goto(origin);
  await click(host, "Use blueprint · Team calendar");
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

const host = await open(desktop);
try {
  await signup(host);
  await invitation(host);
  await calendar(host);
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
        const res = await send({ action: "read" });
        if (!res.ok) continue;
        const { link, edition } = await res.json();
        if (link && !(await send({ action: "disable", edition })).ok)
          throw new Error("Could not disable sample link");
      }
    });
  } finally {
    await Promise.all([desktop.close(), phone.close()]);
  }
}
