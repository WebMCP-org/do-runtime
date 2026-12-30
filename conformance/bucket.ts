import { expect } from "vitest";
import type { ObjectBucket } from "../backends/opfs-bucket";

// The same calls run against the Workers R2 binding and an actual OPFS directory.
export async function checkBucket(bucket: ObjectBucket) {
  const key = "photos/team.png";
  expect(await bucket.get(key)).toBeNull();
  const saved = await bucket.put(key, new Blob([new Uint8Array([0, 255, 42])]));
  expect([saved.key, saved.size]).toEqual([key, 3]);
  expect((await bucket.head(key))?.size).toBe(3);
  const object = await bucket.get(key);
  expect(object?.key).toBe(key);
  expect(await new Response(object?.body).arrayBuffer()).toEqual(
    new Uint8Array([0, 255, 42]).buffer,
  );
  const original = await bucket.get(key);
  await bucket.put(key, "replacement");
  expect(await original?.arrayBuffer()).toEqual(new Uint8Array([0, 255, 42]).buffer);
  expect(await (await bucket.get(key))?.text()).toBe("replacement");
  await bucket.delete(key);
  await bucket.delete(key);
  expect(await bucket.head(key)).toBeNull();

  // A slash is part of an opaque key. Escapes, prefixes and staging files
  // must not collide, and a cursor must still work after deleting its key.
  for (const name of ["a/b", "a%2Fb", "a/雪", "a/../b"]) await bucket.put(name, name);
  const first = await bucket.list({ prefix: "a/", limit: 2 });
  expect(first.objects.map((o) => o.key)).toEqual(["a/../b", "a/b"]);
  if (!first.truncated) throw new Error("Expected a second page");
  await bucket.delete("a/b");
  const next = await bucket.list({ prefix: "a/", cursor: first.cursor });
  expect(next.objects.map((o) => [o.key, o.size])).toEqual([["a/雪", 5]]);
  expect(next.truncated).toBe(false);
  expect(await (await bucket.get("a%2Fb"))?.text()).toBe("a%2Fb");
}
