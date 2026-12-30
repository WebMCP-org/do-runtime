import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Point a fresh, exclusive project at Studio's actual Worker and SQLite storage.
async function open(page, project = "asset-test", setup = null) {
  const boot = async ({ project, setup }) => {
    const { newMessagePortRpcSession, RpcTarget } =
      await import("/node_modules/capnweb/dist/index.js");
    const { default: Host } = await import("/src/worker/host.worker.ts?worker");
    const { AssetStore } = await import("/src/assets.ts");
    const worker = new Host({ name: project });
    const { port1, port2 } = new MessageChannel();
    worker.postMessage({ port: port2, setup }, [port2]);
    class Page extends RpcTarget {
      log() {}
    }
    const workspace = newMessagePortRpcSession(port1, new Page());
    await workspace.ready();
    window.requestText = async (method, path, body) => {
      const response = await workspace.request({
        url: "http://workspace.invalid" + path,
        method,
        headers: [],
        body: body && new TextEncoder().encode(body),
      });
      const text = new TextDecoder().decode(response.body);
      if (response.status >= 400) throw new Error(text);
      return text;
    };
    window.assets = new AssetStore(project, requestText);
    return true;
  };
  await page.waitForFunction(boot, { project, setup }, { timeout: 30_000 });
}

async function testUpgrade(page, home) {
  const project = "asset-upgrade";
  const path = "/assets/model.bin";
  const type = "application/octet-stream";
  const first = { path, size: 3, type, operation: randomUUID(), base: 0, revision: 1 };
  const active = { ...first, operation: randomUUID(), base: 1, revision: 2 };
  const hidden = { ...first, path: "/assets/deleted.bin", operation: randomUUID() };
  const removed = { ...hidden, operation: randomUUID(), revision: 2 };
  const history = [first, active, hidden, removed];
  const rows = history.map((a) => [
    a.path,
    a.size,
    a.type,
    a.operation,
    a.base,
    a.revision,
    Number(a === active),
  ]);
  const url = new URL("/scripts/fixtures/legacy-uploads.ts", home).href;
  async function legacy(setup) {
    // Disabling routing mid-import can strand parallel requests in Chromium.
    const module = "**/src/worker/workspace.ts*";
    await page.route(module, (route) => route.continue({ url }));
    await open(page, project, setup);
    await page.unroute(module);
  }
  await legacy(JSON.stringify(rows));
  assert.deepEqual(await page.evaluate(() => assets.list()), [active]);
  await page.evaluate(
    async ({ project, operation }) => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle(".rook-assets-" + project, { create: true });
      const file = await dir.getFileHandle(operation, { create: true });
      const writer = await file.createWritable();
      await writer.write("old");
      await writer.close();
    },
    { project, operation: active.operation },
  );
  await page.reload();
  await open(page, project);
  assert.deepEqual(await page.evaluate(() => assets.list()), [active]);
  await assert.rejects(
    page.evaluate((id) => requestText("DELETE", "/assets?operation=" + id), first.operation),
    /Stale asset revision/,
  );
  assert.equal(
    await page.evaluate(async (asset) => (await assets.read(asset)).text(), active),
    "old",
  );
  assert.equal(
    await page.evaluate(() => requestText("GET", "/file?path=/src/App.tsx")),
    "legacy source",
  );
  await page.evaluate(
    (a) => assets.remove(a.path, a.revision, new AbortController().signal),
    active,
  );
  const next = await page.evaluate((path) => {
    const input = { path, size: 3, operation: crypto.randomUUID(), revision: 0 };
    return assets.write(input, new Blob(["new"]).stream());
  }, removed.path);
  assert.equal(next.revision, 3);
  assert.equal(next.base, 0);
  // A cached older host must fail before it can sweep files using an empty index.
  await page.reload();
  await legacy();
  await assert.rejects(
    page.evaluate(() => assets.list()),
    /no such column/,
  );
  await page.reload();
  await open(page, project);
  assert.deepEqual(await page.evaluate(() => assets.list()), [next]);
  assert.equal(
    await page.evaluate(async (asset) => (await assets.read(asset)).text(), next),
    "new",
  );
  for (const asset of history) {
    assert.deepEqual(await page.evaluate((id) => assets.receipt(id), asset.operation), asset);
  }
}

export async function testAssets(browser, home) {
  const page = await browser.newPage();
  try {
    await page.goto(home);
    await testUpgrade(page, home);
    await open(page);
    for (const path of [
      "/assets/../a.glb",
      "/assets/a.svg",
      "/assets/a.html",
      "/assets//a.png",
      "/src/a.png",
    ])
      await assert.rejects(
        page.evaluate((path) => assets.stat(path), path),
        /asset/,
      );

    const path = "/assets/models/board.glb";
    await assert.rejects(
      page.evaluate((path) => {
        const request = { path, size: 0, revision: 0, operation: "bad-id" };
        return assets.write(request, new Blob().stream());
      }, path),
      /Invalid asset upload/,
    );

    // Never pass structured OPFS commands from a peer to the writable stream.
    await assert.rejects(
      page.evaluate((path) => {
        const request = { path, size: 1, revision: 0, operation: crypto.randomUUID() };
        const body = new ReadableStream({
          start(c) {
            c.enqueue({ type: "write", data: "text" });
            c.close();
          },
        });
        return assets.write(request, body);
      }, path),
      /Expected asset bytes/,
    );

    const saved = await page.evaluate((path) => {
      const bytes = new Uint8Array(12 * 1024 * 1024 + 1);
      bytes[bytes.length - 1] = 255;
      const request = { path, size: bytes.length, revision: 0, operation: crypto.randomUUID() };
      return assets.write(request, new Blob([bytes]).stream());
    }, path);
    await page.reload();
    await open(page);
    assert.deepEqual(await page.evaluate(() => assets.list()), [saved]);
    assert.deepEqual(await page.evaluate((id) => assets.receipt(id), saved.operation), saved);
    // Two paths cannot share one immutable upload receipt, even at the actor boundary.
    await assert.rejects(
      page.evaluate(({ operation, size }) => {
        const upload = { path: "/assets/new.bin", revision: 0, operation, size };
        return requestText("POST", "/assets", JSON.stringify(upload));
      }, saved),
      /Stale asset revision/,
    );

    // A competing writer loses, an open reader keeps its original immutable file.
    const result = await page.evaluate(async (asset) => {
      const file = await assets.read(asset);
      const { path, revision } = asset;
      const writes = ["left", "right"].map((text) => {
        const request = { path, revision, size: text.length, operation: crypto.randomUUID() };
        return assets.write(request, new Blob([text]).stream());
      });
      const statuses = (await Promise.allSettled(writes)).map((outcome) => outcome.status);
      const current = await assets.stat(path);
      const bytes = new Uint8Array(await file.slice(-1).arrayBuffer());
      return { statuses: statuses.sort(), snapshot: [file.type, file.size, bytes[0]], current };
    }, saved);
    assert.deepEqual(result.statuses, ["fulfilled", "rejected"]);
    assert.deepEqual(result.snapshot, ["model/gltf-binary", 12 * 1024 * 1024 + 1, 255]);
    assert.equal(result.current.revision, 2);

    // An operation replay, cancellation or short stream must leave the winner intact.
    const interrupted = await page.evaluate(async (current) => {
      const { path, size, revision } = current;
      const retry = { path, size, operation: current.operation, revision: revision - 1 };
      await assets.write(retry, new Blob(["X".repeat(size)]).stream());
      const next = { path, size: 8, revision, operation: crypto.randomUUID() };
      const controller = new AbortController();
      const { readable, writable } = new TransformStream();
      const writing = assets.write(next, readable, controller.signal);
      await writable.getWriter().write(new Uint8Array(4));
      const visible = await assets.stat(path);
      controller.abort();
      const status = await writing.then(
        () => "saved",
        (e) => e.name,
      );
      const short = await assets.write(next, new Blob(["half"]).stream()).then(
        () => true,
        () => false,
      );
      const contents = await (await assets.read(current)).text();
      return { status, short, visible, receipt: await assets.receipt(next.operation), contents };
    }, result.current);
    const { contents, ...state } = interrupted;
    assert.match(contents, /^(left|right)$/);
    assert.deepEqual(state, {
      status: "AbortError",
      short: false,
      visible: result.current,
      receipt: null,
    });
  } finally {
    await page.close();
  }
}
