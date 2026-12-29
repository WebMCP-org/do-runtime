import assert from "node:assert/strict";

// Point a fresh, exclusive project at Studio's actual Worker and SQLite storage.
async function open(page) {
  await page.evaluate(async () => {
    const { newMessagePortRpcSession, RpcTarget } =
      await import("/node_modules/capnweb/dist/index.js");
    const { default: Host } = await import("/src/worker/host.worker.ts?worker");
    const { AssetStore } = await import("/src/assets.ts");
    const project = "asset-test";
    const worker = new Host({ name: project });
    const { port1, port2 } = new MessageChannel();
    worker.postMessage({ port: port2, setup: null }, [port2]);
    class Page extends RpcTarget {
      log() {}
    }
    const workspace = newMessagePortRpcSession(port1, new Page());
    await workspace.ready();
    window.assets = new AssetStore(project, async (method, path, body) => {
      const response = await workspace.request({
        url: "http://workspace.invalid" + path,
        method,
        headers: [],
        body: body && new TextEncoder().encode(body),
      });
      const text = new TextDecoder().decode(response.body);
      if (response.status >= 400) throw new Error(text);
      return text;
    });
  });
}

export async function testAssets(browser, home) {
  const page = await browser.newPage();
  try {
    await page.goto(home);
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
