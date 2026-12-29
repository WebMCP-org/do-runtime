import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { randomBytes, createHash } from "node:crypto";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const bundled = fileURLToPath(new URL("../../artifact/dist/artifact.mjs", import.meta.url));
export async function testArtifact(page, executable = bundled) {
  const dir = await mkdtemp(join(tmpdir(), "artifact-e2e-"));
  const env = { ...process.env, ARTIFACT_HOME: join(dir, "sessions") };
  const cli = (...args) =>
    promisify(execFile)(process.execPath, [executable, ...args], { env, timeout: 15000 });
  const relay = spawn(
    process.execPath,
    [executable, "connect", "--origin", new URL(page.url()).origin],
    { env, stdio: ["ignore", "pipe", "inherit"] },
  );
  try {
    const lines = createInterface({ input: relay.stdout });
    const [code] = await once(lines, "line", { signal: AbortSignal.timeout(5000) });
    await page.locator("#connect").click();
    await page.locator("#artifact summary").click();
    await page.getByLabel("Pairing code").fill(code);
    await page.getByRole("button", { name: "Pair this project" }).click();
    await page.getByRole("button", { name: "Disconnect CLI" }).waitFor({ timeout: 5000 });
    await page.locator("#agents").getByRole("button", { name: "Close" }).click();
    const bytes = randomBytes(12 * 1024 * 1024 + 17);
    const src = join(dir, "original.bin"),
      dest = join(dir, "returned.bin");
    await writeFile(src, bytes);
    const watcher = spawn(process.execPath, [executable, "watch"], {
      env,
      stdio: ["ignore", "pipe", "inherit"],
    });
    const events = createInterface({ input: watcher.stdout });
    const next = async () =>
      JSON.parse((await once(events, "line", { signal: AbortSignal.timeout(6000) }))[0]);
    assert.equal((await next()).type, "ready");
    await transfer(page, cli, next, src, dest, bytes);
    await checkSource(cli, next, src, dest);
    await checkMcp(page, cli, executable, env);
    const current = await checkPreview(page, cli, src, bytes);
    await checkRemoval(cli, dir, current);

    const stopped = once(watcher, "exit", { signal: AbortSignal.timeout(5000) });
    await page.locator("#connect").click();
    await page.locator("#unpair").click();
    await stopped;
    await page.locator("#pair:visible").waitFor();
    await page.locator("#agents").getByRole("button", { name: "Close" }).click();
    assert.deepEqual(JSON.parse((await cli("ls")).stdout), []);
    return { "/assets/map.bin": bytes };
  } finally {
    relay.kill();
    await rm(dir, { recursive: true, force: true });
  }
}

async function transfer(page, cli, next, src, dest, bytes) {
  const [event, upload] = await Promise.all([next(), cli("cp", src, ":assets/map.bin")]);
  const receipt = JSON.parse(upload.stdout);
  assert.deepEqual(event, { type: "asset", asset: receipt });
  await assert.rejects(cli("rm", ":assets/map.bin", "--id", receipt.operation), /--id/);
  assert.deepEqual(JSON.parse((await cli("receipt", receipt.operation)).stdout), receipt);
  assert.deepEqual(
    JSON.parse((await cli("cp", src, ":assets/map.bin", "--id", receipt.operation)).stdout),
    receipt,
  );
  await assert.rejects(cli("cp", src, ":assets/map.bin", "--revision", "0"), /Stale/);
  await cli("cp", ":assets/map.bin", dest);
  assert(bytes.equals(await readFile(dest)));
  assert.deepEqual(JSON.parse((await cli("call", "list_assets")).stdout), [receipt]);
  const tools = await page.evaluate(async () => {
    const context = document.modelContext;
    const tool = (await context.getTools()).find((t) => t.name === "list_assets");
    const result = await context.executeTool(tool, {});
    return typeof result === "string" ? JSON.parse(result) : result;
  });
  assert.deepEqual(tools, [receipt]);
}

async function checkSource(cli, next, src, dest) {
  const edited = next();
  const edit = cli("bash", "cat > src/local.txt", "--stdin");
  edit.child.stdin.end("it’s local\n");
  await edit;
  assert.deepEqual(await edited, { type: "saved", paths: ["/src/local.txt"] });
  assert.equal((await cli("bash", "cat src/local.txt")).stdout, "it’s local\n");
  const long = "const name = '🌲';\n".repeat(4500);
  const put = cli("bash", "cat > src/long.ts", "--stdin");
  put.child.stdin.end(long);
  await put;
  const retrieved = await cli("bash", "cat src/long.ts");
  assert.equal(retrieved.stdout.length, long.length);
  assert.equal(retrieved.stdout, long);
  await cli("cp", ":src/long.ts", dest);
  assert.equal(await readFile(dest, "utf8"), long);
  await cli("cp", dest, ":src/nested/test.ts");
  assert.equal((await cli("bash", "cat src/nested/test.ts")).stdout, long);
  await assert.rejects(cli("cp", src, ":src/raw.bin"));
  await assert.rejects(cli("cp", dest, ":src/../server/test.ts"));
}

async function checkMcp(page, cli, executable, env) {
  const client = new Client({ name: "artifact-e2e", version: "1" });
  try {
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: [executable, "mcp"], env }),
    );
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["bash", "list_assets"]);
    assert.deepEqual(
      JSON.parse((await cli("tools")).stdout)
        .map((t) => t.name)
        .sort(),
      ["bash", "list_assets"],
    );
    const call = await cli(
      "call",
      "bash",
      "--args",
      JSON.stringify({ script: "cat src/local.txt" }),
    );
    assert.equal(JSON.parse(call.stdout).stdout, "it’s local\n");
    const result = await client.callTool({
      name: "bash",
      arguments: { script: "cat src/local.txt" },
    });
    assert.match(JSON.stringify(result), /it’s local/);
    const failed = await client.callTool({ name: "bash", arguments: { script: "exit 7" } });
    assert.equal(failed.isError, true);
    const abort = new AbortController();
    const edit = client.callTool(
      { name: "bash", arguments: { script: "echo bad > src/cancelled.txt; sleep 3" } },
      { signal: abort.signal },
    );
    await page
      .locator("#status")
      .filter({ hasText: "Running…" })
      .waitFor({ state: "attached", timeout: 5000 });
    abort.abort();
    await assert.rejects(edit);
    await page.locator("#build:enabled").waitFor({ timeout: 5000 });
    const verify = await client.callTool({
      name: "bash",
      arguments: { script: "test ! -e src/cancelled.txt" },
    });
    assert(!verify.isError, JSON.stringify(verify));
  } finally {
    await client.close();
  }
}

async function checkPreview(page, cli, src, bytes) {
  const frame = page.frameLocator("#preview");
  const hash = await frame.locator("body").evaluate(async () => {
    const response = await fetch("/assets/map.bin");
    if (!response.ok) throw Error("Asset missing from preview");
    return new Uint8Array(
      await crypto.subtle.digest("SHA-256", await response.arrayBuffer()),
    ).toHex();
  });
  assert.equal(hash, createHash("sha256").update(bytes).digest("hex"));
  const append = cli("bash", "cat >> src/main.tsx", "--stdin");
  append.child.stdin.end(
    '\nimport mapAsset from "/assets/map.bin";\ndocument.body.dataset.asset = mapAsset;\n',
  );
  await append;
  await frame.locator("body[data-asset^=blob]").waitFor();
  const original = await frame.locator("body").getAttribute("data-asset");
  const replacement = JSON.parse(
    (await cli("cp", src, ":assets/map.bin", "--revision", "1")).stdout,
  );
  assert.equal(replacement.revision, 2);
  await frame
    .locator("body[data-asset^=blob]:not([data-asset='" + original + "'])")
    .waitFor({ timeout: 4000 });
  assert.equal(await page.locator('[data-path="/assets/map.bin"]').count(), 1);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator('[data-path="/assets/map.bin"]').click(),
  ]);
  assert(bytes.equals(await readFile(await download.path())));
  return replacement;
}

async function checkRemoval(cli, dir, replacement) {
  const small = join(dir, "temp.bin");
  await writeFile(small, Buffer.from([1, 2]));
  await cli("cp", small, ":assets/temp.bin");
  await assert.rejects(cli("rm", ":assets/temp.bin", "--revision", "2"), /Stale/);
  await cli("rm", ":assets/temp.bin", "--revision", "1");
  const dest = join(dir, "protected.txt");
  await writeFile(dest, "unchanged");
  await assert.rejects(cli("cp", ":assets/temp.bin", dest), /not found/i);
  assert.equal(await readFile(dest, "utf8"), "unchanged");
  const recreated = JSON.parse((await cli("cp", small, ":assets/temp.bin")).stdout);
  assert(recreated.revision > 1);
  await cli("rm", ":assets/temp.bin");
  assert.deepEqual(JSON.parse((await cli("call", "list_assets")).stdout), [replacement]);
}
