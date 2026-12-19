/**
 * The example, driven end to end in a real browser.
 *
 * Plain node: a Vite dev server started in-process (so the COOP/COEP headers the
 * bundler needs are exactly the ones a developer gets), and headless Chromium
 * from the repo's own Playwright.
 *
 *   node scripts/e2e.mjs
 *
 * Set STUDIO_URL to run the same checks against a deployed Studio.
 */

import { checkTables } from "../bay/check.mjs";
import assert from "node:assert/strict";
import { config as race } from "../starter/arcade/server/config.ts";
import { validCourse, readCourse, replay } from "../starter/arcade/src/course.ts";
import { testPublisher } from "./publisher.mjs";
import { testGallery } from "./gallery.mjs";
import { testSchedule, testGame } from "./blueprints.mjs";
import { testRelay } from "./relay.mjs";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("..", import.meta.url));
const TITLE_BEFORE = "The fern that lives in a Durable Object";
const TITLE_AFTER = `A fern that survived a reload at ${new Date().toISOString().slice(11, 19)}`;
const TIMEOUT = 60_000;
const execFileAsync = promisify(execFile);

let failures = 0;
const pass = (line) => console.log(`PASS  ${line}`);
const fail = (line, error) => {
  failures += 1;
  const detail = String(error?.stderr || error?.stdout || error?.message || error)
    .trim()
    .split("\n")
    .slice(0, 8)
    .join("\n      ");
  console.log(`FAIL  ${line}\n      ${detail}`);
};

async function step(name, run) {
  try {
    await run();
    pass(name);
  } catch (error) {
    fail(name, error);
  }
}

async function extractStoreZip(bytes, directory) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  let offset = 0;
  let extracted = 0;
  while (offset + 4 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const flags = view.getUint16(offset + 6, true);
    const method = view.getUint16(offset + 8, true);
    const size = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    if ((flags & 0x08) !== 0 || method !== 0) throw new Error("export ZIP is not store-only");
    const nameStart = offset + 30;
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
    const destination = path.resolve(directory, name);
    if (!destination.startsWith(`${path.resolve(directory)}${path.sep}`)) {
      throw new Error(`unsafe ZIP path: ${name}`);
    }
    const dataStart = nameStart + nameLength + extraLength;
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, bytes.subarray(dataStart, dataStart + size));
    offset = dataStart + size;
    extracted += 1;
  }
  if (extracted === 0) throw new Error("export ZIP had no local entries");
}

await mkdir(path.join(root, "dist"), { recursive: true });
await execFileAsync("pnpm", ["build:publisher"], { cwd: root });
await execFileAsync(
  "pnpm",
  [
    "exec",
    "wrangler",
    "deploy",
    "-c",
    "publish/wrangler.jsonc",
    "--dry-run",
    "--outdir",
    "../.wrangler/publisher",
  ],
  { cwd: root },
);

const { createServer } = await import("vite");
const { chromium } = await import("playwright");

const server = process.env.STUDIO_URL
  ? null
  : await createServer({
      root,
      configFile: path.join(root, "vite.config.ts"),
      // Port 0 lets the OS pick, so a developer's own dev server is never in the way
      // and two runs cannot collide.
      server: { port: 0, strictPort: false, hmr: false },
      logLevel: "warn",
    });
await server?.listen();
const home = process.env.STUDIO_URL || server.resolvedUrls.local[0];
const url = new URL("/?project=fern&advanced", home).href;
console.log(`Studio: ${url}`);

const browser = await chromium.launch({ headless: true });
// A fresh context per run, so OPFS starts empty and the seed is always the
// thing under test.
const context = await browser.newContext();
const page = await context.newPage();
const pageErrors = [];
await page.route("**/*", (route) => {
  const target = new URL(route.request().url());
  if (target.origin === new URL(url).origin) return route.continue();
  pageErrors.push("Unexpected external request: " + target.origin);
  return route.abort();
});
page.on("pageerror", (error) => pageErrors.push(String(error)));
page.on("console", (message) => {
  if (message.type() === "error") pageErrors.push(`${message.text()} (${message.location().url})`);
});

const preview = () => page.frameLocator("#preview");
const file = (path) => page.locator(`#files button[data-path="${path}"]`);
// Register before the action: the build status updates before srcdoc navigation commits.
const builtOk = async (run) => {
  const [frame] = await Promise.all([
    page.waitForEvent("framenavigated", {
      predicate: (frame) => frame.parentFrame() === page.mainFrame() && frame.url() === "about:srcdoc",
      timeout: TIMEOUT,
    }),
    run(),
  ]);
  // The bridge is installed before #root is parsed.
  await frame.locator("#root").waitFor({ state: "attached", timeout: TIMEOUT });
  await page.waitForFunction(
    () => /^built in \d+ms$/.test(document.querySelector("#status").textContent),
    undefined,
    { timeout: TIMEOUT },
  );
};

const previewApi = (method = "GET") =>
  preview()
    .locator("body")
    .evaluate(async (_body, verb) => {
      const response = await fetch("/api/visits", {
        method: verb,
        headers: { "content-type": "application/json" },
        ...(verb === "POST" ? { body: JSON.stringify({ note: "e2e" }) } : {}),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`${response.status}: ${text}`);
      return JSON.parse(text);
    }, method);

async function bash(script) {
  return page.evaluate(async (script) => {
    const mc = document.modelContext;
    const tool = (await mc.getTools()).find((t) => t.name === "bash");
    if (!tool) throw new Error("Missing WebMCP bash tool");
    const result = await mc.executeTool(tool, { script });
    return typeof result === "string" ? JSON.parse(result) : result;
  }, script);
}
async function openSource(path) {
  await file(path).click();
  await page
    .locator("#path")
    .filter({ hasText: path.slice(1) })
    .waitFor();
  await page.locator("#save:enabled").waitFor();
  const result = await bash("cat " + path.slice(1));
  if (result.exitCode) throw new Error(result.stderr);
  return result.stdout;
}
async function edit(text) {
  const editor = page.getByRole("textbox", { name: "File contents" });
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
  await page.locator("#unsaved").waitFor();
}

let agentSourceForExport;
let exportDirectory;

try {
  // 1 -----------------------------------------------------------------------
  await step("page loads and the actor seeded its starter files", async () => {
    await builtOk(() => page.goto(url, { waitUntil: "domcontentloaded" }));
    for (const seeded of ["/server/agent.ts", "/src/main.tsx", "/src/App.tsx", "/src/plant.ts"]) {
      await file(seeded).waitFor({ timeout: TIMEOUT });
    }
  });

  await step("the page reports origin persistence and quota", async () => {
    await page.waitForFunction(
      () =>
        /storage: (persistent|best-effort), \d+ B used of \d+ B/.test(
          document.querySelector("#log").textContent,
        ),
      undefined,
      { timeout: TIMEOUT },
    );
  });

  await step("a second tab is refused before it can contend for OPFS", async () => {
    const contender = await context.newPage();
    try {
      await contender.goto(url, { waitUntil: "domcontentloaded" });
      await contender
        .locator("#banner")
        .filter({ hasText: "open in another tab" })
        .waitFor({ timeout: 10_000 });
    } finally {
      await contender.close();
    }
  });

  // 2 -----------------------------------------------------------------------
  await step("the page is cross-origin isolated", async () => {
    const isolated = await page.evaluate(() => globalThis.crossOriginIsolated);
    if (isolated !== true) throw new Error(`crossOriginIsolated === ${String(isolated)}`);
  });
  console.log(
    "      the COOP/COEP headers behind that are for @rolldown/browser (WASI threads →\n" +
      "      SharedArrayBuffer). The actor, the runtime and the OPFS SAH pool need none of it.",
  );

  // 3 -----------------------------------------------------------------------
  await step("build & run bundles the workspace out of the Durable Object", async () => {
    await builtOk(() => page.locator("#build").click());
  });

  await step("the seeded front-end reaches the user Agent through /api/*", async () => {
    await page.waitForFunction(
      () => document.querySelector("#log").textContent.includes("user agent placed: MyAgent"),
      undefined,
      { timeout: TIMEOUT },
    );
    const before = await previewApi();
    if (before.visits !== 0) throw new Error(`initial visit count is ${String(before.visits)}`);
    const after = await previewApi("POST");
    if (after.visits !== 1) throw new Error(`visit count after POST is ${String(after.visits)}`);
  });

  {
    await step("the preview renders the starter app", async () => {
      const title = preview().getByTestId("title");
      await title.waitFor({ timeout: TIMEOUT });
      const text = await title.innerText();
      if (text !== TITLE_BEFORE) throw new Error(`preview title is ${JSON.stringify(text)}`);
    });

    // 4 ---------------------------------------------------------------------
    await step("clicking inside the preview updates React state", async () => {
      const stage = preview().getByTestId("stage");
      const before = await stage.innerText();
      await preview().getByRole("button", { name: "water it" }).click();
      await stage.filter({ hasText: "watered 1" }).waitFor({ timeout: TIMEOUT });
      if ((await stage.innerText()) === before) throw new Error("the preview did not re-render");
    });
  }

  await step("editing server/agent.ts respawns the Agent and preserves SDK state", async () => {
    const source = await openSource("/server/agent.ts");
    agentSourceForExport = source.replace("a quiet hello", "a cheerful hello");
    if (agentSourceForExport === source) throw new Error("agent edit marker was missing");
    await edit(agentSourceForExport);
    await builtOk(() => page.locator("#save").click());
    await page.waitForFunction(
      () => document.querySelector("#log").textContent.includes("agent restarted; storage intact"),
      undefined,
      { timeout: TIMEOUT },
    );
    if (!(await page.locator("#log").innerText()).includes("agent storage released")) {
      throw new Error("the replaced agent did not acknowledge OPFS release");
    }
    const state = await previewApi();
    if (state.visits !== 1) throw new Error(`visit count after respawn is ${String(state.visits)}`);
  });

  await step("a user DO syntax error reaches the log and recovers after it is fixed", async () => {
    const broken = agentSourceForExport.replace("export class", "export clss");
    await edit(broken);
    await page.locator("#save").click();
    await page.waitForFunction(
      () => document.querySelector("#status").textContent === "Saved · build failed",
      undefined,
      { timeout: TIMEOUT },
    );
    const log = await page.locator("#log").innerText();
    if (!log.includes("saving failed:") || !log.match(/Parse|Expected|Unexpected|syntax/i)) {
      throw new Error("the syntax error message did not reach the UI log");
    }

    await edit(agentSourceForExport);
    await builtOk(() => page.locator("#save").click());
    const state = await previewApi();
    if (state.visits !== 1) throw new Error(`visit count after recovery is ${String(state.visits)}`);
  });

  await step("a user DO constructor failure releases storage before retrying", async () => {
    const broken = agentSourceForExport.replace(
      "export class MyAgent extends Agent {",
      'export class MyAgent extends Agent {\n  constructor(ctx, env) {\n    super(ctx, env);\n    throw new Error("e2e constructor failed");\n  }',
    );
    await edit(broken);
    await page.locator("#save").click();
    await page.waitForFunction(
      () => document.querySelector("#status").textContent === "Saved · build failed",
      undefined,
      { timeout: TIMEOUT },
    );
    await page.waitForFunction(
      () => document.querySelector("#log").textContent.includes("failed agent storage released"),
      undefined,
      { timeout: TIMEOUT },
    );

    await edit(agentSourceForExport);
    await builtOk(() => page.locator("#save").click());
    const state = await previewApi();
    if (state.visits !== 1) {
      throw new Error(`visit count after constructor recovery is ${String(state.visits)}`);
    }
  });

  // 5 -----------------------------------------------------------------------
  await step("editing a file in the UI, saving it, and rebuilding", async () => {
    const source = await openSource("/src/App.tsx");
    await edit(source.replace(TITLE_BEFORE, TITLE_AFTER));
    await builtOk(() => page.locator("#save").click());
  });

  {
    await step("the preview shows the edited string", async () => {
      await preview().getByTestId("title").filter({ hasText: TITLE_AFTER }).waitFor({ timeout: TIMEOUT });
    });
  }

  // 6 -----------------------------------------------------------------------
  await step("the edit survives a page reload (OPFS persistence)", async () => {
    await builtOk(() => page.reload({ waitUntil: "domcontentloaded" }));
    await file("/src/App.tsx").waitFor({ timeout: TIMEOUT });
    const source = await openSource("/src/App.tsx");
    if (!source.includes(TITLE_AFTER)) {
      throw new Error("the reloaded workspace does not contain the edit");
    }
    if (source.includes(TITLE_BEFORE)) {
      throw new Error("the reloaded workspace was re-seeded instead of reopened");
    }
    const state = await previewApi();
    if (state.visits !== 1) throw new Error(`user agent state after reload is ${String(state.visits)}`);
  });

  await step("Export preserves server bytes and passes wrangler deploy --dry-run", async () => {
    const style = await bash(`echo '@import "tailwindcss";
@theme static { --color-orchid: #b071c0; }
h1 { @apply text-orchid; }' > src/style.css`);
    assert.equal(style.exitCode, 0, style.stderr);
    const downloadStarted = page.waitForEvent("download", { timeout: TIMEOUT });
    await page.locator("#export").click();
    const download = await downloadStarted;
    const archivePath = await download.path();
    if (archivePath === null) throw new Error("Playwright did not retain the export download");
    exportDirectory = await mkdtemp(path.join(tmpdir(), "vibe-export-"));
    await extractStoreZip(await readFile(archivePath), exportDirectory);
    assert.match(await readFile(path.join(exportDirectory, "public/app.js"), "utf8"), /--color-orchid/);
    const exportedAgent = await readFile(path.join(exportDirectory, "server/agent.ts"), "utf8");
    if (exportedAgent !== agentSourceForExport) {
      throw new Error("exported server/agent.ts differs from the workspace bytes");
    }

    const repoRoot = path.resolve(root, "../..");
    const outdir = path.join(exportDirectory, "dry-run");
    const exportedPackage = JSON.parse(await readFile(path.join(exportDirectory, "package.json"), "utf8"));
    const tested = JSON.parse(
      await readFile(path.join(root, "node_modules/agents/package.json"), "utf8"),
    ).version;
    if (exportedPackage.dependencies?.agents !== tested) {
      throw new Error(`exported package.json does not pin the tested agents@${tested}`);
    }
    await symlink(path.join(root, "node_modules"), path.join(exportDirectory, "node_modules"));
    const result = await execFileAsync(
      "pnpm",
      ["exec", "wrangler", "deploy", "--dry-run", "--outdir", outdir],
      {
        cwd: exportDirectory,
        env: {
          ...process.env,
          PATH: `${path.join(repoRoot, "node_modules/.bin")}${path.delimiter}${process.env.PATH}`,
        },
        timeout: TIMEOUT,
      },
    );
    const transcript = `${result.stdout}\n${result.stderr}`.trim();
    console.log(`      ${transcript.split("\n").slice(-4).join("\n      ")}`);
  });

  await step("a second project has separate files and Agent state", async () => {
    const other = await context.newPage();
    try {
      const second = new URL(url);
      second.searchParams.set("project", "new-project");
      await other.goto(second.href);
      const frame = other.frameLocator("#preview");
      await frame.getByTestId("title").filter({ hasText: TITLE_BEFORE }).waitFor();
      await frame.getByTestId("visits").filter({ hasText: "0 visits" }).waitFor();
      await other.locator("#project").click();
      await other.getByLabel("App name").fill("My second app");
      await other.locator("#rename button").click();
      await other.getByLabel("Back to your apps").click();
      await other.locator("#gallery").getByText("My second app").waitFor();
      assert.equal((await previewApi()).visits, 1);
    } finally {
      await other.close();
    }
  });

  await step("a failed command or stale patch cannot overwrite a saved file", async () => {
    const failed = await bash("echo broken > src/App.tsx; exit 7");
    assert.equal(failed.exitCode, 7);
    assert.deepEqual(failed.changed, []);
    const patch = await bash(`apply_patch <<'PATCH'
*** Begin Patch
*** Add File: src/partial.ts
+throw new Error();
*** Update File: src/App.tsx
@@
-stale
+invalid
*** End Patch
PATCH`);
    assert.notEqual(patch.exitCode, 0);
    assert.equal(
      (await bash(`test ! -e src/partial.ts && grep -F '${TITLE_AFTER}' src/App.tsx`)).exitCode,
      0,
    );
    assert.notEqual((await bash("rm src/main.tsx")).exitCode, 0);
  });

  await step("unsaved human edits block WebMCP writes", async () => {
    const original = await openSource("/src/App.tsx");
    await edit("// unsaved\n" + original);
    assert.match((await bash("echo wrong > src/App.tsx")).stderr, /Save .*App.tsx/);
    await builtOk(() => page.locator("#save").click());
    assert.match((await bash("head -1 src/App.tsx")).stdout, /unsaved/);
  });

  await step("one WebMCP patch updates React and the running Agent", async () => {
    const result = await bash(`apply_patch <<'PATCH'
*** Begin Patch
*** Update File: src/App.tsx
@@
-const TITLE = "${TITLE_AFTER}";
+const TITLE = "A fern from WebMCP 🌿";
*** Update File: server/agent.ts
@@
-    return Response.json(this.state);
+    return Response.json({ ...this.state, fromTool: true });
*** End Patch
PATCH`);
    assert.equal(result.exitCode, 0, result.stderr);
    assert.deepEqual(result.changed.sort(), ["/server/agent.ts", "/src/App.tsx"]);
    await preview().getByTestId("title").filter({ hasText: "A fern from WebMCP 🌿" }).waitFor();
    const response = await bash("project test /api/visits");
    assert.match(response.stdout, /^200 .*"fromTool":true/);
    assert.match(response.stdout, /"visits":1/);
    await page.locator("#command").fill("head -1 src/App.tsx");
    await page.locator("#command").press("Enter");
    await page
      .locator("#output")
      .filter({ hasText: /head -1 src\/App.tsx\s+\/\/ unsaved\s*$/ })
      .waitFor();
  });

  await step("Inspect selects a preview element", async () => {
    await page.locator("#inspect").click();
    await preview().getByTestId("title").click();
    await page.locator("#target").filter({ hasText: "/src/App.tsx · title" }).waitFor();
    const pick = JSON.parse((await bash("project inspect")).stdout);
    assert.equal(pick.file, "/src/App.tsx");
    assert.equal(pick.element, "title");
    await page.locator("#dismiss").click();
    assert.equal((await bash("project inspect")).stdout, "null");
  });

  await step("a stdio MCP client discovers the opt-in relay and edits the workspace", async () => {
    await context.grantPermissions(["local-network-access"], { origin: new URL(url).origin });
    await testRelay(page);
    await builtOk(() => page.reload({ waitUntil: "domcontentloaded" }));
    assert.equal(await page.locator("[data-webmcp-relay]").count(), 0);
    assert.equal((await bash("cat src/relay.txt")).stdout, "hello from stdio\n");
    assert.equal((await previewApi()).fromTool, true);
  });

  await step("the PKCE publisher validates the snapshot and uploads a runnable Worker", () =>
    testPublisher(page),
  );

  await step("gallery starters persist independently and an assistant builds a custom app", () =>
    testGallery(page, home, bash),
  );
  await step("a restaurant builds, signs off and downloads its own rota", () =>
    testSchedule(page, home, bash),
  );
  await step("a game rejects stale moves and syncs two players on workerd", () =>
    testGame(page, home, bash),
  );

  await step("the arcade accepts spaced author input and rejects unreachable gates", async () => {
    const spaced = { ...race, rows: [".. *..", ...race.rows.slice(1)] };
    assert.equal(validCourse(spaced), false);
    assert.deepEqual(readCourse(spaced), race);
    assert.equal(readCourse({ ...race, rows: ["*....", ...race.rows.slice(1)] }), undefined);
    assert.equal(replay(race, "24"), undefined);
    await page.goto(new URL("/?arcade", home).href);
    await page.getByRole("heading", { name: race.title }).waitFor();
    await page.getByRole("button", { name: "Make your own" }).click();
    await page.getByText("Build my game").click();
    await preview().getByText(race.title).waitFor();
    assert.match((await bash("cat guide/blueprint.md")).stdout, /course format/);
    assert.match((await bash("project test /api/score")).stdout, /score/);
  });

  await step("Lantern Bay finishes fair rounds and opens a playable practice table", async () => {
    checkTables();
    await page.goto(new URL("/?bay", home).href);
    await page.getByRole("button", { name: "Practice with Pip" }).click();
    await page.getByRole("button", { name: /Juniper/ }).click();
    await page.getByRole("button", { name: "Sail to Juniper" }).click();
    await page.getByRole("button", { name: "Light beacon" }).click();
    await page.getByText("Round 2/10").waitFor();
  });

  await step("the page raised no errors beyond the ones the steps cause on purpose", async () => {
    assert.deepEqual(pageErrors, []);
  });

  if (failures > 0) {
    console.log("\n--- page log ---");
    console.log(await page.locator("#log").allTextContents());
    if (pageErrors.length > 0) {
      console.log("--- page errors ---");
      for (const error of pageErrors) console.log(error);
    }
  }
} finally {
  await browser.close();
  await server?.close();
  if (exportDirectory !== undefined) await rm(exportDirectory, { recursive: true, force: true });
}

console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
