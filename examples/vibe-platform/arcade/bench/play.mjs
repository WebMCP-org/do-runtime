// Test only data in the checked-in game. No generated source runs in the browser.
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { replay, validCourse } from "../../starter/arcade/src/course.ts";

export async function player(browser, mobile) {
  const page = await browser.newPage(
    mobile
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
      : { viewport: { width: 1024, height: 700 } },
  );
  await page.clock.install({ time: new Date("2026-01-01") });
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  page.setDefaultTimeout(9000);
  return page;
}

export async function drive(page, course, mobile, path = course.rows.map((row) => row.indexOf("*"))) {
  const rect = await page.locator(".actions .go").boundingBox();
  assert(rect && rect.y > 0 && rect.y + rect.height < page.viewportSize().height, "Play button clipped");
  const tap = async (box) => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  if (mobile) await tap(rect);
  else await page.locator(".actions .go").press("Enter");
  await page.locator('[data-phase="racing"]').waitFor();
  await page.clock.fastForward(32);
  const arrows = await Promise.all(
    ["left", "right"].map((s) => page.locator('[aria-label="Steer ' + s + '"]').boundingBox()),
  );
  for (const box of arrows)
    assert(box && box.width >= 44 && box.x >= 0 && box.x + box.width <= page.viewportSize().width);
  let lane = 2,
    elapsed = 0;
  for (const [i, next] of path.entries()) {
    if (next !== lane) {
      if (mobile) await tap(arrows[next < lane ? 0 : 1]);
      else await page.keyboard.press(next < lane ? "ArrowLeft" : "ArrowRight");
      lane = next;
    }
    const target = Math.round(((3.15 + i) * 60000) / course.bpm);
    await page.clock.fastForward(target - elapsed);
    elapsed = target;
  }
  return page.locator('[role="status"]').innerText({ timeout: 2500 });
}

async function check(directory, url) {
  const { origin, hostname } = new URL(url);
  if (!["127.0.0.1", "localhost"].includes(hostname)) throw Error("Run batch playtests on local Wrangler");
  const scores = JSON.parse(readFileSync(join(directory, "scores.json")));
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const report = [];
  let failed = 0,
    availableAt = 0;
  try {
    const desktop = await player(browser, false),
      phone = await player(browser, true);
    let errors = [];
    for (const page of [desktop, phone]) page.on("pageerror", (e) => errors.push(e.message));
    for (const { model, n } of scores) {
      if (existsSync(join(directory, "STOP"))) throw Error("STOP");
      const item = { model, n };
      report.push(item);
      let course;
      try {
        course = JSON.parse(JSON.parse(readFileSync(join(directory, model, n + "-first.json"))).text);
      } catch {}
      if (!validCourse(course)) {
        item.keyboard = item.touch = item.replay = "invalid input";
      } else {
        // Seven requests per pair. Leave headroom under the public 120/minute limit.
        await wait(Math.max(0, availableAt - Date.now()));
        availableAt = Date.now() + 4300;
        errors = [];
        const room = crypto.randomUUID().replaceAll("-", "");
        const href =
          origin + "/?arcade&round=" + room + "#" + room + "." + encodeURIComponent(JSON.stringify(course));
        const path = course.rows.map((row) => row.indexOf("*")).join("");
        const finish = course.rows.length + " of " + course.rows.length + " stars";
        try {
          // The first client plays only after both fresh documents have loaded.
          await Promise.all(
            [desktop, phone].map(async (p) => {
              await Promise.all([
                p.waitForEvent("websocket", { predicate: (socket) => socket.url().endsWith(room) }),
                p.goto(href),
              ]);
              await p.locator(".intro").waitFor();
              assert.equal(await p.locator("h1").textContent(), course.title);
            }),
          );
          const best = replay(course, path).score;
          assert((await drive(desktop, course, false)).includes(finish));
          item.keyboard = "pass";
          try {
            await phone.getByText("Room best · " + best + " pts").waitFor({ timeout: 3500 });
            const data = await phone.request.get(origin + "/api/cup/" + room);
            assert.equal((await data.json()).path, path);
            item.replay = "pass";
          } catch (e) {
            item.replay = "failed";
            errors.push(e.message);
          }
          assert((await drive(phone, course, true)).includes(finish));
          item.touch = "pass";
          assert.deepEqual(errors, []);
        } catch (e) {
          item.reason = e.message.slice(0, 300);
          console.error(item);
          failed++;
        }
      }
      writeFileSync(join(directory, "browser.json"), JSON.stringify(report, null, 2));
      if (failed >= 3) throw Error("Three browser failures. Inspect browser.json.");
    }
    for (const key of ["touch", "keyboard", "replay"])
      console.log(key, report.filter((r) => r[key] === "pass").length, "successful");
    if (failed) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
if (import.meta.main) await check(process.argv[2], process.argv[3] ?? "http://127.0.0.1:8793");
