import { expect, test } from "vitest";
import { OpfsBucket } from "../../backends/opfs-bucket";
import { checkBucket } from "../bucket";

const bucketTest = test.extend<{ directory: FileSystemDirectoryHandle }>({
  directory: async ({}, use) => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle(crypto.randomUUID(), { create: true });
    try {
      await use(directory);
    } finally {
      await root.removeEntry(directory.name, { recursive: true });
    }
  },
});

bucketTest("OPFS object storage", ({ directory }) => checkBucket(new OpfsBucket(directory)));

bucketTest("a racing replacement cannot tear an in-flight read", async ({ directory }) => {
  const reader = new OpfsBucket(directory);
  const writer = new OpfsBucket(directory);
  const old = new Uint8Array(4 * 1024 * 1024);
  await writer.put("photo", old);
  const [snapshot] = await Promise.all([reader.get("photo"), writer.put("photo", "next")]);
  const blob = await snapshot?.blob();
  expect([old.length, 4]).toContain(blob?.size);
  expect(await (await reader.get("photo"))?.text()).toBe("next");
});

bucketTest("readers never see a partial upload", async ({ directory }) => {
  const writer = new OpfsBucket(directory);
  const reader = new OpfsBucket(directory);
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const stream = writable.getWriter();
  const pending = writer.put("new", readable);
  await stream.write(new Uint8Array([42]));
  const visible = await reader.head("new");
  await stream.abort(new Error("lost connection"));
  await expect(pending).rejects.toThrow("lost connection");
  expect(visible).toBeNull();
  expect(await reader.get("new")).toBeNull();
});

bucketTest(
  "exclusive reopen recovers an interrupted write without deleting real keys",
  async ({ directory }) => {
    const bucket = new OpfsBucket(directory);
    await bucket.put("$photo", "saved");
    // A worker died after staging but before the rename.
    const staging = "$" + crypto.randomUUID();
    await directory.getFileHandle(staging, { create: true });
    const reopened = await OpfsBucket.openExclusive(directory);
    expect(await (await reopened.get("$photo"))?.text()).toBe("saved");
    await expect(directory.getFileHandle(staging)).rejects.toMatchObject({ name: "NotFoundError" });
  },
);

bucketTest(
  "unsupported conditions and OPFS commands cannot replace an object",
  async ({ directory }) => {
    const bucket = new OpfsBucket(directory);
    await bucket.put("a", "original");
    // Authored JavaScript can pass values outside the TypeScript contract.
    // @ts-expect-error Conditional writes are not supported.
    await expect(bucket.put("a", "wrong", { onlyIf: { etagMatches: "no" } })).rejects.toThrow();
    const commands = new ReadableStream({
      start(controller) {
        controller.enqueue({ type: "write", data: "wrong" });
        controller.close();
      },
    });
    await expect(bucket.put("a", commands)).rejects.toThrow();
    expect(await (await bucket.get("a"))?.text()).toBe("original");
  },
);
