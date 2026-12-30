import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestHarness } from "wrangler";

const source = `import { DurableObject } from "cloudflare:workers";
export { useR2 } from "../src/storage";
export class Album extends DurableObject {
  async fetch(request) {
    const bucket = this.env.BUCKET;
    if (!bucket) return new Response("No binding", { status: 503 });
    const kv = this.ctx.storage.kv;
    if (request.method === "PUT") {
      const saved = await bucket.put("photos/photo", request.body);
      kv.put("photo", saved.key);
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
  assert.deepEqual(await photo(), [503, "No binding"]);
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
    const configPath = join(directory, "wrangler.jsonc");
    const config = JSON.parse(await readFile(configPath, "utf8"));
    assert.deepEqual(config.r2_buckets, [{ binding: "BUCKET" }]);
    const worker = createTestHarness({ workers: [{ configPath }] });
    try {
      await worker.listen();
      assert.equal((await worker.fetch("/api/photo")).status, 404);
      const saved = await worker.fetch("/api/photo", { method: "PUT", body: "workerd" });
      assert.equal(await saved.text(), "workerd");
      assert.equal(await (await worker.fetch("/api/photo")).text(), "workerd");
    } finally {
      await worker.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  assert.deepEqual(await photo(), [200, local]);
}
