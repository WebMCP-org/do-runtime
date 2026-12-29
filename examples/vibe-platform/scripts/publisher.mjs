import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";

// Exercise the real publishing Worker. Replace only the outbound Cloudflare
// API, then boot its actual multipart upload in a second workerd isolate.
export async function testPublisher(page, verify = verifyGuestbook, assets = {}) {
  const origin = new URL(page.url()).origin;
  const root = fileURLToPath(new URL("../.wrangler/publisher", import.meta.url));
  let upload,
    challenge,
    exchanges = 0,
    revoked = false;
  const sources = {};
  for (const name of await readdir(root)) {
    if (name === "index.js" || name.endsWith(".txt"))
      sources[name] = {
        type: name.endsWith(".js") ? "esm" : "text",
        contents: await readFile(root + "/" + name, "utf8"),
      };
  }
  async function cloudflare(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/oauth2/token") {
      exchanges++;
      const params = new URLSearchParams(await request.text());
      assert.equal(createHash("sha256").update(params.get("code_verifier")).digest("base64url"), challenge);
      return Response.json({ access_token: "test-token" });
    }
    if (pathname === "/oauth2/revoke") {
      revoked = true;
      return new Response(null);
    }
    assert.equal(request.headers.get("authorization"), "Bearer test-token");
    assert.match(
      pathname,
      /^\/client\/v4\/accounts\/test\/workers\/scripts\/fern-[a-f0-9]{32}(\/subdomain)?$/,
    );
    if (request.method === "PUT") upload = await request.formData();
    else assert.equal((await request.json()).enabled, true);
    return Response.json({ success: true });
  }
  const publisher = new Miniflare({
    workers: [
      {
        config: {
          name: "studio",
          compatibilityDate: "2026-08-20",
          manifest: { mainModule: "index.js", modules: sources },
          env: Object.fromEntries(
            ["ACCOUNT_ID", "CLIENT_ID", "SUBDOMAIN"].map((key) => [key, { type: "text", value: "test" }]),
          ),
        },
        dev: { outboundService: { type: "fetcher", handler: cloudflare } },
      },
    ],
  });
  try {
    await page.route("**/publish/config", (route) => route.fulfill({ json: { subdomain: "example" } }), {
      times: 1,
    });
    await page.locator("#publish").click();
    await page.locator("#authorize button").waitFor();
    if (Object.keys(assets).length) assert.match(await page.locator("#deployStatus").innerText(), /\/assets/);
    const digest = await page.locator("#authorize input").inputValue();
    const staging = await page.evaluate(() => sessionStorage.getItem("studio:deploy"));
    assert.ok(staging && staging.length < 128, "Only the reference to the approved build belongs in tab storage");
    const start = await publisher.dispatchFetch(origin + "/publish/start", {
      method: "POST",
      redirect: "manual",
      body: new URLSearchParams({ digest }),
      headers: { origin, "sec-fetch-dest": "document", "sec-fetch-user": "?1" },
    });
    assert.equal(start.status, 303);
    const params = new URL(start.headers.get("location")).searchParams;
    assert.equal(params.get("scope"), "workers-scripts.admin");
    assert.equal(params.get("code_challenge_method"), "S256");
    challenge = params.get("code_challenge");
    const cookie = start.headers.get("set-cookie").split(";")[0];
    // Open the real callback without navigating the editor away from its test.
    const opened = page.waitForEvent("popup");
    await page.evaluate(() => {
      window.open("about:blank");
    });
    const callback = await opened;
    try {
      const endpoint = origin + "/publish/callback";
      await callback.route(endpoint + "**", async (route) => {
        const html = await publisher.dispatchFetch(endpoint);
        await route.fulfill({ headers: Object.fromEntries(html.headers), body: await html.text() });
      });
      const finish = origin + "/publish/finish";
      const submit = (request, body) =>
        publisher.dispatchFetch(finish, {
          method: "POST",
          headers: { origin, cookie, "content-type": request.headers()["content-type"] },
          body,
        });
      await callback.route(finish, async (route) => {
        const request = route.request();
        const response = await submit(request, request.postDataBuffer());
        await route.fulfill({
          status: response.status,
          contentType: "application/json",
          body: await response.text(),
        });
      });
      const submitted = callback.waitForResponse(finish);
      await callback.goto(endpoint + "?code=test&state=" + params.get("state"));
      const result = await submitted;
      assert.equal(result.status(), 200, await result.text());
      await callback.locator("#app").waitFor();
      assert.equal(await callback.evaluate((path) => caches.match(path).then(Boolean), staging), false);

      // Replay the same request with a single byte changed. The consent must
      // bind every asset as well as the code before we exchange any token.
      const request = result.request();
      const changed = request.postDataBuffer();
      const rejectChange = async (value) => {
        const position = changed.indexOf(value);
        assert.notEqual(position, -1);
        changed[position] ^= 1;
        assert.equal((await submit(request, changed)).status, 403);
        changed[position] ^= 1;
      };
      await rejectChange(params.get("state"));
      await rejectChange('"actor":');
      const sample = Object.values(assets).find((bytes) => bytes.length);
      if (sample) await rejectChange(sample);
      assert.equal(exchanges, 1);
    } finally {
      await callback.close();
      await page.locator("#deployment").getByRole("button", { name: "Close" }).click();
    }
    assert(revoked);
  } finally {
    await publisher.dispose();
  }

  const metadata = JSON.parse(upload.get("metadata"));
  const binding = metadata.bindings[0];
  assert.deepEqual(metadata.migrations.new_sqlite_classes, [binding.class_name]);
  const modules = {};
  for (const [path, file] of upload) {
    if (file.type === "application/octet-stream") {
      modules[path] = { type: "data", contents: new Uint8Array(await file.arrayBuffer()) };
    } else if (path !== "metadata")
      modules[path] = { type: file.type === "text/plain" ? "text" : "esm", contents: await file.text() };
  }
  const worker = new Miniflare({
    workers: [
      {
        config: {
          name: "fern",
          compatibilityDate: metadata.compatibility_date,
          compatibilityFlags: metadata.compatibility_flags,
          manifest: { mainModule: metadata.main_module, modules },
          env: { [binding.name]: { type: "durable-object", worker: "fern", exportName: binding.class_name } },
          exports: { [binding.class_name]: { type: "durable-object", storage: "sqlite" } },
        },
      },
    ],
  });
  try {
    for (const [path, expected] of Object.entries(assets)) {
      const resource = await worker.dispatchFetch("https://fern.example.org" + path);
      assert.equal(resource.status, 200, path);
      assert.equal(resource.headers.get("x-content-type-options"), "nosniff");
      if (path.endsWith(".bin")) assert.equal(resource.headers.get("content-type"), "application/octet-stream");
      assert.deepEqual(new Uint8Array(await resource.arrayBuffer()), new Uint8Array(expected));
    }
    await verify(worker, "https://fern.example.org");
  } finally {
    await worker.dispose();
  }
}

async function verifyGuestbook(worker, url) {
  const app = await (await worker.dispatchFetch(url + "/app.js")).text();
  assert.match(app, /A fern from WebMCP/);
  assert.match(app, /--color-orchid/);
  const api = url + "/api/visits";
  const response = await worker.dispatchFetch(api, { method: "POST", body: "{}" });
  assert.equal(response.status, 200);
  const state = await (await worker.dispatchFetch(api)).json();
  assert.equal(state.fromTool, true);
  assert.equal(state.visits, 1);
}
