import assert from "node:assert/strict";
import { chromium } from "playwright";
import { player, drive } from "./bench/play.mjs";
import { config } from "../starter/arcade/server/config.ts";
import { validCourse, replay } from "../starter/arcade/src/course.ts";

// Against a local Wrangler build by default. A remote run creates one test challenge.
const origin = process.argv[2] ?? "http://127.0.0.1:8793";
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
const errors = [];
const page = await browser.newPage();
const one = await player(browser, false),
  two = await player(browser, true);
for (const p of [page, one, two]) p.on("pageerror", (e) => errors.push(e.message));
const bash = (script) =>
  page.evaluate(async (script) => {
    const mc = document.modelContext;
    const tool = (await mc.getTools()).find((t) => t.name === "bash");
    const response = await mc.executeTool(tool, { script });
    return JSON.stringify(response);
  }, script);
try {
  assert(validCourse(config));
  await page.goto(origin);
  await page.getByRole("heading", { name: config.title }).waitFor();
  await page.getByLabel("Challenge a friend").click();
  const shared = await page.getByLabel("Challenge link").inputValue();
  assert(shared.includes("#"));
  await page.getByLabel("Close").click();
  await page.getByRole("button", { name: "Make your own" }).click();
  const title = "Bay & Co";
  await page.getByLabel("Game name").fill(title);
  await page.getByText("Build my game").click();
  const preview = page.frameLocator("#preview");
  await preview.getByText(title).waitFor();
  console.log("Studio preview opened");
  assert.match(await bash("cat guide/blueprint.md"), /course format/);
  assert.match(await bash("project test /api/score"), /score/);
  await bash(`sed -i 's/Bay \\& Co/Bayside/' server/config.ts`);
  await preview.getByText("Bayside").waitFor();
  await page.reload();
  await preview.getByText("Bayside").waitFor();
  await page.locator("#share").click();
  await page.getByText("Copy challenge link").waitFor();
  const url = await page.locator("#link").inputValue();
  assert.deepEqual(JSON.parse(decodeURIComponent(new URL(url).hash.slice(34))), {
    ...config,
    title: "Bayside",
  });
  console.log("WebMCP edit saved in OPFS, share reflects saved layout");
  await Promise.all([one.goto(url), two.goto(url)]);
  await two.getByText("Set the first score").waitFor();
  const room = new URL(url).hash.slice(1, 33);
  const endpoint = origin + "/api/cup/" + room;
  const path = config.rows.map((row) => row.indexOf("*")).join("");
  const max = replay(config, path).score;
  const score = one.waitForResponse((r) => r.url() === endpoint && r.request().method() === "POST");
  const result = await drive(one, config, false);
  assert.match(result, /24 of 24/);
  const response = await score;
  assert.equal(response.status(), 200);
  assert.deepEqual(await response.json(), {
    path,
    score: max,
    layout: config.bpm + "/" + config.rows.join(""),
  });
  await two.getByText("Room best · " + max + " pts").waitFor();
  console.log("Desktop score replayed on server and received on touch client");
  await two.reload();
  await two.getByText("Room best · " + max + " pts").waitFor();
  assert.match(await drive(two, config, true), /24 of 24/);
  await two.getByText("Race again").press("Enter");
  await two.keyboard.press("Escape");
  await two.getByText("Resume").press("Enter");
  await two.keyboard.press("Escape");
  await two.getByText("Leave race").press("Enter");
  const api = async (data, headers = { origin }) =>
    (await page.request.post(endpoint, { data, headers })).status();
  assert.equal(await api({ course: config, path: "" }), 400);
  assert.equal(await api({ course: config, path: "4" + path.slice(1) }), 400);
  assert.equal(await api({ course: { ...config, bpm: 81 }, path }), 409);
  assert.equal(await api({ course: config, path }, { origin: "https://invalid.example" }), 403);
  assert.equal(await api({ course: config, path: "2".repeat(3200) }), 413);
  assert.equal((await page.request.get(origin + "/api/cup/not-a-room")).status(), 404);
  await one.goto(shared);
  await one.getByText("Set the first score").waitFor();
  assert.deepEqual(errors, []);
  console.log("Touch, replay, pause, reload, room isolation and invalid submissions passed");
} catch (e) {
  console.error(errors.slice(0, 3));
  console.error((await page.locator("body").innerText()).slice(-650));
  throw e;
} finally {
  await browser.close();
}
