import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestHarness } from "wrangler";
import { AgentClient } from "agents/client";
import { testPublisher } from "./publisher.mjs";

const source = `import { Agent, callable } from "agents";
export { useR2 } from "../src/storage";
export class Album extends Agent {
  initialState = { revision: 0 };
  validateStateChange(next, source) {
    if (source !== "server") throw new Error("Server writes only");
  }
  @callable()
  revision() { return this.state.revision; }
  async onRequest(request) {
    const bucket = this.env.BUCKET;
    if (!bucket) return Response.json([...this.getCallableMethods().keys()]);
    const kv = this.ctx.storage.kv;
    if (request.method === "PUT") {
      const saved = await bucket.put("photos/photo", request.body);
      kv.put("photo", saved.key);
      this.setState({ revision: (this.state.revision ?? 0) + 1 });
    }
    const key = kv.get("photo");
    const photo = key && await bucket.get(key);
    if (!photo) return new Response(null, { status: 404 });
    const bytes = await photo.arrayBuffer();
    kv.put("read", bytes.byteLength);
    return new Response(bytes);
  }
}`;

export async function testBucket(page, home, bash, extractStoreZip) {
  async function open(project) {
    await page.goto(new URL(`?project=${project}&advanced`, home).href);
    await page.locator("#publish:enabled").waitFor();
  }
  const install = async (useR2) => {
    const result = await bash(`cat > server/agent.ts <<'END'
${source}
END
echo 'export const useR2 = ${useR2};' > src/storage.ts
echo 'export function App() { return <p>Album</p> }' > src/App.tsx`);
    assert.equal(result.exitCode, 0, result.stderr);
    await page.frameLocator("#preview").getByText("Album").waitFor();
  };
  const photo = (body) =>
    page
      .frameLocator("#preview")
      .locator("body")
      .evaluate(async (_, text) => {
        const response = await fetch("/api/photo", text ? { method: "PUT", body: text } : {});
        return [response.status, await response.text()];
      }, body);

  await open("album");
  await install(false);
  // The preview and publisher compile different module formats. Both must
  // register the decorated method with the SDK, even without a bucket.
  assert.deepEqual(await photo(), [200, '["revision"]']);
  await testPublisher(page, async (worker, url) => {
    assert.deepEqual(await (await worker.dispatchFetch(url + "/api/photo")).json(), ["revision"]);
  });
  // The server re-exports a shared flag. Only the imported file changes.
  await bash("echo 'export const useR2 = true;' > src/storage.ts");
  const local = crypto.randomUUID();
  assert.deepEqual(await photo(local), [200, local]);
  await open("other-album");
  await install(true);
  assert.deepEqual(await photo(), [404, ""]);
  await open("album");
  assert.deepEqual(await photo(), [200, local]);

  await page.locator("#publish").click();
  assert.match(await page.locator("#deployStatus").innerText(), /R2.*Export/);
  assert.ok(await page.locator("#authorize").isHidden());
  await page.locator("#deployment").getByRole("button", { name: "Close" }).click();

  const download = page.waitForEvent("download");
  await page.locator("#export").click();
  const zip = await readFile(await (await download).path());
  assert.ok(!zip.includes(local), "Local bucket contents must stay on the device");
  const directory = await mkdtemp(join(tmpdir(), "studio-bucket-"));
  try {
    await extractStoreZip(zip, directory);
    await symlink(
      fileURLToPath(new URL("../node_modules", import.meta.url)),
      join(directory, "node_modules"),
    );
    const configPath = join(directory, "wrangler.jsonc");
    const config = JSON.parse(await readFile(configPath, "utf8"));
    assert.deepEqual(config.r2_buckets, [{ binding: "BUCKET" }]);
    const worker = createTestHarness({ workers: [{ configPath }] });
    try {
      const { url } = await worker.listen();
      assert.equal((await worker.fetch("/api/photo")).status, 404);
      const changed = Promise.withResolvers();
      const client = new AgentClient({
        host: url.host,
        protocol: "ws",
        agent: "Album",
        name: "default",
        basePath: "api/photo",
        onStateUpdate(state) {
          if (state.revision === 1) changed.resolve();
        },
      });
      try {
        const signal = AbortSignal.timeout(15000);
        await once(client, "open", { signal });
        assert.equal(await client.call("revision"), 0);
        const saved = await worker.fetch("/api/photo", { method: "PUT", body: "workerd" });
        assert.equal(await saved.text(), "workerd");
        await Promise.race([
          changed.promise,
          once(signal, "abort").then(() => signal.throwIfAborted()),
        ]);
        assert.equal(await client.call("revision"), 1);
        assert.equal(await (await worker.fetch("/api/photo")).text(), "workerd");
      } finally {
        client.close();
      }
    } finally {
      await worker.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  assert.deepEqual(await photo(), [200, local]);
}
