import { move, pilot, canBuild, chart } from "../starter/bay/src/rules.ts";
import assert from "node:assert/strict";
import { chromium } from "playwright";

// Run against Wrangler or a deployed game. Each run opens a fresh, unlisted table.
const origin = new URL(process.argv[2] ?? "http://127.0.0.1:8796").origin;
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
const errors = [];
async function player(mobile = false) {
  const p = await browser.newPage({
    reducedMotion: "reduce",
    ...(mobile && { isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } }),
  });
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(15000);
  return p;
}
const button = (p, name) => p.getByRole("button", { name });
async function join(p, name) {
  await p.getByLabel("Captain’s name").fill(name);
  await button(p, "Take a seat").click();
  await p.getByText("All aboard").waitFor();
}
const host = await player();
try {
  if (!process.env.STUDIO_ONLY) {
    const guest = await player(true);
    await host.goto(origin);
    await button(host, "Play with friends").click();
    await join(host, "Ada");
    const link = host.url(),
      path = "/api/bay/" + new URL(link).hash.slice(1);
    await guest.goto(link);
    await join(guest, "Bo");
    const token = (p) => p.evaluate((key) => localStorage.getItem(key), "captain:" + path);
    const [a, b] = await Promise.all([token(host), token(guest)]);
    assert(a && b && a !== b);
    const c = crypto.randomUUID().replaceAll("-", "").repeat(2);
    const read = async (url = path) => (await host.request.get(origin + url)).json();
    const post = async (key, revision, action, params = {}) => {
      const res = await host.request.post(origin + path, {
        headers: { origin, "x-captain": key },
        data: { revision, action, ...params },
      });
      return res.status();
    };
    assert.equal(await post(c, 2, "join", { name: "Cy" }), 200);
    await button(host, "Start game").click();
    await guest.getByText("Ada’s turn").waitFor();
    await guest.locator("canvas[data-ready]").waitFor();
    // A visible dock can still be covered by the turn controls on a short phone.
    for (const viewport of [
      { width: 667, height: 375 },
      { width: 390, height: 844 },
    ]) {
      await guest.setViewportSize(viewport);
      const ports = guest.locator(".island");
      assert.equal(await ports.count(), chart.length);
      const blocked = await ports.evaluateAll((nodes) =>
        nodes
          .filter((node) => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return !node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
          })
          .map((node) => node.textContent),
      );
      assert.deepEqual(blocked, []);
    }
    // Starting a drag on a dock must move its target without picking it.
    await host.locator("canvas[data-ready]").waitFor();
    const dock = button(host, /Juniper/);
    const { x, y, width, height } = await dock.boundingBox();
    await host.mouse.move(x + width / 2, y + height / 2);
    await host.mouse.down();
    await host.mouse.move(x + width / 2 + 220, y + height / 2 - 55, { steps: 4 });
    await host.mouse.up();
    await host.waitForFunction(
      (x) => Math.abs(document.querySelector('[aria-label^="Juniper"]').getBoundingClientRect().x - x) > 20,
      x,
    );
    assert.equal(await dock.getAttribute("aria-pressed"), "false");
    await button(host, "Reset camera").click();
    const publicView = await read();
    assert.equal(publicView.seat, -1);
    assert.equal(publicView.game.revision, 4);
    for (const key of [a, b, c]) assert(!JSON.stringify(publicView).includes(key));
    assert.equal(
      (await read("/api/bay/" + crypto.randomUUID().replaceAll("-", ""))).game.players.length,
      0,
    );
    assert.equal(await post("", 4, "sail", { island: 9 }), 403);
    assert.equal(await post("a".repeat(64), 4, "sail", { island: 9, seat: 0 }), 400);
    assert.equal(await post(b, 4, "sail", { island: 9, seat: 0 }), 400);
    assert.equal(await post(a, 4, "sail", { island: 2 }), 400);
    assert.equal(await post(b, 4, "skip"), 403);
    assert.equal(await post(a, 3, "sail", { island: 9 }), 409);
    await host.evaluate(
      (path) =>
        new Promise((resolve, reject) => {
          const socket = new WebSocket(path);
          socket.onerror = () => reject(new Error("WebSocket failed"));
          socket.onopen = () => {
            socket.send(JSON.stringify({ type: "cf_agent_state", state: { revision: 99 } }));
            setTimeout(() => {
              socket.close();
              resolve();
            }, 350);
          };
        }),
      path,
    );
    assert.deepEqual(await read(), publicView);
    console.log(
      "Separate seats, private keys, isolated tables, read-only spectators and revision checks passed",
    );
    await guest.context().setOffline(true);
    await guest.getByText("Reconnecting…").waitFor();
    await button(host, /Juniper/).click();
    await button(host, "Sail to Juniper").click();
    await button(host, "Trade").click();
    await button(host, "Offer players").click();
    await guest.context().setOffline(false);
    await button(guest, "Accept trade").tap();
    await button(host, "Light beacon").click();
    await guest.getByText("Set sail").waitFor();
    const { game } = await read();
    assert.deepEqual(
      game.players.map((p) => p.goods),
      [
        [0, 1, 0],
        [2, 0, 1],
        [1, 1, 1],
      ],
    );
    assert.equal(game.owners[9], 0);
    await guest.setViewportSize({ width: 320, height: 568 });
    await guest.reload();
    await button(guest, /Kettle/).tap();
    await button(guest, "Sail to Kettle").tap();
    await button(guest, "Trade").waitFor();
    assert(
      await guest.locator(".commands").evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
    );
    await button(guest, "Light beacon").tap();
    await host.getByText("Cy’s turn").waitFor();
    assert.equal(await post(c, 10, "sail", { island: 9 }), 200);
    assert.equal(await post(c, 11, "offer", { give: 2, want: 0 }), 200);
    await button(host, "Accept trade").waitFor();
    const beforeTrade = (await read()).game;
    const rev = beforeTrade.revision;
    const note = "Which player gets the glass if we both accept?";
    await button(guest, "Playtest notes").tap();
    await guest.getByRole("textbox").fill(note);
    // Two simultaneous claims on one offer must spend exactly once.
    const responses = await Promise.all([post(a, rev, "accept"), post(b, rev, "accept")]);
    assert.deepEqual(responses.sort(), [200, 409]);
    await button(guest, "Save note").tap();
    await guest.getByText("Saved for the host.").waitFor();
    await button(guest, "Close").tap();
    assert.equal(await post(b, rev, "review"), 403);
    assert.equal(await post("", rev, "pin"), 403);
    assert.equal(await post(c, rev, "note", { message: note }), 409);
    const afterTrade = await read();
    assert.equal(afterTrade.game.revision, rev + 1);
    assert(!JSON.stringify(afterTrade).includes(note));
    await button(host, "Playtest notes").click();
    await button(host, "Review crew notes").click();
    await host.getByText(note, { exact: false }).waitFor();
    const download = await host
      .getByRole("link", { name: "Download notes and board states" })
      .getAttribute("href");
    const notes = JSON.parse(decodeURIComponent(download.split(",")[1]));
    assert.deepEqual(notes, [{ seat: 1, message: note, snapshot: beforeTrade }]);
    await button(host, "Close").click();
    console.log("The host recovered the exact earlier offer. Private feedback never advanced play.");
    assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal((await read()).game.owners[10], 1);
    console.log(
      "Desktop and touch clients reconnected mid-offer, traded, reloaded a seat and built beacons, duplicate acceptance spent once",
    );
    let snapshot = (await read()).game;
    const keys = [a, b, c];
    const play = async (command) => {
      const key = keys[snapshot.active];
      const expected = move(snapshot, snapshot.active, command);
      const response = await host.request.post(origin + path, {
        headers: { origin, "x-captain": key },
        data: { ...command, revision: snapshot.revision },
      });
      assert.equal(response.status(), 200);
      const { game } = await response.json();
      assert.deepEqual(game, { ...expected, deadline: game.deadline });
      snapshot = game;
    };
    await play({ action: "end" });
    // Play to the end, comparing each live response with the shared referee.
    while (snapshot.winner === null) {
      const island = pilot(snapshot, () => 0).players[snapshot.active].at;
      await play({ action: "sail", island });
      await play({ action: canBuild(snapshot) ? "build" : "end" });
    }
    await guest.getByText("Voyage complete").waitFor();
    assert(
      await guest.locator(".commands").evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
    );
    await button(guest, "View final board").tap();
    await button(guest, "Show results").tap();
    await button(host, "Play again").click();
    await guest.getByText("Ada’s turn").waitFor();
    const reset = (await read()).game;
    assert.equal(reset.round, 1);
    assert(reset.owners.every((id) => id === -1));
    assert.equal(reset.players.length, 3);
    console.log("Both browsers saw the result and reset for a rematch");
    await button(host, /Juniper/).click();
    await button(host, "Sail to Juniper").click();
    await button(host, "Trade").click();
    await button(host, "Offer players").click();
    await button(guest, /^Counteroffer$/).tap();
    await button(guest, "Send counteroffer").tap();
    await button(host, "Accept Bo’s counteroffer").waitFor();
    const bargaining = (await read()).game;
    await button(host, "Accept Bo’s counteroffer").click();
    await button(host, "Ferry").click();
    assert.equal(await post(c, bargaining.revision, "accept"), 409);
    assert.deepEqual((await read()).game.players[0].goods, [1, 2, 1]);
    await button(host, /Bell Rock/).click();
    await button(host, "Open route").click();
    await guest.getByText("Set sail").waitFor();
    await button(guest, /Kettle/).tap();
    await button(guest, "Sail to Kettle").tap();
    await button(guest, "Light beacon").tap();
    await host.getByText("Cy’s turn").waitFor();
    snapshot = (await read()).game;
    await play({ action: "sail", island: 8 });
    await play({ action: "build" });
    assert.deepEqual(snapshot.order, [0, 2, 1]);
    await host.reload();
    await button(host, /Pinewatch/).click();
    await host.getByText("Pinewatch via Bell Rock").waitFor();
    await button(host, /^Bell Rock/).click();
    await host
      .locator(".gains")
      .getByText(/You \+1 Timber/)
      .waitFor();
    await button(host, "Sail to Bell Rock").click();
    await button(host, "Light beacon").waitFor();
    const stock = (await read()).game.players[0].goods;
    assert.equal(stock[0], 1);
    await button(host, "Trade").click();
    await button(host, /Market · 3 for 1/).click();
    await host.getByRole("combobox", { name: "You receive" }).selectOption("0");
    await button(host, "Swap now").click();
    await button(host, "Trade").waitFor({ state: "hidden" });
    assert.deepEqual((await read()).game.players[0].goods, [2, stock[1] - 3, 1]);
    console.log("A touch counteroffer funded a ferry, with its shortcut and payout intact after reload");
    await guest.close();
  }
  if (!process.env.TABLE_ONLY) {
    await host.goto(origin);
    await button(host, "Make your own").click();
    await host.getByLabel("Game name").fill("Tern Cove");
    await host.getByLabel("Beacons to win").selectOption("2");
    await host.getByLabel("Round limit").fill("7");
    await button(host, "Create my game").click();
    const preview = host.frameLocator("#preview");
    await preview.getByText("Set sail").waitFor();
    const bash = (script) =>
      host.evaluate(async (script) => {
        const mc = document.modelContext;
        const tool = (await mc.getTools()).find((t) => t.name === "bash");
        return JSON.stringify(await mc.executeTool(tool, { script }));
      }, script);
    assert.match(await bash("cat guide/blueprint.md"), /Harbor/);
    assert.match(await bash("project test /api/table"), /Tern Cove/);
    await preview.getByRole("button", { name: /Juniper/ }).click();
    await preview.getByText("Sail to Juniper").click();
    await preview.getByRole("heading", { name: "At Juniper" }).waitFor();
    await bash("sed -i 's/Tern Cove/Tern Island/' server/config.ts");
    await preview.getByTitle("Tern Island").waitFor();
    await button(preview, "Game menu").click();
    await preview.getByRole("heading", { name: "Tern Island" }).waitFor();
    await button(preview, "Back to game").click();
    assert(
      await preview
        .locator(".portrait")
        .first()
        .evaluate((el) => getComputedStyle(el).backgroundImage.startsWith('url("data:image/webp')),
    );
    await host.reload();
    await preview.getByRole("heading", { name: "At Juniper" }).waitFor();
    await host.locator("#share").click();
    await host.locator("#link").waitFor();
    const table = await host.locator("#link").inputValue();
    assert.match(table, /rules=/);
    const download = host.waitForEvent("download");
    await host.locator("#zip").click();
    const project = await download;
    assert.equal(await project.failure(), null);
    if (process.env.BAY_ZIP) await project.saveAs(process.env.BAY_ZIP);
    await host.goto(table);
    await join(host, "Rae");
    const custom = await (
      await host.request.get(origin + "/api/bay/" + new URL(table).hash.slice(1))
    ).json();
    assert.deepEqual(custom.game.rules, { title: "Tern Island", rounds: 7, target: 2 });
    console.log(
      "Created a project, sailed, edited via WebMCP, reopened the saved turn and hosted its custom rules",
    );
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
