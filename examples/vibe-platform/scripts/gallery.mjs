import assert from "node:assert/strict";
import { testPublisher } from "./publisher.mjs";

export async function testGallery(page, home, bash) {
  const app = page.frameLocator("#preview");
  const gallery = () => page.getByLabel("Back to your apps").click();
  const example = async (name) => {
    await page.getByRole("link", { name: "Blueprints" }).click();
    await page.locator("#examples").getByText(name).click();
    await page.locator("#next").click();
  };
  async function add(text) {
    await app.getByRole("textbox").fill(text);
    await app.locator("form button").click();
    await app.getByText(text, { exact: false }).waitFor();
  }

  await page.goto(home);
  await example("Saturday market");
  await add("Ada");
  await page.reload();
  await app.getByText("Ada").waitFor();
  assert.equal(await app.getByLabel("Shift").inputValue(), "2");
  assert.equal(await page.locator(".cm-editor").count(), 0);
  await page.locator("#advanced").click();
  await page.locator(".cm-editor").waitFor();
  // Fresh public data has one spot in the middle shift, even after Ada took it locally.
  await testPublisher(page, async (worker, url) => {
    const board = url + "/api/board";
    const claim = (text) =>
      worker.dispatchFetch(board, {
        method: "POST",
        body: JSON.stringify({ text, slot: 1 }),
      });
    const results = await Promise.all([claim("First"), claim("Second")]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const rows = await (await worker.dispatchFetch(board)).json();
    assert.equal(rows.filter((row) => row.slot === 1).length, 2);
    assert(!rows.some((row) => row.text === "Ada"));
  });
  await page.locator("#advanced").click();
  assert.equal(await page.locator("#editor").isVisible(), false);
  await gallery();
  await example("Saturday market");
  await app.getByText("Nora").waitFor();
  assert.equal(await app.getByText("Ada").count(), 0);
  await gallery();
  await page.locator("#gallery").getByText("Saturday market 2").waitFor();

  await example("Friday doubles");
  await add("Robin");
  await add("Diana");
  await app.getByText("Waitlist #1").waitFor();
  await app.getByLabel("Remove Robin").click();
  await app.getByText("Waitlist #1").waitFor({ state: "hidden" });
  await app.getByText("Diana").waitFor();
  await gallery();

  await example("Thursday replies");
  await add("Return library books");
  await app.getByLabel("Done Return library books").click();
  await app.getByText("Return library books").waitFor({ state: "hidden" });
  await gallery();

  const request = "Make me a list of errands";
  await page.locator("#scratch").click();
  await page.getByLabel("Describe your app").fill(request);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#agents[open]").waitFor();
  assert.equal(await page.locator("#request").inputValue(), request);
  assert.doesNotMatch(page.url(), /errands/);
  await app.getByText("Your app starts here").waitFor();
  const guide = await bash("cat AGENTS.md");
  assert.match(guide.stdout, /React \d+.*Cloudflare Agents \d+.*Tailwind \d+/);
  assert.ok(guide.stdout.length < 1100);
  assert.match((await bash("echo stale > AGENTS.md")).stderr, /read-only/);
  const edit = await bash(`cat > src/App.tsx <<'APP'
export function App() { return <h1 className="bg-[#abcdef] sm:text-2xl">Errands</h1> }
APP
sed -i 's|/api/items|/api/errands|' server/agent.ts
sed -i '1i @import "@mcp-b/design-tokens";' src/style.css`);
  assert.equal(edit.exitCode, 0, edit.stderr);
  await page.locator("#agents").waitFor({ state: "hidden" });
  assert.match((await bash("project test /api/errands")).stdout, /^200 /);
  const heading = app.getByText("Errands", { exact: true });
  assert.equal(await heading.evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(171, 205, 239)");
  assert.equal(await heading.evaluate((el) => getComputedStyle(el).fontSize), "24px");
  assert.ok(await heading.evaluate((el) => getComputedStyle(el).getPropertyValue("--sigvelo-color-text")));
}
