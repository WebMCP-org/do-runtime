import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { testPublisher } from "./publisher.mjs";

export async function testSchedule(page, home, bash) {
  await page.goto(home);
  await page.getByLabel("Save Restaurant schedule").click();
  await page.getByRole("link", { name: "Saved" }).click();
  await page.reload();
  await page.locator("#pinned strong").click();
  const next = () => page.locator("#next").click();
  const app = page.frameLocator("#preview");
  const title = "Café <Sun> & Co.";
  await page.getByLabel("Restaurant name").fill(title);
  await page.getByLabel("Week starting").fill("2028-01-03");
  await next();
  await page.getByLabel("Ends").fill("12:00");
  await next();
  await page.getByText(/later the same day/).waitFor();
  await page.getByLabel("Ends").fill("21:00");
  await page.getByText("Sat", { exact: true }).click();
  await next();
  await page.getByLabel("Kitchen").fill("Mina, Ari");
  await next();
  await app.getByText(title).waitFor();
  assert.equal(await app.locator("select").count(), 8);
  assert.doesNotMatch(page.url(), /Mina|Sun/);
  assert.match((await bash("cat guide/blueprint.md")).stdout, /Schedule/);
  const shift = app.getByLabel("Tuesday Kitchen");
  const first = app.getByLabel("Mia");
  await first.click();
  await app.locator("footer input:checked").waitFor();
  await shift.selectOption("");
  await app.getByText("1 open").waitFor();
  assert.ok(await first.isDisabled());
  assert.equal(await first.isChecked(), false);
  await shift.selectOption("Mina");
  await first.click();
  await app.locator("footer input:checked").waitFor();
  await app.getByLabel("Theo").click();
  await app.getByText("Ready to share").waitFor();
  await page.reload();
  await app.getByText("Ready to share").waitFor();
  await app.getByText("Download calendar").click();
  const download = page.waitForEvent("download");
  await page.getByText("Save schedule.ics").click();
  const calendar = await readFile(await (await download).path(), "utf8");
  assert.equal(calendar.match(/BEGIN:VEVENT/g).length, 8);
  assert.match(calendar, /DTSTART:20280104T160000\r\nDTEND:20280104T210000/);
  assert.ok(calendar.includes("Mina · Kitchen · " + title));
  await app.getByLabel("Next week").click();
  await app.getByText("Record sign-off").waitFor();
  await page.locator("#share").click();
  assert.equal(await page.locator("#link").inputValue(), new URL("?blueprint=restaurant", home).href);
  await page.keyboard.press("Escape");
  await page.locator("#advanced").click();
  await testPublisher(page, async (worker, url) => {
    const update = (body) =>
      worker.dispatchFetch(url + "/api/week", {
        method: "POST",
        body: JSON.stringify({ revision: 0, day: 0, role: 0, ...body }),
      });
    assert.equal((await update({ name: "Ari" })).status, 400); // on the floor
    assert.equal((await update({ name: "Unknown" })).status, 400);
    assert.equal((await update({ name: "" })).status, 200);
    assert.equal((await update({ reviewer: "Mia" })).status, 409);
    assert.equal((await update({ reviewer: "Mia", revision: 1 })).status, 400);
  });
}

export async function testGame(page, home, bash) {
  await page.goto(new URL("?blueprint=game", home).href);
  await page.getByLabel("Coral player").fill("Alex");
  await page.getByText("Start game").click();
  const app = page.frameLocator("#preview");
  await app.getByText("Alex’s turn").waitFor();
  assert.match((await bash("cat guide/blueprint.md")).stdout, /@react-three\/fiber \d/);
  for (const index of [0, 3, 1, 4, 2]) await app.locator(".grid button").nth(index).click();
  await app.getByText("Alex wins!").waitFor();
  await page.reload();
  await app.getByText("Alex wins!").waitFor();
  await page.locator("#advanced").click();
  await testPublisher(page, async (worker, url) => {
    const api = url + "/api/game";
    const move = () => worker.dispatchFetch(api, { method: "POST", body: '{"revision":0,"cell":1}' });
    const result = await Promise.all([move(), move()]);
    assert.deepEqual(result.map((r) => r.status).sort(), [200, 409]);
    const browser = page.context().browser();
    const a = await browser.newPage();
    const b = await browser.newPage();
    try {
      const address = (await worker.ready).href;
      await Promise.all([a.goto(address), b.goto(address)]);
      await b.getByText("Jules’s turn").waitFor({ timeout: 8000 });
      await a.getByLabel("Square 1, empty").click();
      await b.getByLabel(/Square 1, Jules/).waitFor({ timeout: 8000 });
      await b.getByLabel(/Square 1, Jules/).click();
      await a.getByLabel(/Square 1, Jules then Alex/).waitFor({ timeout: 8000 });
    } finally {
      await Promise.all([a.close(), b.close()]);
    }
  });
}
