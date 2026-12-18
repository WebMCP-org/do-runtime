import { expect, it } from "vitest";
import { tryCurrentIoContext } from "../../../../../../src/io/io-context";
import { lifecycleContainer } from "./lifecycle-container";
import { FacetDriveObject } from "./lifecycle-facet-drive.actor";

async function startFixture(delay?: Promise<void>) {
  const sending = Promise.withResolvers<void>();
  const root = await lifecycleContainer("lifecycle-facet-drive");
  const facet = await lifecycleContainer("lifecycle-facet-drive", {
    depth: 1,
    id: 1,
    tree: root.facetTree
  });
  const unreachable = () => {
    throw new Error("unexpected route");
  };
  const child = { key: "child", data: "child" };
  const parent = root.entry(
    await root.start(
      (ctx, env) =>
        new FacetDriveObject(ctx, env, {
          source: undefined,
          toRoot: unreachable,
          to: (target, message): Promise<unknown> => {
            expect(target).toEqual(child);
            return facet.resolveLoopback<Promise<unknown>>(
              unreachable,
              async () => {
                const reply = await stub.route(message);
                if (delay) await delay;
                return reply;
              },
              root
            );
          }
        })
    )
  );
  const instance = await facet.start(
    (ctx, env) =>
      new FacetDriveObject(ctx, env, {
        source: child,
        toRoot: (message) => {
          sending.resolve();
          return root.resolveLoopback<Promise<unknown>>(
            unreachable,
            () => parent.route(message),
            facet
          );
        },
        to: unreachable
      })
  );
  const stub = facet.entry(instance);
  await parent.startLifecycle();
  await stub.startLifecycle();
  return { root, facet, stub, parent, instance, sending: sending.promise };
}

it("holds a facet wake report behind its output lock", async () => {
  const { facet, stub, parent, sending } = await startFixture();
  // Local SQLite commits synchronously. Hold the same gate as a pending
  // commit, and wait for Lifecycle to attempt the RPC without a sync().
  const flush = Promise.withResolvers<void>();
  await facet.run(() => {
    void tryCurrentIoContext()!.lockOutputWhile(flush.promise);
  });
  const time = Date.now() + 60_000;
  const push = stub.moveWake(time);
  try {
    await sending;
    expect((await parent.rootState()).alarm).toBeNull();
  } finally {
    flush.resolve();
  }
  await push;
  expect((await parent.rootState()).alarm).toBe(time);
});

async function driveFixture(delay?: Promise<void>) {
  const { root, facet, stub, parent, instance } = await startFixture(delay);
  const next = Date.now() + 60_000;
  await stub.queueJobs(next);
  const { alarm } = await parent.rootState();
  expect(alarm).not.toBeNull();
  expect(alarm!).toBeLessThan(next);
  // The queue clamps an overdue child wake to the next tick. This fixture
  // delivers manually, so honor that deadline just as the scheduler does.
  await expect
    .poll(() => Date.now(), { interval: 1 })
    .toBeGreaterThanOrEqual(alarm!);
  return { root, facet, stub, parent, instance, next, alarm: alarm! };
}

it("drives a facet from its root and clears its attempt after detached work settles", async () => {
  const { root, facet, stub, parent, instance, next, alarm } =
    await driveFixture();
  expect((await root.deliverAlarm(alarm, 0)).outcome).toBe("ok");

  expect(await parent.rootState()).toEqual({ drives: undefined, alarm: next });
  expect(await stub.report()).toEqual({
    tracked: true,
    unsettled: 1,
    jobs: ["future"]
  });

  // Resolve outside both actors. The detached settle must reacquire the
  // facet's own lock to clear the durable count after the drive has returned.
  await expect.poll(() => root.hasCurrent() || facet.hasCurrent()).toBe(false);
  instance.handoff.resolve();
  await instance.handoff.promise;
  await expect
    .poll(async () => (await stub.report()).unsettled)
    .toBeUndefined();
});

it("keeps a newer wake when a facet replies after the drive budget", async () => {
  const delayed = Promise.withResolvers<void>();
  const { root, stub, parent, instance, next, alarm } = await driveFixture(
    delayed.promise
  );
  try {
    // Hold the reply past the five-second budget, after the child stamped
    // its next wake. A fresh report must win even if the older reply arrives.
    expect((await root.deliverAlarm(alarm, 0)).outcome).toBe("ok");
    const recheck = await parent.rootState();
    expect(recheck.drives).toMatchObject({ count: 1 });
    expect(recheck.alarm).toBeLessThan(next);
    const earlier = next - 10_000;
    await stub.moveWake(earlier);
    expect((await parent.rootState()).alarm).toBe(earlier);
    delayed.resolve();
    await expect
      .poll(() => parent.rootState())
      .toEqual({ drives: undefined, alarm: earlier });
  } finally {
    delayed.resolve();
    instance.handoff.resolve();
  }
}, 15_000);
