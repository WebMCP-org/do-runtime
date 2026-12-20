import assert from "node:assert/strict";
import { chromium } from "playwright";

// Each run uses fresh browser profiles and one new room. Only the join URL is shared.
const origin = new URL(process.argv[2] ?? "http://127.0.0.1:8798").origin;
const browser = await chromium.launch();
const errors = [];
async function open(url, mobile = false) {
  const context = await browser.newContext(
    mobile ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {},
  );
  const p = await context.newPage();
  context.on("weberror", (e) => errors.push(e.error().message));
  p.setDefaultTimeout(15000);
  await p.goto(url);
  return p;
}
const button = (p, name) => p.getByRole("button", { name, exact: true });
const phase = (p, value) =>
  p.waitForFunction((name) => document.querySelector(".blip")?.dataset.phase === name, value);
const scores = (p) => p.locator(".team strong").allTextContents();

async function practice(p) {
  await button(p, "Start").waitFor();
  await p.context().setOffline(true);
  await button(p, "Start").click();
  await phase(p, "wait");
  await button(p, "Wait").click();
  await button(p, "Next").waitFor();
  assert.deepEqual(await scores(p), ["0", "1"]);
  await p.context().setOffline(false);
  await p.reload();
  await button(p, "Next").waitFor();
  assert.deepEqual(await scores(p), ["0", "1"]);
  await p.keyboard.press("Space");
  await phase(p, "go");
  await p.keyboard.press("Space");
  await button(p, "Next").waitFor();
  assert.deepEqual(await scores(p), ["1", "1"]);
  console.log("Offline false start, OPFS reload and a keyboard win against Pip");
}

async function room(p) {
  await button(p, "Play a friend").click();
  await p.getByText("Scan to play").waitFor();
  const url = p.url();
  assert(
    await p
      .getByRole("img", { name: "Scan to join this game" })
      .evaluate((el) => el.complete && el.naturalWidth > 0),
  );
  if (process.env.FLASH_QR)
    await p.locator(".invite img:visible").screenshot({ path: process.env.FLASH_QR });
  const q = await open(url, true);
  await button(q, "Ready").waitFor();
  const watch = await open(url);
  await button(watch, "Watching").waitFor();
  const path = origin + "/api/flash/" + new URL(url).hash.slice(1);
  const read = async () => (await (await watch.request.get(path)).json()).game;
  const token = (page) =>
    page.evaluate(() => localStorage.getItem("flash:player:" + location.hash.slice(1)));
  const [a, b, c] = await Promise.all([p, q, watch].map(token));
  const post = async (key, data) =>
    (await watch.request.post(path, { headers: { origin, "x-player": key }, data })).status();
  assert.notEqual(a, b);
  const first = await read();
  assert.equal(first.players, 2);
  assert(!JSON.stringify(first).includes(a));
  assert.equal(await post(c, { action: "ready", turn: first.turn }), 403);
  assert.equal(await post(a, { action: "ready", turn: -1 }), 409);
  await Promise.all([button(p, "Ready").click(), button(q, "Ready").tap()]);
  await phase(q, "wait");
  const wait = await read();
  assert(!("due" in wait) && !wait.signal);
  await Promise.all([phase(p, "go"), phase(q, "go")]);
  const { signal, turn } = await read();
  assert(signal);
  const tap = { action: "tap", turn, signal };
  assert.equal(await post(c, tap), 403);
  assert.equal(await post(a, { ...tap, signal: "wrong" }), 409);
  const race = await Promise.all([post(a, tap), post(b, tap)]);
  assert.deepEqual(race.slice().sort(), [200, 409]);
  const award = race[0] === 200 ? ["1", "0"] : ["0", "1"];
  const point = await read();
  assert.equal(point.turn, turn + 1);
  for (const page of [p, q, watch]) {
    await phase(page, "ready");
    assert.deepEqual(await scores(page), award);
  }
  await Promise.all([button(p, "Ready").click(), button(q, "Ready").tap()]);
  await phase(q, "wait");
  assert.equal(await post(a, tap), 409);
  await p.close();
  await phase(q, "go");
  await q.locator(".buzzer").tap();
  await phase(q, "ready");
  const saved = await read();
  assert.equal(saved.scores[1], Number(award[1]) + 1);
  await q.reload();
  await button(q, "Ready").waitFor();
  assert.deepEqual(await scores(q), saved.scores.map(String));
  console.log("Distinct seats, read-only viewer, one winner, rejected replay and a hostless alarm");
  // A phone without OPFS can still open a custom room without entering Studio.
  await q.addInitScript(() => Object.defineProperty(navigator, "storage", { value: undefined }));
  await q.goto(origin);
  await q.getByText(/Scores won’t save/).waitFor();
  await button(q, "Remix").tap();
  await q.getByLabel("Game name").fill("Blue Jet");
  await q.getByLabel("Purple traps").check();
  await button(q, "Open room").tap();
  await q.getByText("Scan to play").waitFor();
  await q.reload();
  await q.getByRole("heading", { name: "Blue Jet" }).waitFor();
  return { url, saved };
}

async function remix(p) {
  await p.goto(origin);
  await button(p, "Remix").click();
  await p.getByLabel("Game name").fill("Quick spark");
  await p.getByLabel("Points to win").fill("2");
  await button(p, "Edit in Studio").click();
  const preview = p.frameLocator("#preview");
  await preview.getByRole("heading", { name: "Quick spark" }).waitFor();
  const run = (script) =>
    p.evaluate(async (script) => {
      const mc = document.modelContext;
      const tool = (await mc.getTools()).find((t) => t.name === "bash");
      return JSON.stringify(await mc.executeTool(tool, { script }));
    }, script);
  assert.match(await run("cat guide/blueprint.md guide/multiplayer.md"), /stale/);
  assert.match(await run("project test /api/practice"), /Quick spark/);
  await run("sed -i 's/Quick spark/Violet dash/;s/false/true/' server/config.ts");
  await preview.getByRole("heading", { name: "Violet dash" }).waitFor();
  await preview.getByText(/Purple costs 2/).waitFor();
  await p.reload();
  await preview.getByRole("heading", { name: "Violet dash" }).waitFor();
  await p.locator("#share").click();
  await p.locator("#link").waitFor();
  const link = await p.locator("#link").inputValue();
  assert.match(link, /rules=/);
  const tab = p.context().waitForEvent("page");
  await p.locator("#openGame").click();
  const shared = await tab;
  await shared.getByText("Scan to play").waitFor();
  assert.equal(shared.url(), link);
  const download = p.waitForEvent("download");
  await p.locator("#zip").click();
  const zip = await download;
  assert.equal(await zip.failure(), null);
  if (process.env.FLASH_ZIP) await zip.saveAs(process.env.FLASH_ZIP);

  const game = (await (await p.request.get(origin + "/api/flash/" + new URL(link).hash.slice(1))).json())
    .game;
  assert.deepEqual(game.settings, { title: "Violet dash", goal: 2, decoys: true });
  console.log("Remixed via WebMCP, reopened the edited game, exported code and hosted its settings");
}

try {
  const host = await open(origin);
  const profile = host.context();
  await practice(host);
  const { url, saved } = await room(host);
  const again = await profile.newPage();
  await again.goto(url);
  await button(again, "Ready").waitFor();
  assert.deepEqual(await scores(again), saved.scores.map(String));
  assert.equal(await again.locator(".team b").first().textContent(), "You");
  await remix(again);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
