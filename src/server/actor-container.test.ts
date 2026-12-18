/**
 * ← workerd `NO upstream test file` — `server.c++` has none.
 *
 * The unit lane's rule is that a module without an upstream test file takes its
 * coverage from conformance, and most of this one does: every observable facet
 * and gate behaviour is asserted against real workerd in `conformance/suite/`.
 * What is here is what conformance cannot reach — the limits, the tear-down
 * bookkeeping, `deleteAll()`'s cascade, and `clone()`, which has no oracle at
 * all because it has no upstream body.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, expectTypeOf, test, vi } from "vitest";
import { createNodeSqlProvider } from "../../backends/node-sqlite";
import { __gateAwait, __resumeAwait } from "../gate";
import { DurableObjectClass } from "../api/actor";
import { RpcTarget } from "../api/cloudflare-workers";
import { FACET_TREE_MAX_DEPTH } from "../api/actor-state";
import type { AlarmInvocationInfo } from "../api/global-scope";
import { markWebSocketUsed } from "../api/web-socket";
import type { Timer } from "../io/io-context";
import { CanceledError } from "../io/io-gate";
import type { SqlDatabase, SqlDatabaseProvider } from "../util/sqlite";
import { RUNTIME_STORAGE_VERSION } from "../util/sqlite-migrations";
import { AlarmScheduler } from "./alarm-scheduler";
import { FacetDeletionReceiptStore } from "./facet-deletion";
import type { ActorClassChannel } from "../io/io-channels";
import type { IsolateChannelFactory } from "../api/worker-loader";
import { FacetTreeIndex } from "./facet-tree-index";
import { readAfterForeignAwait, writeFromDetachedReactions } from "../fixtures/await-transform.actor";
import type {
  ActorContainer,
  ActorContainerOptions,
  ActorEntry,
  FacetHandle,
  FacetHost,
  FacetId,
  FacetStartRequest,
  FacetTree,
} from "./actor-container";
import {
  createActorContainer,
  newDatabaseIndexFile,
} from "./actor-container";

const UNIQUE_KEY = "actor-container-test";

/** Placement order is the host's business, so every assertion on a set of ids sorts first. */
const ascending = (a: number, b: number): number => a - b;

const timer: Timer = {
  now: () => Date.now(),
  afterDelay: (ms, signal) =>
    new Promise<void>((resolve) => {
      const handle = setTimeout(resolve, ms);
      signal?.addEventListener("abort", () => clearTimeout(handle));
    }),
};

/** Records everything the container asks of the placement substrate. */
class RecordingFacetHost implements FacetHost {
  readonly started: FacetStartRequest[] = [];
  readonly invoked: FacetId[] = [];
  readonly aborted: { id: FacetId; reason?: string }[] = [];
  readonly deleted: { id: FacetId; subtree: readonly FacetId[] }[] = [];
  readonly copied: { src: FacetId; dst: FacetId }[] = [];
  readonly breaks = new Map<FacetId, (exception: unknown) => void>();
  /**
   * Names whose NEXT placement fails, which is what a host that cannot open a
   * facet's storage does. Consumed on use, so a retry after a failure places for
   * real — which is the behaviour workerd was measured to have.
   */
  readonly failNextStart = new Set<string>();
  /**
   * The facets this host is RUNNING — the ones it has finished placing and has
   * not been told to tear down.
   *
   * The honest half of the fake, and the half `aborted` cannot be. A host can
   * only tear down a placement it has finished, so an `abort` that arrives while
   * one is still in flight removes nothing: it names an id the placement map has
   * no entry for yet. `aborted` records the call either way; this records the
   * effect, which is what "a running facet nobody holds" means.
   */
  readonly running = new Set<FacetId>();
  /**
   * Every placement event in the order the host saw it: `start:id` when it is
   * asked to place, `placed:id` when that placement lands, `abort:id` when it is
   * told to tear one down.
   *
   * The arrays above record WHAT was asked; this records WHEN, which for an
   * ordering contract is the only thing that can be asserted. `start:1
   * abort:1 placed:1` and `start:1 placed:1 abort:1` agree on every other
   * recorder and disagree on the only thing that matters.
   */
  readonly trace: string[] = [];
  /** What each `reenter` call's callback into the caller returned, unawaited. */
  readonly reentries: Promise<unknown>[] = [];
  /** Placements held open by `deferStart`, by name. */
  readonly #deferred = new Map<string, { begun: () => void; landing: Promise<void> }>();

  /**
   * Hold `name`'s next placement open. `begun` resolves when the host is asked
   * to place it, and `land` finishes the placement.
   *
   * A host whose `stub` is already resolved when `start` returns has no
   * placement window at all, so nothing that happens inside one is expressible
   * against it — which is why every earlier tear-down test passes without
   * noticing this. Placing costs a database open and a constructor, and this is
   * that turn. Consumed on use, like `failNextStart`.
   *
   * `begun` is what makes a test on the window deterministic rather than a race
   * against a microtask count: the window is open from there until `land`.
   */
  deferStart(name: string): { begun: Promise<void>; land: () => void } {
    const started = Promise.withResolvers<void>();
    const landing = Promise.withResolvers<void>();
    this.#deferred.set(name, { begun: started.resolve, landing: landing.promise });
    return { begun: started.promise, land: landing.resolve };
  }

  start(request: FacetStartRequest): FacetHandle {
    this.started.push(request);
    this.trace.push(`start:${request.id}`);
    const { promise, reject } = Promise.withResolvers<never>();
    void promise.catch(() => {});
    this.breaks.set(request.id, reject);
    if (this.failNextStart.delete(request.name)) {
      // The handle is real and the placement is not: `start` is synchronous, so this is the only
      // shape a host that fails asynchronously can have.
      const failed = Promise.reject<object>(
        new Error("SQLITE_CANTOPEN: unable to open database file"),
      );
      return { stub: failed, broken: promise };
    }
    const placed = {
      ping: () => {
        this.invoked.push(request.id);
        return Promise.resolve(`pong:${request.id}`);
      },
      /** Call back into the caller's `RpcTarget` and answer without waiting for it. */
      reenter: (target: { armThenThrow(at: number, mode: string): Promise<never> }, at: number, mode: string) => {
        const callback = target.armThenThrow(at, mode);
        callback.catch(() => {});
        this.reentries.push(callback);
        return Promise.resolve("reentered");
      },
    };
    const held = this.#deferred.get(request.name);
    this.#deferred.delete(request.name);
    held?.begun();
    const stub = held === undefined ? Promise.resolve(placed) : held.landing.then(() => placed);
    void stub.then(() => {
      this.trace.push(`placed:${request.id}`);
      this.running.add(request.id);
    });
    return { stub, broken: promise };
  }

  abort(id: FacetId, reason?: string): void {
    this.aborted.push(reason === undefined ? { id } : { id, reason });
    this.trace.push(`abort:${id}`);
    // No-op on an id whose placement has not landed, exactly as a real host's is.
    this.running.delete(id);
  }

  async deleteStorage(id: FacetId, subtree: readonly FacetId[]): Promise<void> {
    this.trace.push(`delete:${id}`);
    this.deleted.push({ id, subtree: [...subtree] });
  }

  async copyStorage(src: FacetId, dst: FacetId): Promise<void> {
    this.copied.push({ src, dst });
  }
}

const alarms = { scheduleRun: (): Promise<void> => Promise.resolve() };

function options(overrides: Partial<ActorContainerOptions> = {}): ActorContainerOptions {
  return {
    id: "actor",
    uniqueKey: UNIQUE_KEY,
    exports: {},
    env: {},
    ports: {
      sql: createNodeSqlProvider(),
      alarms,
      facets: new RecordingFacetHost(),
      timer,
    },
    ...overrides,
  };
}

/**
 * A provider that hands back the same database for a name twice, and records
 * which names were asked for. The default one mints a fresh `:memory:` database
 * per call, which is right for an isolated container and wrong for a test that
 * has to seed one before the container opens it.
 */
function sharedProvider(): { provider: SqlDatabaseProvider; opened: string[] } {
  const databases = new Map<string, Promise<SqlDatabase>>();
  const opened: string[] = [];
  const inner = createNodeSqlProvider();
  return {
    opened,
    provider: {
      open(name) {
        opened.push(name);
        let database = databases.get(name);
        if (database === undefined) {
          database = inner.open(name);
          databases.set(name, database);
        }
        return database;
      },
    },
  };
}

/** The root's tree, which a facet container must be handed to have facets of its own. */
function treeOf(container: ActorContainer): FacetTree {
  return container.facetTree;
}

/** A `ctx.exports` entry good enough for `facets.get`'s class switch. */
function actorClass(className: string): DurableObjectClass {
  const channel: ActorClassChannel = { className, requireAllowsTransfer: () => {} };
  return new DurableObjectClass(channel);
}

class Counter {
  constructor(
    readonly ctx: DurableObjectState,
    readonly env: unknown,
  ) {}

  async bump(): Promise<number> {
    const next = (((await this.ctx.storage.get<number>("n")) ?? 0) as number) + 1;
    await this.ctx.storage.put("n", next);
    return next;
  }

  facet(name: string, className = "Child"): unknown {
    return this.ctx.facets.get(name, () => ({ class: actorClass(className) }));
  }

  deleteFacet(name: string): void {
    this.ctx.facets.delete(name);
  }

  abortFacet(name: string): void {
    this.ctx.facets.abort(name, new Error("test abort"));
  }

  cloneFacet(src: string, dst: string): void {
    this.ctx.facets.clone(src, dst);
  }

  /** Both in one slice, so the tear-down lands while the placement is still in flight. */
  getThenDelete(name: string): void {
    this.facet(name);
    this.ctx.facets.delete(name);
  }

  getThenAbort(name: string): void {
    this.facet(name);
    this.ctx.facets.abort(name, new Error("test abort"));
  }

  wipe(): Promise<void> {
    return this.ctx.storage.deleteAll();
  }

  arm(at: number): Promise<void> {
    return this.ctx.storage.setAlarm(at);
  }

  armThenPing(at: number, name: string): Promise<unknown> {
    void this.ctx.storage.setAlarm(at);
    const child = this.ctx.facets.get(name, () => ({ class: actorClass("Child") })) as unknown as {
      ping(): Promise<string>;
    };
    return child.ping();
  }

  armThenThrow(at: number, mode: "sync" | "async"): Promise<never> {
    void this.ctx.storage.setAlarm(at);
    const error = new Error(`thrown ${mode}`);
    if (mode === "sync") throw error;
    return Promise.reject(error);
  }

  /** The facet calls back into a target whose method is `armThenThrow`, re-entering this actor. */
  reenterThroughFacet(name: string, at: number, mode: "sync" | "async"): Promise<unknown> {
    const ctx = this.ctx;
    const target = new (class extends RpcTarget {
      armThenThrow(armAt: number, throwMode: "sync" | "async"): Promise<never> {
        void ctx.storage.setAlarm(armAt);
        const error = new Error(`thrown ${throwMode}`);
        if (throwMode === "sync") throw error;
        return Promise.reject(error);
      }
    })();
    const child = this.ctx.facets.get(name, () => ({ class: actorClass("Child") })) as unknown as {
      reenter(target: RpcTarget, at: number, mode: string): Promise<string>;
    };
    return child.reenter(target, at, mode);
  }

  async alarm(info?: AlarmInvocationInfo): Promise<void> {
    const runs = (((await this.ctx.storage.get<number>("runs")) ?? 0) as number) + 1;
    await this.ctx.storage.put("runs", runs);
    this.alarmInfo.push(info);
  }

  /** What every `alarm()` invocation was handed, in order. */
  readonly alarmInfo: (AlarmInvocationInfo | undefined)[] = [];
}

/** No `alarm()` method, which is what `assertCanSetAlarm` refuses. */
class Alarmless {
  constructor(
    readonly ctx: DurableObjectState,
    armAt?: number,
  ) {
    // `assertCanSetAlarm`'s `Initializing` arm allows this even without a handler, which is the
    // only way an alarm can exist on a class that cannot answer it.
    if (armAt !== undefined) void ctx.storage.setAlarm(armAt);
  }

  arm(at: number): Promise<void> {
    return this.ctx.storage.setAlarm(at);
  }
}

/**
 * `facets.get` returns its stub before the startup callback has run — upstream
 * hands back an `ActorChannelImpl` over a promise for the same reason — so a
 * test that wants the placement to have happened has to call something on it.
 */
async function openFacet(stub: ActorEntry<Counter>, name: string): Promise<string> {
  const facet = (await stub.facet(name)) as { ping(): Promise<string> };
  return await facet.ping();
}

/**
 * One raw MessagePort hop — a macrotask the runtime does not own.
 *
 * Used where a test must land AFTER a slice's lock release. The release rides
 * `atCheckpointEnd`'s own MessageChannel, and port messages deliver in post
 * order (measured in `io-context.ts`'s checkpoint-end note), so a hop posted
 * after the slice's synchronous body ends is ordered behind its release. A
 * `setTimeout(0)` gets no such guarantee against a port — CI showed a timer
 * firing ahead of a pending release, which read as a lock that never drained.
 */
function portHop(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      port2.close();
      resolve();
    };
    port2.postMessage(0);
  });
}

async function counterContainer(
  overrides: Partial<ActorContainerOptions> = {},
): Promise<{ container: ActorContainer; instance: Counter; stub: ActorEntry<Counter> }> {
  const container = await createActorContainer(options(overrides));
  const instance = await container.start((ctx, env) => new Counter(ctx, env));
  return { container, instance, stub: container.entry(instance) };
}

// =======================================================================================

describe("newDatabaseIndexFile", () => {
  test("refuses an incompatible present table without changing it", async () => {
    const db = await createNodeSqlProvider().open("facets");
    db.exec("CREATE TABLE _cf_FACET_INDEX (sentinel INTEGER)", []);
    const before = db.exec(
      "SELECT sql FROM sqlite_master WHERE name = '_cf_FACET_INDEX'",
      [],
    ).rawRows;

    expect(() => newDatabaseIndexFile(db)).toThrow("Incompatible @mcp-b/do-runtime storage schema");
    expect(
      db.exec("SELECT sql FROM sqlite_master WHERE name = '_cf_FACET_INDEX'", []).rawRows,
    ).toEqual(before);
  });

  test("is a kj::File as far as FacetTreeIndex can tell", async () => {
    const file = newDatabaseIndexFile(await createNodeSqlProvider().open("facets"));
    expect(file.readAllBytes()).toEqual(new Uint8Array(0));

    file.write(0, new Uint8Array([1, 2, 3]));
    expect(file.readAllBytes()).toEqual(new Uint8Array([1, 2, 3]));

    // kj's file grows on a write past the end and zero-fills the gap.
    file.write(5, new Uint8Array([9]));
    expect(file.readAllBytes()).toEqual(new Uint8Array([1, 2, 3, 0, 0, 9]));

    file.truncate(2);
    expect(file.readAllBytes()).toEqual(new Uint8Array([1, 2]));

    // Truncating upward zero-extends, which is what the corrupted-tail path never does but
    // `kj::File::truncate` is specified to.
    file.truncate(4);
    expect(file.readAllBytes()).toEqual(new Uint8Array([1, 2, 0, 0]));

    file.datasync();
    expect(file.readAllBytes()).toEqual(new Uint8Array([1, 2, 0, 0]));
  });

  test("an index over it survives being reopened", async () => {
    const db = await createNodeSqlProvider().open("facets");
    const first = new FacetTreeIndex(newDatabaseIndexFile(db));
    expect(first.getId(0, "a")).toBe(1);
    expect(first.getId(0, "b")).toBe(2);

    // The whole reason the index is not a table in the actor's own database: it has to outlive
    // the session that wrote it, and `deleteAll()` resets that one.
    const second = new FacetTreeIndex(newDatabaseIndexFile(db));
    expect(second.getId(0, "b")).toBe(2);
    expect(second.getId(0, "c")).toBe(3);
  });
});

describe("createActorContainer", () => {
  test.each(["root", "facets"])(
    "closes what it opened when %s was written by a newer release",
    async (name) => {
      const directory = mkdtempSync(join(tmpdir(), "do-runtime-container-"));
      try {
        const sql = createNodeSqlProvider({ directory });
        const seeded = await sql.open(name);
        seeded.exec(`PRAGMA user_version = ${RUNTIME_STORAGE_VERSION + 1}`, []);
        seeded.close();
        await expect(
          createActorContainer(options({ ports: { ...options().ports, sql } })),
        ).rejects.toThrow("written by a newer @mcp-b/do-runtime");
        // `exportSnapshot` refuses while any database handle is still open.
        await expect(sql.exportSnapshot()).resolves.toBeDefined();
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );

  test("construction failure closes both databases and preserves the original error when cleanup throws", async () => {
    const provider = createNodeSqlProvider();
    const closed: string[] = [];
    const cleanupFailure = new Error("facet close failed");
    const sql: SqlDatabaseProvider = {
      async open(name) {
        const database = await provider.open(name);
        if (name === "facets") database.exec(`PRAGMA user_version = ${RUNTIME_STORAGE_VERSION + 1}`, []);
        const close = database.close.bind(database);
        vi.spyOn(database, "close").mockImplementation(() => {
          close();
          closed.push(name);
          if (name === "facets") throw cleanupFailure;
        });
        return database;
      },
    };
    let failure: unknown;
    try {
      await createActorContainer(options({ ports: { ...options().ports, sql } }));
    } catch (error) {
      failure = error;
    }
    expect(closed).toEqual(["facets", "root"]);
    expect(failure).toBeInstanceOf(SuppressedError);
    if (!(failure instanceof SuppressedError)) throw new Error("missing construction failure");
    expect(failure.error).toBe(cleanupFailure);
    expect(failure.suppressed.message).toContain("written by a newer @mcp-b/do-runtime");
  });

  test("hands a persisted alarm to AlarmOutlet.reconcile once, before the actor starts", async () => {
    const { provider } = sharedProvider();
    const reconcile = vi.fn();
    const ports = { ...options().ports, sql: provider, alarms: { ...alarms, reconcile } };
    const first = await createActorContainer(options({ ports }));
    expect(reconcile).not.toHaveBeenCalled();
    const counter = await first.start((ctx, env) => new Counter(ctx, env));
    const scheduled = Date.now() + 60_000;
    await first.entry(counter).arm(scheduled);
    await first.waitOutputLocks();

    const second = await createActorContainer(options({ ports }));
    expect(reconcile).toHaveBeenCalledExactlyOnceWith(scheduled);
    await second.start((ctx, env) => new Counter(ctx, env));
    expect(reconcile).toHaveBeenCalledOnce();
  });

  test("a rejecting AlarmOutlet.reconcile fails creation and closes what it opened", async () => {
    const directory = mkdtempSync(join(tmpdir(), "do-runtime-container-"));
    try {
      const seeding = createNodeSqlProvider({ directory });
      const { container, stub } = await counterContainer({
        ports: { ...options().ports, sql: seeding },
      });
      await stub.arm(Date.now() + 60_000);
      await container.waitOutputLocks();
      seeding.close();

      const sql = createNodeSqlProvider({ directory });
      const refused = new Error("the alarm scheduler is unreachable");
      const reconcile = (): Promise<void> => Promise.reject(refused);
      await expect(
        createActorContainer(
          options({ ports: { ...options().ports, sql, alarms: { ...alarms, reconcile } } }),
        ),
      ).rejects.toBe(refused);
      // `exportSnapshot` refuses while any database handle is still open.
      await expect(sql.exportSnapshot()).resolves.toBeDefined();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe("the composition", () => {
  test.each([
    { outcome: "success", fails: false, failure: undefined },
    { outcome: "Error", fails: true, failure: new Error("constructor failed") },
    { outcome: "undefined", fails: true, failure: undefined },
    { outcome: "null", fails: true, failure: null },
  ])("constructor WebSocket writes require successful initialization: $outcome", async ({
    fails, failure,
  }) => {
    const original = await createActorContainer(options());
    const retained = await original.start((ctx) => {
      const pair = new original.globals.WebSocketPair();
      ctx.acceptWebSocket(pair[1]);
      return {
        server: pair[1],
        client: pair[0],
      };
    });
    const messages: unknown[] = [];
    const client = retained.client;
    markWebSocketUsed(client);
    client.accept();
    client.addEventListener("message", (event) => messages.push(event.data));

    const container = await createActorContainer(
      options({ webSockets: [{ socket: retained.server }] }),
    );
    const started = container.start((ctx) => {
      ctx.getWebSockets()[0]!.send("from constructor");
      if (fails) throw failure;
      return {};
    });
    if (fails) await expect(started).rejects.toBe(failure);
    else await started;

    await portHop();
    expect(messages).toEqual(fails ? [] : ["from constructor"]);
    if (fails) await expect(container.onBroken).rejects.toBe(failure);
  });

  test("a promised factory result becomes the running actor instance", async () => {
    const scheduled = 1_000;
    const configuration = options();
    const container = await createActorContainer({
      ...configuration,
      // A wall-clock deadline can pass before admission; setAlarm then clamps it.
      ports: { ...configuration.ports, timer: { ...timer, now: () => scheduled } },
    });
    const instance = await container.start(async (ctx, env) => {
      await Promise.resolve();
      return new Counter(ctx, env);
    });
    await container.entry(instance).arm(scheduled);
    expect(await container.deliverAlarm(scheduled, 0)).toMatchObject({ outcome: "ok" });
    expect(instance.alarmInfo).toHaveLength(1);
  });

  test("entry types every method call as an asynchronous event", async () => {
    const container = await createActorContainer(options());
    const entry = container.entry({
      label: "counter",
      increment(value: number): number {
        return value + 1;
      },
    });

    expectTypeOf(entry.increment).returns.toEqualTypeOf<Promise<number>>();
    expectTypeOf(entry.label).toEqualTypeOf<string>();
    expect(await entry.increment(1)).toBe(2);
  });

  test("entry and run signals cancel queued admission without breaking the actor", async () => {
    const { container } = await counterContainer();
    await portHop();

    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const holding = container.run(() =>
      container.state.blockConcurrencyWhile(async () => {
        started.resolve();
        await release.promise;
      }),
    );
    await started.promise;

    const controller = new AbortController();
    const runBody = vi.fn(() => "run");
    const entryBody = vi.fn(() => "entry");
    const queuedRun = container.run(runBody, controller.signal);
    const queuedEntry = container.entry({ call: entryBody }, controller.signal).call();
    controller.abort();

    await expect(queuedRun).rejects.toBeInstanceOf(CanceledError);
    await expect(queuedEntry).rejects.toBeInstanceOf(CanceledError);
    expect(runBody).not.toHaveBeenCalled();
    expect(entryBody).not.toHaveBeenCalled();

    release.resolve();
    await holding;
    await expect(container.run(() => "still alive")).resolves.toBe("still alive");
  });

  test("isCurrentSlice identifies this container's synchronous body only", async () => {
    const first = await counterContainer();
    const second = await counterContainer();

    expect(first.container.isCurrentSlice()).toBe(false);
    const afterAwait = await first.container.run(async () => {
      expect(first.container.isCurrentSlice()).toBe(true);
      expect(second.container.isCurrentSlice()).toBe(false);
      await Promise.resolve();
      return first.container.isCurrentSlice();
    });
    expect(afterAwait).toBe(false);
    expect(first.container.isCurrentSlice()).toBe(false);
  });

  test("hasCurrent spans the checkpoint the slice's lock drains", async () => {
    // A checkpoint ends at the next macrotask; a port hop posted after the
    // slice ended is ordered behind its release, so awaiting one is how a test
    // stands outside every drained lock.
    const checkpointEnd = portHop;
    const first = await counterContainer();
    const second = await counterContainer();

    // No macrotask has passed since `start()`'s gated slice, so the boot lock
    // is still draining here — which is the whole claim.
    expect(first.container.hasCurrent()).toBe(true);
    await checkpointEnd();
    expect(first.container.hasCurrent()).toBe(false);

    const afterAwait = await first.container.run(async () => {
      expect(first.container.hasCurrent()).toBe(true);
      expect(second.container.hasCurrent()).toBe(false);
      await Promise.resolve();
      // The synchronous body has returned, so the slice is gone — but the lock
      // drains the whole microtask checkpoint, and this is the window where a
      // host stub still has a caller to route through `awaitIo`.
      expect(first.container.isCurrentSlice()).toBe(false);
      return first.container.hasCurrent();
    });
    expect(afterAwait).toBe(true);
    await checkpointEnd();
    expect(first.container.hasCurrent()).toBe(false);
  });

  test("resolveLoopback preserves direct call return types", async () => {
    const { container } = await counterContainer();

    const syncResult = container.resolveLoopback(() => 1, () => Promise.resolve(1));
    expectTypeOf(syncResult).toEqualTypeOf<number | Promise<number>>();
    const asyncResult = container.resolveLoopback(
      async () => 1,
      () => Promise.resolve(1),
    );
    expectTypeOf(asyncResult).toEqualTypeOf<Promise<number>>();
  });

  test("resolveLoopback invokes direct only for an exact self-call", async () => {
    const actor = await counterContainer();
    await portHop();

    const direct = vi.fn(() => "direct");
    const entered = actor.container.entry({ call: () => "entered" });
    const enter = vi.fn(() => entered.call());

    await expect(
      actor.container.run(() => actor.container.resolveLoopback(direct, enter)),
    ).resolves.toBe("direct");
    await portHop();
    await expect(actor.container.resolveLoopback(direct, enter)).resolves.toBe("entered");

    expect(direct).toHaveBeenCalledOnce();
    expect(enter).toHaveBeenCalledOnce();
  });

  test("resolveLoopback resumes through a structural caller after an untransformed await", async () => {
    const parent = await counterContainer();
    const facet = await counterContainer();
    await portHop();

    const direct = vi.fn(() => "direct");
    const entered = parent.container.entry({ call: () => "entered" });
    const enter = vi.fn(() => entered.call());

    await expect(
      parent.container.run(async () => {
        await Promise.resolve();
        return parent.container.resolveLoopback(direct, enter, parent.container);
      }),
    ).resolves.toBe("direct");

    const order: string[] = [];
    const outputWait = vi.spyOn(facet.container, "waitOutputLocks").mockImplementation(() => {
      order.push("output");
      return Promise.resolve();
    });
    await expect(
      facet.container.run(async () => {
        await Promise.resolve();
        const value = await parent.container.resolveLoopback(
          direct,
          () => {
            order.push("entry");
            return enter();
          },
          facet.container,
        );
        await facet.instance.ctx.storage.get("still-gated");
        return value;
      }),
    ).resolves.toBe("entered");
    outputWait.mockRestore();
    expect(order).toEqual(["output", "entry"]);

    await portHop();
    expect(() => parent.container.resolveLoopback(direct, enter, parent.container)).toThrow(
      "resolveLoopback() caller has no current input lock",
    );
    expect(direct).toHaveBeenCalledOnce();
    expect(enter).toHaveBeenCalledOnce();
  });

  test("resolveLoopback prefers the exact current slice over another held lock", async () => {
    const parent = await counterContainer();
    const facet = await counterContainer();
    await portHop();

    const direct = vi.fn(() => "direct");
    const entered = parent.container.entry({ call: () => "entered" });
    const enter = vi.fn(() => entered.call());

    await expect(
      parent.container.run(async () => {
        __resumeAwait(await __gateAwait(portHop()));
        return facet.container.run(async () => {
          expect(parent.container.hasCurrent()).toBe(true);
          expect(facet.container.isCurrentSlice()).toBe(true);
          const value = await parent.container.resolveLoopback(direct, enter);
          await facet.instance.ctx.storage.get("still-gated");
          return value;
        });
      }),
    ).resolves.toBe("entered");
    expect(direct).not.toHaveBeenCalled();
    expect(enter).toHaveBeenCalledOnce();
  });

  test("resolveLoopback follows a transformed caller continuation", async () => {
    const caller = await counterContainer();
    const target = await counterContainer();
    await portHop();

    const direct = vi.fn(() => "direct");
    const entered = target.container.entry({ call: () => "entered" });

    await expect(
      caller.container.run(async () => {
        __resumeAwait(await __gateAwait(portHop()));
        expect(caller.container.isCurrentSlice()).toBe(false);
        const value = await target.container.resolveLoopback(direct, () => entered.call());
        await caller.instance.ctx.storage.get("still-gated");
        return value;
      }),
    ).resolves.toBe("entered");
    expect(direct).not.toHaveBeenCalled();
    await portHop();
  });

  test("resolveLoopback keeps a transformed same-actor continuation direct", async () => {
    const actor = await counterContainer();
    await portHop();

    const direct = vi.fn(() => "direct");
    const entered = vi.fn(() => Promise.resolve("entered"));

    await expect(
      actor.container.run(async () => {
        __resumeAwait(await __gateAwait(portHop()));
        expect(actor.container.isCurrentSlice()).toBe(false);
        return await actor.container.resolveLoopback(direct, entered);
      }),
    ).resolves.toBe("direct");
    expect(direct).toHaveBeenCalledOnce();
    expect(entered).not.toHaveBeenCalled();
    await portHop();
  });

  test("transformed actor code re-enters before storage after a foreign await", async () => {
    const { container, instance } = await counterContainer();
    const entry = container.entry({
      read: () => readAfterForeignAwait(instance.ctx.storage),
    });

    await expect(entry.read()).resolves.toBeUndefined();
  });

  test("transformed detached reactions re-enter before storage after a foreign promise", async () => {
    const { container, instance } = await counterContainer();
    const chains: Promise<unknown>[] = [];
    const entry = container.entry({
      write: () => writeFromDetachedReactions(instance.ctx.storage, (chain) => chains.push(chain)),
      read: () => instance.ctx.storage.get(["held", "afterAwait", "afterForeign", "afterFinally"]),
    });

    await entry.write();
    expect((await Promise.allSettled(chains)).map((chain) => chain.status)).toEqual([
      "fulfilled",
      "fulfilled",
      "fulfilled",
    ]);
    expect(Object.fromEntries(await entry.read())).toEqual({
      held: 1,
      afterAwait: 2,
      afterForeign: 3,
      afterFinally: 4,
    });
  });

  test("a lost lock names where the gate was last engaged", async () => {
    const { container, instance } = await counterContainer();
    // Two hops, because one is not deterministically foreign enough: the first
    // is posted DURING the slice's synchronous body, before the release is, so
    // it can deliver while the lock still drains. Its continuation posts the
    // second after the release is already queued, which is ordered behind it —
    // by then the lock is verifiably gone.
    const foreign = async (): Promise<void> => {
      await portHop();
      await portHop();
    };

    // The production shape: a gated await succeeds, a foreign await then drops
    // the lock, and the next storage call throws — three layers from the cause.
    // The suffix must hand back the last gated site, and that capture's stack
    // has the actor method synchronously on it.
    const interior = container.entry({
      async loseAfterGatedAwait(): Promise<unknown> {
        await container.awaitIo(foreign());
        await foreign();
        return await instance.ctx.storage.get("k");
      },
    });
    const afterGated = await interior.loseAfterGatedAwait().then(
      () => undefined,
      (error: unknown) => (error as Error).message,
    );
    expect(afterGated).toContain("no input lock available in this context");
    expect(afterGated).toMatch(/the gate was last engaged by awaitIo \d+ms before this call, at:\n/);
    expect(afterGated).toContain("loseAfterGatedAwait");

    // The other shape: nothing gated ran after dispatch, so the freshest note
    // is the entry itself — the method name is the coordinate.
    const early = container.entry({
      async loseBeforeAnyStorage(): Promise<unknown> {
        await foreign();
        return await instance.ctx.storage.get("k");
      },
    });
    const beforeStorage = await early.loseBeforeAnyStorage().then(
      () => undefined,
      (error: unknown) => (error as Error).message,
    );
    expect(beforeStorage).toContain("the gate was last engaged by entry loseBeforeAnyStorage()");
  });

  test("currentExternalEntry identifies each external synchronous body only", async () => {
    const { container } = await counterContainer();
    const probe = container.entry({
      async capture() {
        const synchronous = container.globals.currentExternalEntry;
        await Promise.resolve();
        return { synchronous, afterAwait: container.globals.currentExternalEntry };
      },
    });

    expect(container.globals.currentExternalEntry).toBeUndefined();
    const first = await probe.capture();
    const second = await probe.capture();
    const run = await container.run(async () => {
      const synchronous = container.globals.currentExternalEntry;
      await Promise.resolve();
      return { synchronous, afterAwait: container.globals.currentExternalEntry };
    });

    expect(first.synchronous).toBeDefined();
    expect(second.synchronous).toBeDefined();
    expect(run.synchronous).toBeDefined();
    expect(new Set([first.synchronous, second.synchronous, run.synchronous]).size).toBe(3);
    expect(first.afterAwait).toBeUndefined();
    expect(second.afterAwait).toBeUndefined();
    expect(run.afterAwait).toBeUndefined();
    expect(container.globals.currentExternalEntry).toBeUndefined();
  });

  test("start constructs under a held input lock, so the ctor may touch storage", async () => {
    const container = await createActorContainer(options());
    const seen: unknown[] = [];
    const instance = await container.start((ctx) => {
      // `requireInputLock` would throw here if `start` did not hold one.
      seen.push(ctx.storage.get("nothing"));
      return { seen };
    });
    expect(instance.seen).toHaveLength(1);
  });

  test("entry gates each invocation and holds the reply for the output gate", async () => {
    const { stub } = await counterContainer();
    expect(await stub.bump()).toBe(1);
    expect(await stub.bump()).toBe(2);
  });

  // ← workerd 0b348c30b: an error can carry unconfirmed state as easily as a return value.
  test.each(["sync", "async"] as const)(
    "entry holds a %s exception behind the output gate too",
    async (mode) => {
      const projection = Promise.withResolvers<void>();
      const scheduleRun = vi.fn(() => projection.promise);
      const { stub } = await counterContainer({
        ports: {
          sql: createNodeSqlProvider(),
          alarms: { scheduleRun },
          facets: new RecordingFacetHost(),
          timer,
        },
      });

      let settled = false;
      const answer = stub.armThenThrow(Date.now() + 1_000, mode).finally(() => {
        settled = true;
      });
      answer.catch(() => {});
      await vi.waitFor(() => expect(scheduleRun).toHaveBeenCalledOnce());
      await portHop();
      expect(settled).toBe(false);

      projection.resolve();
      await expect(answer).rejects.toThrow(`thrown ${mode}`);
    },
  );

  // ← workerd 0b348c30b (`worker-rpc.c++:2261-2283`), which gates an `RpcTarget`'s methods
  // (`JsRpcTargetBase::callImpl`) exactly as it gates the entrypoint's.
  test.each(["sync", "async"] as const)(
    "a re-entry callback holds a %s exception behind the output gate too",
    async (mode) => {
      const projection = Promise.withResolvers<void>();
      const scheduleRun = vi.fn(() => projection.promise);
      const facets = new RecordingFacetHost();
      const { stub } = await counterContainer({
        ports: { sql: createNodeSqlProvider(), alarms: { scheduleRun }, facets, timer },
      });

      const outer = stub.reenterThroughFacet("callback", Date.now() + 1_000, mode);
      outer.catch(() => {});
      await vi.waitFor(() => expect(facets.reentries).toHaveLength(1));
      let settled = false;
      const callback = facets.reentries[0]!.finally(() => {
        settled = true;
      });
      callback.catch(() => {});
      await vi.waitFor(() => expect(scheduleRun).toHaveBeenCalledOnce());
      await portHop();
      expect(settled).toBe(false);

      projection.resolve();
      await expect(callback).rejects.toThrow(`thrown ${mode}`);
      expect(await outer).toBe("reentered");
    },
  );

  test.each(["before", "during"])(
    "a callback rejected %s admission leaves the actor's abort reason untouched",
    async (phase) => {
      const retained = Promise.withResolvers<Pick<Counter, "armThenThrow">>();
      const facets = new RecordingFacetHost();
      facets.start = () => ({
        stub: Promise.resolve({ reenter: retained.resolve }),
        broken: new Promise<never>(() => {}),
      });
      const { container, stub } = await counterContainer({ ports: { ...options().ports, facets } });
      const time = Date.now() + 60_000;
      await stub.reenterThroughFacet("callback", time, "sync");
      const target = await retained.promise;
      const call = () => target.armThenThrow(time, "sync");
      await expect(call()).rejects.toMatchObject({
        message: "thrown sync",
        durableObjectId: container.state.id.toString(),
      });

      // run() checks for shutdown both before and after waiting for the input gate.
      const pending = phase === "during" ? call() : undefined;
      container.abort("actor discarded");
      const reason = await container.onBroken.catch((error: unknown) => error);
      await expect(pending ?? call()).rejects.toBe(reason);
      expect(reason).not.toHaveProperty("durableObjectId");
    },
  );

  test("ctx.id is derived from the name under the host's unique key", async () => {
    const a = await createActorContainer(options({ id: "alice" }));
    const b = await createActorContainer(options({ id: "alice" }));
    const c = await createActorContainer(options({ id: "bob" }));
    expect(a.state.id.toString()).toBe(b.state.id.toString());
    expect(a.state.id.toString()).not.toBe(c.state.id.toString());
    expect(a.state.id.name).toBe("alice");

    // The obligation the option documents: a different key is a different actor, and its storage
    // is somewhere else.
    const other = await createActorContainer(options({ id: "alice", uniqueKey: "other" }));
    expect(other.state.id.toString()).not.toBe(a.state.id.toString());
  });

  test("a root has an actor tree and reports it; the exports record is ctx.exports", async () => {
    const container = await createActorContainer(options({ exports: { Child: 1 } }));
    expect(container.facetTree).toBeDefined();
    expect(container.state.exports).toEqual({ Child: 1 });
  });
});

describe("assertCanSetAlarm", () => {
  test("refuses before the constructor has run", async () => {
    const container = await createActorContainer(options());
    await expect(
      container.run(() => container.state.storage.setAlarm(Date.now() + 1_000)),
    ).rejects.toThrow("setAlarm() invoked before Durable Object ctor");
  });

  test("allows it from inside the constructor, where the handler is not known yet", async () => {
    const container = await createActorContainer(options());
    // Upstream's `Initializing` arm: "We don't explicitly know if we have an alarm handler or
    // not, so just let it happen."
    await expect(
      container.start((ctx) => {
        void ctx.storage.setAlarm(Date.now() + 1_000);
        return {};
      }),
    ).resolves.toBeDefined();
  });

  test("refuses a class with no alarm handler", async () => {
    const container = await createActorContainer(options());
    const instance = await container.start((ctx) => new Alarmless(ctx));
    await expect(container.entry(instance).arm(Date.now() + 1_000)).rejects.toThrow(
      "must have an alarm() handler",
    );
  });

  test("rethrows the constructor's own exception once it has failed", async () => {
    const container = await createActorContainer(options());
    await expect(
      container.start(() => {
        throw new Error("ctor exploded");
      }),
    ).rejects.toThrow("ctor exploded");
    await expect(
      container.run(() => container.state.storage.setAlarm(Date.now() + 1_000)),
    ).rejects.toThrow("ctor exploded");
  });

  test("refuses on a facet, which has no alarm slot", async () => {
    const root = await createActorContainer(options());
    const facet = await createActorContainer(
      options({ facet: { depth: 1, id: 1, tree: treeOf(root) } }),
    );
    const instance = await facet.start((ctx, env) => new Counter(ctx, env));
    await expect(facet.entry(instance).arm(Date.now() + 1_000)).rejects.toThrow(
      "Facets currently cannot set alarms.",
    );
  });
});

describe("facets", () => {
  test("holds a facet invocation behind the caller's output gate", async () => {
    const projection = Promise.withResolvers<void>();
    const scheduleRun = vi.fn(() => projection.promise);
    const host = new RecordingFacetHost();
    const { stub } = await counterContainer({
      ports: {
        sql: createNodeSqlProvider(),
        alarms: { scheduleRun },
        facets: host,
        timer,
      },
    });

    const answer = stub.armThenPing(Date.now() + 1_000, "child");
    await vi.waitFor(() => expect(scheduleRun).toHaveBeenCalledOnce());
    expect(host.invoked).toEqual([]);

    projection.resolve();
    await expect(answer).resolves.toBe("pong:1");
    expect(host.invoked).toEqual([1]);
  });

  test("starts a facet once and reuses it, carrying name, id and depth", async () => {
    const host = new RecordingFacetHost();
    const { stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });

    expect(await openFacet(stub, "child")).toBe("pong:1");
    expect(await openFacet(stub, "child")).toBe("pong:1");

    expect(host.started).toHaveLength(1);
    expect(host.started[0]).toMatchObject({ id: 1, name: "child", className: "Child", depth: 1 });
    // The child inherited the parent's id, so nothing was routed.
    expect(host.started[0]?.routedId).toBeUndefined();
  });

  test("refuses a facet name over the platform's byte limit", async () => {
    const { stub } = await counterContainer();
    await expect(stub.facet("x".repeat(257))).rejects.toThrow("Facet name is too long");
    // Bytes, not code units: 128 astral characters are 512 bytes.
    await expect(stub.facet("\u{1F600}".repeat(128))).rejects.toThrow("Facet name is too long");
  });

  test("refuses a facet below the tree depth ceiling", async () => {
    const root = await createActorContainer(options());
    const tree = treeOf(root);

    // Root is depth 0, so the deepest facet allowed to have children of its own is at
    // FACET_TREE_MAX_DEPTH - 2 and the one below it is refused.
    const middle = tree.getId(0, "middle");
    const deepest = tree.getId(middle, "deepest");

    const allowed = await createActorContainer(
      options({ facet: { depth: FACET_TREE_MAX_DEPTH - 2, id: middle, tree } }),
    );
    const allowedStub = allowed.entry(await allowed.start((ctx, env) => new Counter(ctx, env)));
    await expect(allowedStub.facet("ok")).resolves.toBeDefined();

    const tooDeep = await createActorContainer(
      options({ facet: { depth: FACET_TREE_MAX_DEPTH - 1, id: deepest, tree } }),
    );
    const tooDeepStub = tooDeep.entry(await tooDeep.start((ctx, env) => new Counter(ctx, env)));
    await expect(tooDeepStub.facet("nope")).rejects.toThrow("nesting depth limit exceeded");
  });

  test("abort tears the instance down and the next get starts a fresh one at the same id", async () => {
    const host = new RecordingFacetHost();
    const { stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });

    await openFacet(stub, "child");
    await stub.abortFacet("child");
    await openFacet(stub, "child");

    expect(host.aborted).toEqual([{ id: 1, reason: "test abort" }]);
    // Same id: ids are stable, which is what makes the storage survive the abort.
    expect(host.started.map((request) => request.id)).toEqual([1, 1]);
    expect(host.deleted).toEqual([]);
  });

  test("a host abort that throws is handed to trackFacetTeardown, not left unhandled", async () => {
    const host = new RecordingFacetHost();
    host.abort = () => {
      throw new Error("host abort exploded");
    };
    const { container, stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });
    const track = vi.spyOn(
      container as unknown as { trackFacetTeardown(work: Promise<void>): void },
      "trackFacetTeardown",
    );
    await openFacet(stub, "child");
    await stub.abortFacet("child");
    await vi.waitFor(() => expect(track).toHaveBeenCalledOnce());
    await expect(track.mock.calls[0]?.[0]).rejects.toThrow("host abort exploded");
  });

  test("delete aborts first, then removes the subtree deepest-first", async () => {
    const host = new RecordingFacetHost();
    const { container, stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });

    // Build root -> child -> grandchild through the index, so the subtree is real.
    const tree = treeOf(container);
    await openFacet(stub, "child");
    const grandchild = tree.getId(1, "grandchild");
    tree.getId(grandchild, "great");

    await stub.deleteFacet("child");
    await container.drainWaitUntil();

    expect(host.aborted).toEqual([{ id: 1, reason: "Facet was deleted." }]);
    expect(host.deleted).toEqual([
      { id: 1, subtree: [tree.getId(grandchild, "great"), grandchild] },
    ]);
  });

  test("a deleted name recreated later gets the same id back", async () => {
    const host = new RecordingFacetHost();
    const { container, stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });

    await openFacet(stub, "a");
    await openFacet(stub, "b");
    await stub.deleteFacet("a");
    await container.drainWaitUntil();
    await openFacet(stub, "a");

    // Decision 14's "stable ids across delete-and-recreate".
    expect(host.started.map((request) => `${request.name}:${request.id}`)).toEqual([
      "a:1",
      "b:2",
      "a:1",
    ]);
  });

  test("a facet re-created while its deletion is in flight waits for it", async () => {
    const host = new RecordingFacetHost();
    const gate = Promise.withResolvers<void>();
    host.deleteStorage = () => gate.promise;

    const { container, stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });
    await openFacet(stub, "child");
    await stub.deleteFacet("child");

    const recreated = openFacet(stub, "child");
    // A macrotask, not a microtask: the startup callback is a reentry callback and takes several
    // turns of its own, so a shorter wait would pass whether or not the deletion was waited for.
    await new Promise((resolve) => setTimeout(resolve, 5));
    // The second placement must not open the database the first one's files are still being
    // removed from.
    expect(host.started).toHaveLength(1);

    gate.resolve();
    await recreated;
    await container.drainWaitUntil();
    expect(host.started).toHaveLength(2);
  });

  test("clone aborts dst, deletes its subtree, then copies src's subtree onto it", async () => {
    const host = new RecordingFacetHost();
    const { container, stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });

    const tree = treeOf(container);
    await openFacet(stub, "src");
    await openFacet(stub, "dst");
    const srcId = tree.getId(0, "src");
    const dstId = tree.getId(0, "dst");
    const srcChild = tree.getId(srcId, "inner");

    await stub.cloneFacet("src", "dst");
    await container.drainWaitUntil();

    expect(host.aborted).toEqual([{ id: dstId, reason: "Facet was deleted." }]);
    expect(host.deleted).toEqual([{ id: dstId, subtree: [] }]);
    // The whole source subtree, with dst's matching child minted as it went.
    expect(host.copied).toEqual([
      { src: srcId, dst: dstId },
      { src: srcChild, dst: tree.getId(dstId, "inner") },
    ]);
  });

  test("clone refuses a facet onto itself", async () => {
    const { stub } = await counterContainer();
    await expect(stub.cloneFacet("same", "same")).rejects.toThrow(
      "cannot clone a facet onto itself",
    );
  });

  test("a facet deleted while its placement is in flight is never placed", async () => {
    const host = new RecordingFacetHost();
    const { container, stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });

    await stub.getThenDelete("child");
    await container.drainWaitUntil();
    await new Promise((resolve) => setTimeout(resolve, 5));

    // The reference epoch is what carries the tear-down across the startup callback's own awaits.
    // Without it the facet is placed after its storage has already been removed, and nothing is
    // left to remove it again.
    expect(host.started).toEqual([]);
    expect(host.deleted).toEqual([{ id: 1, subtree: [] }]);
  });

  test("delete records immediately but waits for an accepted placement to land and abort", async () => {
    const host = new RecordingFacetHost();
    const placement = host.deferStart("child");
    const { provider } = sharedProvider();
    const { container, stub } = await counterContainer({
      ports: { sql: provider, alarms, facets: host, timer },
    });

    const opening = openFacet(stub, "child");
    await placement.begun;
    await stub.deleteFacet("child");

    const receipts = new FacetDeletionReceiptStore(await provider.open("facets"));
    expect(receipts.read(1)).toEqual({ id: 1, generation: 1 });
    expect(host.trace).toEqual(["start:1"]);
    expect(host.deleted).toEqual([]);

    placement.land();
    await opening;
    await container.drainWaitUntil();

    expect(host.trace).toEqual(["start:1", "placed:1", "abort:1", "delete:1"]);
    expect(receipts.read(1)).toBeUndefined();
    expect([...host.running]).toEqual([]);
  });

  test("parent deletion waits for an accepted placement owned by a descendant manager", async () => {
    const host = new RecordingFacetHost();
    const { provider } = sharedProvider();
    const { container, stub } = await counterContainer({
      ports: { sql: provider, alarms, facets: host, timer },
    });
    await openFacet(stub, "parent");

    const tree = treeOf(container);
    const parentId = tree.getId(0, "parent");
    const parent = await createActorContainer(
      options({
        facet: { depth: 1, id: parentId, tree },
        ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
      }),
    );
    const parentStub = parent.entry(await parent.start((ctx, env) => new Counter(ctx, env)));
    const placement = host.deferStart("grandchild");
    const opening = openFacet(parentStub, "grandchild");
    await placement.begun;

    await stub.deleteFacet("parent");

    const receipts = new FacetDeletionReceiptStore(await provider.open("facets"));
    expect(receipts.read(parentId)).toEqual({ id: parentId, generation: 1 });
    expect(host.deleted).toEqual([]);

    placement.land();
    await opening;
    await container.drainWaitUntil();

    expect(host.deleted).toEqual([{ id: parentId, subtree: [tree.getId(parentId, "grandchild")] }]);
    expect(receipts.read(parentId)).toBeUndefined();
  });

  test("a facet aborted while its placement is in flight is aborted on arrival", async () => {
    const host = new RecordingFacetHost();
    const { container, stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });

    await stub.getThenAbort("child");
    await container.drainWaitUntil();
    await new Promise((resolve) => setTimeout(resolve, 5));

    // Abort leaves the storage alone, so unlike delete the placement still happens — and then
    // has to be torn down, or the actor keeps a facet nobody asked for.
    expect(host.started).toHaveLength(1);
    expect(host.aborted).toEqual([{ id: 1, reason: "test abort" }]);
  });

  test("a facet aborted while its placement is in flight is aborted after it lands", async () => {
    const host = new RecordingFacetHost();
    const placement = host.deferStart("child");
    const { container, stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });

    await stub.getThenAbort("child");
    await placement.begun;
    await new Promise((resolve) => setTimeout(resolve, 5));

    // `start` returning is not the placement landing, so an abort delivered the moment
    // the handle exists names an id the host's placement map has no entry for — it removes nothing,
    // and the placement then completes behind it. Upstream gets the ordering for free:
    // `getFacetContainer` registers the container before its `kj::Promise<ClassAndId>` resolves
    // (`server.c++:2603-2620`), so `ActorContainer::abort` (`:2565-2589`) always has the object it
    // is aborting.
    expect(host.trace).toEqual(["start:1"]);

    placement.land();
    await container.drainWaitUntil();
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(host.trace).toEqual(["start:1", "placed:1", "abort:1"]);
    expect(host.aborted).toEqual([{ id: 1, reason: "test abort" }]);
    // The consequence, and the whole reason the ordering matters: nothing is left running.
    expect([...host.running]).toEqual([]);
  });

  test("a placement that follows an abort is not torn down by it", async () => {
    const host = new RecordingFacetHost();
    const placement = host.deferStart("child");
    const { container, stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });

    await stub.getThenAbort("child");
    await placement.begun;
    // The name is free again the moment the abort is recorded, and ids are stable across an abort,
    // so this second placement carries the SAME id the pending abort names.
    const reopened = openFacet(stub, "child");
    await new Promise((resolve) => setTimeout(resolve, 5));

    // Ordering the abort against its own entry is not enough: it has to be ordered against the ID,
    // or an abort waiting on a placement that has not landed arrives after the NEXT placement has
    // and tears that one down instead. So the second placement may not BEGIN here — everything on
    // one id is one queue. Upstream never faces the question because its abort is effective the
    // moment it runs, so there is never a second container for a late one to arrive behind.
    expect(host.trace).toEqual(["start:1"]);

    placement.land();
    expect(await reopened).toBe("pong:1");
    await container.drainWaitUntil();
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(host.trace).toEqual(["start:1", "placed:1", "abort:1", "start:1", "placed:1"]);
    expect([...host.running]).toEqual([1]);
  });

  test("a facet's ids are minted under its own id, not the root's", async () => {
    const root = await createActorContainer(options());
    const tree = treeOf(root);
    const parentId = tree.getId(0, "parent");

    const host = new RecordingFacetHost();
    const facet = await createActorContainer(
      options({
        facet: { depth: 1, id: parentId, tree },
        ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
      }),
    );
    const stub = facet.entry(await facet.start((ctx, env) => new Counter(ctx, env)));
    await openFacet(stub, "child");

    // Upstream's ids are sequential across the whole tree and name storage files in one flat
    // namespace, so the same name under two parents must not collide.
    expect(host.started[0]?.id).toBe(tree.getId(parentId, "child"));
    expect(tree.getId(parentId, "child")).not.toBe(tree.getId(0, "child"));
  });

  test("a facet container opens only its own database", async () => {
    const root = await createActorContainer(options());
    const { provider, opened } = sharedProvider();
    await createActorContainer(
      options({ ports: { sql: provider, alarms, facets: new RecordingFacetHost(), timer } }),
    );
    expect(opened).toEqual(["root", "facets"]);

    const facetOpened = sharedProvider();
    await createActorContainer(
      options({
        facet: { depth: 1, id: 1, tree: treeOf(root) },
        ports: {
          sql: facetOpened.provider,
          alarms,
          facets: new RecordingFacetHost(),
          timer,
        },
      }),
    );
    // "only 'root' may ensureFacetTreeIndex()" (`server.c++:2704`): a facet with an index of its
    // own would mint id 1 under every parent and collide the storage files.
    expect(facetOpened.opened).toEqual(["root"]);
  });

  test("boot carries out a deletion a previous session recorded", async () => {
    const host = new RecordingFacetHost();
    const { provider } = sharedProvider();
    new FacetDeletionReceiptStore(await provider.open("facets")).record(3);

    const container = await createActorContainer(
      options({ ports: { sql: provider, alarms, facets: host, timer } }),
    );
    await container.start((ctx, env) => new Counter(ctx, env));

    // The receipt is the whole point: a `ctx.facets.delete()` that was recorded and not finished
    // must not leave storage behind, and the app must not be able to see it first.
    expect(host.deleted).toEqual([{ id: 3, subtree: [] }]);
  });

  test("deleteAll cascades to every descendant facet's storage", async () => {
    const host = new RecordingFacetHost();
    const { container, stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });

    await openFacet(stub, "a");
    await openFacet(stub, "b");
    await stub.bump();
    await stub.wipe();
    await container.drainWaitUntil();

    expect(host.deleted.map((entry) => entry.id).sort(ascending)).toEqual([1, 2]);
    // Upstream's `afterReset` only removes the files and its own comment admits the gap. A
    // running facet here holds an OPFS sync access handle, so the removal would fail rather than
    // quietly succeed — the abort is what makes the cascade mean the same thing on both.
    expect(host.aborted.map((entry) => entry.id).sort(ascending)).toEqual([1, 2]);
    // The parent's own storage is reset rather than removed, exactly as upstream's `afterReset`
    // leaves `selfId` alone and deletes only descendants.
    expect(await stub.bump()).toBe(1);
  });
});

/**
 * ← §1.10's contract on `FacetHost.start`.
 *
 * The two conformance rows beside these assert the same contract against real
 * workerd, through a facet whose CONSTRUCTOR throws — the one cause of a failed
 * start every lane can express. What is here is the cause workerd has no way to
 * reach and this runtime met first: storage that cannot be opened, which fails
 * the placement inside the host rather than inside the class. It is the same
 * `stub` rejection either way, which is exactly why the rows cover both and only
 * this lane can name this one.
 */
describe("a facet whose placement fails", () => {
  test("reports at the first call on the stub, carrying the host's own message", async () => {
    const host = new RecordingFacetHost();
    host.failNextStart.add("child");
    const { stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });

    // `facets.get` itself still answers: the stub stands for a placement that has not finished,
    // and on workerd it is an `ActorChannelImpl` over an unresolved promise.
    const facet = (await stub.facet("child")) as { ping(): Promise<string> };
    await expect(facet.ping()).rejects.toThrow("SQLITE_CANTOPEN");
  });

  test("does not break the parent", async () => {
    const host = new RecordingFacetHost();
    host.failNextStart.add("child");
    const { container, stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });
    const broken = vi.fn();
    void container.onBroken.catch(broken);

    const facet = (await stub.facet("child")) as { ping(): Promise<string> };
    await expect(facet.ping()).rejects.toThrow("SQLITE_CANTOPEN");
    await new Promise((resolve) => setTimeout(resolve, 0));

    // This is the assertion the hang was hiding: the parent used to be aborted here, and the
    // rejection above then could not travel back through the context it had to re-enter.
    expect(broken).not.toHaveBeenCalled();
    expect(await stub.bump()).toBe(1);
  });

  test("is retried under the same name, at the same id", async () => {
    const host = new RecordingFacetHost();
    host.failNextStart.add("child");
    const { stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });

    const failed = (await stub.facet("child")) as { ping(): Promise<string> };
    await expect(failed.ping()).rejects.toThrow("SQLITE_CANTOPEN");

    // ← §1.10: the startup callback runs only when the facet is not already running, and one that
    // failed to start is not running. Measured on workerd, where the retry may even carry a
    // different class. A cached entry would answer with the dead handle for the actor's lifetime.
    expect(await openFacet(stub, "child")).toBe("pong:1");
    expect(host.started.map((request) => `${request.name}:${request.id}`)).toEqual([
      "child:1",
      "child:1",
    ]);
  });

  test("does not need anyone to call the stub to stay handled", async () => {
    const host = new RecordingFacetHost();
    host.failNextStart.add("child");
    const { stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });

    // Nothing is ever called on this one. The runtime attaches to the placement itself, so the
    // rejection is observed rather than becoming an unhandled rejection nobody sees.
    await stub.facet("child");
    await new Promise((resolve) => setTimeout(resolve, 5));

    // And the name really was forgotten, so the next get is a fresh attempt.
    expect(await openFacet(stub, "child")).toBe("pong:1");
  });
});

/**
 * ← `ActorContainer::abort` (`server.c++:2565-2589`) and `monitorOnBroken`
 * (`:2767-2800`), both of which loop `for (auto& facet: facets)` — a container's
 * OWN children — and neither of which tells anything above.
 *
 * The conformance suite asks the oracle the same question end to end, through a
 * facet that aborts itself; what is left here is the direction upstream does
 * have, which no lane can reach because it needs the host's own record of what
 * was torn down.
 */
describe("a break travels down", () => {
  test("a facet breaking on its own is torn down and its name can be recreated", async () => {
    const host = new RecordingFacetHost();
    const { container, stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });
    const broken = vi.fn();
    void container.onBroken.catch(broken);

    await openFacet(stub, "child");
    await openFacet(stub, "sibling");
    host.breaks.get(1)?.(new Error("the facet died"));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(broken).not.toHaveBeenCalled();
    // The parent and sibling live, but the broken placement is removed from the host as well as the
    // parent's name map.
    expect(await stub.bump()).toBe(1);
    expect(host.aborted).toEqual([{ id: 1, reason: "the facet died" }]);
    expect([...host.running]).toEqual([2]);

    expect(await openFacet(stub, "child")).toBe("pong:1");
    expect(host.started.map((request) => `${request.name}:${request.id}`)).toEqual([
      "child:1",
      "sibling:2",
      "child:1",
    ]);
    expect([...host.running].sort(ascending)).toEqual([1, 2]);
  });

  test("abort tears every facet down and refuses further entry", async () => {
    const host = new RecordingFacetHost();
    const { container, stub } = await counterContainer({
      ports: { sql: createNodeSqlProvider(), alarms, facets: host, timer },
    });
    await openFacet(stub, "a");
    await openFacet(stub, "b");

    container.abort(new Error("host says stop"));

    expect(host.aborted.map((entry) => entry.id).sort(ascending)).toEqual([1, 2]);
    await expect(stub.bump()).rejects.toThrow("host says stop");
  });
});

describe("alarms", () => {
  // Alarm times sit a minute out. setAlarm() clamps a past time to now, so a time a slow runner
  // overtakes before the write lands is stored as a different alarm and the delivery is canceled.
  test("duplicate pending deliveries share one alarm handler", async () => {
    const scheduledTimes: Array<number | null> = [];
    const { container, stub, instance } = await counterContainer({
      ports: {
        sql: createNodeSqlProvider(),
        alarms: {
          scheduleRun: (scheduledTime) => {
            scheduledTimes.push(scheduledTime);
            return Promise.resolve();
          },
        },
        facets: new RecordingFacetHost(),
        timer,
      },
    });

    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    await container.waitOutputLocks();
    expect(scheduledTimes.at(-1)).toBe(scheduled);

    // ← workerd 12846ed8. Retry count belongs to the first request.
    const first = container.deliverAlarm(scheduled, 0);
    const second = container.deliverAlarm(scheduled, 1);
    const result = await first;
    expect(result.outcome).toBe("ok");
    expect(await second).toEqual(result);
    expect(instance.alarmInfo.map((info) => info?.retryCount)).toEqual([0]);
    expect(await container.run(() => instance.ctx.storage.get<number>("runs"))).toBe(1);
    expect(container.quiescence().activityLeases).toBe(0);
  });

  test("a running alarm shares its outcome and preserves a same-time rearm", async () => {
    const { container, stub, instance } = await counterContainer();
    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const handler = vi.spyOn(instance, "alarm").mockImplementationOnce(async () => {
      await instance.ctx.storage.setAlarm(scheduled);
      entered.resolve();
      await resume.promise;
    });
    const first = container.deliverAlarm(scheduled, 1);
    await entered.promise;
    const waiter = container.deliverAlarm(scheduled, 2);
    resume.resolve();
    const result = await first;
    expect(result.outcome).toBe("ok");
    expect(await waiter).toEqual(result);
    expect(handler).toHaveBeenCalledOnce();

    // The namespace scheduler can issue a fresh delivery once the first one finishes.
    expect((await container.deliverAlarm(scheduled, 0)).outcome).toBe("ok");
    expect(handler).toHaveBeenCalledTimes(2);
    expect(instance.alarmInfo.map((info) => info?.retryCount)).toEqual([0]);
  });

  test("a failed alarm shares its retry decision and can then be retried", async () => {
    const { container, stub, instance } = await counterContainer();
    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    const handler = vi.spyOn(instance, "alarm").mockRejectedValueOnce(new Error("handler failed"));
    const first = container.deliverAlarm(scheduled, 0);
    const waiter = container.deliverAlarm(scheduled, 0);
    const result = await first;
    expect(result.errorDescription).toContain("handler failed");
    // ← WorkerInterface::AlarmResult::asOutcome omits the owner's error description.
    expect(await waiter).toEqual({
      outcome: "exception",
      retry: true,
      retryCountsAgainstLimit: true,
    });
    expect(handler).toHaveBeenCalledOnce();
    expect((await container.deliverAlarm(scheduled, 1)).outcome).toBe("ok");
    expect(instance.alarmInfo.map((info) => info?.retryCount)).toEqual([1]);
  });

  test("a new time replaces only the scheduled delivery, canceling its waiters", async () => {
    const { container, stub, instance } = await counterContainer();
    const time = Date.now() + 60_000;
    await stub.arm(time);
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const handler = vi.spyOn(instance, "alarm").mockImplementationOnce(async () => {
      await instance.ctx.storage.setAlarm(time + 2);
      entered.resolve();
      await resume.promise;
    });
    const running = container.deliverAlarm(time, 0);
    await entered.promise;
    const scheduled = container.deliverAlarm(time + 1, 0);
    const waiter = container.deliverAlarm(time + 1, 1);
    const replacement = container.deliverAlarm(time + 2, 0);
    const duplicate = container.deliverAlarm(time, 1);

    // Both cancellations settle before the first handler finishes.
    const canceled = await Promise.race([Promise.all([scheduled, waiter]), portHop()]);
    resume.resolve();
    const outcome = { outcome: "canceled", retry: false, retryCountsAgainstLimit: true };
    expect(canceled).toEqual([outcome, outcome]);
    expect(handler).toHaveBeenCalledOnce();
    expect((await running).outcome).toBe("ok");
    expect(await duplicate).toEqual(await running);
    expect((await replacement).outcome).toBe("ok");
    expect(handler).toHaveBeenCalledTimes(2);
    expect(instance.alarmInfo.map((info) => info?.scheduledTime)).toEqual([time + 2]);
    expect(container.quiescence().activityLeases).toBe(0);
  });

  test("a failed pre-handler reschedule rejects all waiters and releases the delivery", async () => {
    const scheduleRun = vi.fn(async () => {});
    const { container, stub } = await counterContainer({
      ports: { ...options().ports, alarms: { scheduleRun } },
    });
    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    const refused = new Error("reschedule failed");
    scheduleRun.mockRejectedValueOnce(refused);
    const first = container.deliverAlarm(scheduled - 1, 0);
    const waiter = container.deliverAlarm(scheduled - 1, 1);
    await expect(first).rejects.toBe(refused);
    await expect(waiter).rejects.toBe(refused);
    expect(scheduleRun).toHaveBeenCalledTimes(2);
    expect((await container.deliverAlarm(scheduled - 1, 2)).outcome).toBe("canceled");
    expect(container.quiescence().activityLeases).toBe(0);
  });

  test("success waits for the alarm deletion before a subsequent delivery", async () => {
    const { container, stub, instance } = await counterContainer();
    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    await container.deliverAlarm(scheduled, 0);
    expect(await container.deliverAlarm(scheduled, 0)).toMatchObject({ outcome: "canceled" });
    expect(instance.alarmInfo).toHaveLength(1);
  });

  test("a queued delivery cannot erase a replacement actor's alarm after shutdown", async () => {
    const scheduler = new AlarmScheduler({
      db: await createNodeSqlProvider().open("scheduler"),
      timer: { ...timer, afterDelay: () => new Promise<void>(() => {}) },
      getActor: () => {
        throw new Error("the future alarm is not due");
      },
    });
    const { container } = await counterContainer({
      ports: { ...options().ports, alarms: scheduler.hooks("a") },
    });

    // The old actor has no alarm. Its stale delivery would reschedule null
    // if allowed to arm after the replacement has scheduled a new wake.
    const time = Date.now();
    const admitted = container.deliverAlarm(time, 0);
    container.abort("actor evicted");
    scheduler.setAlarm("a", time + 60_000);
    const result = await Promise.allSettled([admitted]);
    expect(scheduler.getAlarm("a")).toBe(time + 60_000);
    expect(result).toMatchObject([{ status: "rejected", reason: expect.any(Error) }]);
    expect(container.quiescence().activityLeases).toBe(0);
  });

  test.each(["reschedule", "handler"])(
    "shutdown releases duplicate deliveries during a stalled %s write",
    async (phase) => {
      const started = Promise.withResolvers<void>();
      const blocked = Promise.withResolvers<void>();
      const scheduleRun = vi.fn(() => {
        started.resolve();
        return blocked.promise;
      });
      const { container, stub, instance } = await counterContainer({
        ports: { ...options().ports, alarms: { scheduleRun } },
      });
      const time = Date.now() + 60_000;
      if (phase === "handler") {
        scheduleRun.mockResolvedValueOnce(undefined);
        await stub.arm(time);
        vi.spyOn(instance, "alarm").mockImplementationOnce(() =>
          instance.ctx.storage.setAlarm(time - 1),
        );
      }

      const first = container.deliverAlarm(time, 0);
      const second = container.deliverAlarm(time, 1);
      await started.promise;
      container.abort("actor evicted");
      const broken = await container.onBroken.catch((error: unknown) => error);
      const results = await Promise.race([Promise.allSettled([first, second]), portHop()]);
      blocked.resolve();
      const expected = phase === "handler"
        ? { status: "fulfilled", value: { outcome: "aborted", retry: true } }
        : { status: "rejected", reason: broken };
      expect(results).toMatchObject([expected, expected]);
      expect(container.quiescence().activityLeases).toBe(0);
    },
  );

  test("a completed delivery reports success and no retry", async () => {
    // ← the `.then` after `alarm(...)` (`api/global-scope.c++:589-591`).
    const { container, stub } = await counterContainer();
    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    await container.waitOutputLocks();

    expect(await container.deliverAlarm(scheduled, 0)).toEqual({
      outcome: "ok",
      retry: false,
      retryCountsAgainstLimit: true,
    });
  });

  test("the handler is handed the scheduled time and the retry count", async () => {
    // ← `alarm(lock, js.alloc<AlarmInvocationInfo>(scheduledTime, retryCount))`
    // (`api/global-scope.c++:588`).
    const { container, stub, instance } = await counterContainer();
    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    await container.waitOutputLocks();

    await container.deliverAlarm(scheduled, 0);
    await stub.arm(scheduled);
    await container.waitOutputLocks();
    await container.deliverAlarm(scheduled, 4);

    expect(instance.alarmInfo.map((info) => info?.retryCount)).toEqual([0, 4]);
    expect(instance.alarmInfo.map((info) => info?.isRetry)).toEqual([false, true]);
    expect(instance.alarmInfo.map((info) => info?.scheduledTime)).toEqual([scheduled, scheduled]);
  });

  test("a delivery whose handler throws is retried, counted, and cancels the deferred deletion", async () => {
    // ← the `.catch_` (`api/global-scope.c++:593-641`):
    // `shouldRetryCountsAgainstLimits = !isOutputGateBroken() || isUserGeneratedError`,
    // and the gate is intact here, so a plain handler failure counts.
    const { container, stub, instance } = await counterContainer();
    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    await container.waitOutputLocks();

    vi.spyOn(instance, "alarm").mockRejectedValueOnce(new Error("handler failed"));
    const result = await container.deliverAlarm(scheduled, 0);
    expect(result.retry).toBe(true);
    expect(result.retryCountsAgainstLimit).toBe(true);
    expect(result.outcome).toBe("exception");
    expect(result.errorDescription).toContain("handler failed");

    // The alarm is still set, so the scheduler has something to retry.
    expect(await container.run(() => instance.ctx.storage.getAlarm())).toBe(scheduled);
  });

  test("a handler failure that reset the actor is retried WITHOUT counting against the limit", async () => {
    // The alarm of a broken actor must survive its restart. `ctx.abort()` would
    // be a user error, so this breaks the gate the way a storage failure does.
    const { container, stub, instance } = await counterContainer();
    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    await container.waitOutputLocks();

    vi.spyOn(instance, "alarm").mockImplementationOnce(async () => {
      breakOutputGate(container);
      throw new Error("handler failed while the actor was being reset");
    });
    const result = await container.deliverAlarm(scheduled, 0);
    expect(result.retry).toBe(true);
    expect(result.retryCountsAgainstLimit).toBe(false);
  });

  test("ctx.abort() from the handler counts against the limit even though it resets the actor", async () => {
    // ← `error.setDetail(jsg::EXCEPTION_IS_USER_ERROR, ...)` in
    // `DurableObjectState::abort` (`actor-state.c++:1143`), read back by
    // `isAlarmFailureUserError`'s first arm. Without it an app aborting from its
    // own alarm handler would be retried forever, destroying the actor each time.
    //
    // The un-awaited write is load bearing: `abort()` breaks the output gate only
    // by failing a scheduled flush — that is all it does upstream too
    // (`actor-state.c++:1133-1154`) — and without one the gate stays intact and
    // the assertion below would hold for a reason that has nothing to do with the
    // detail it is here to pin.
    const { container, stub, instance } = await counterContainer();
    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    await container.waitOutputLocks();

    vi.spyOn(instance, "alarm").mockImplementationOnce(async () => {
      void instance.ctx.storage.put("pending", 1);
      instance.ctx.abort("no thanks");
    });
    const result = await container.deliverAlarm(scheduled, 0);
    expect(container.state.storage).toBeDefined();
    expect(result.retry).toBe(true);
    expect(result.retryCountsAgainstLimit).toBe(true);
    expect(result.errorDescription).toContain("no thanks");
    expect(result.outcome).toBe("aborted");
  });

  test.each([false, true])("ctx.abort honors retryAlarm: %s", async (retryAlarm) => {
    const { container, stub, instance } = await counterContainer();
    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    await container.waitOutputLocks();

    vi.spyOn(instance, "alarm").mockImplementationOnce(async () => {
      void instance.ctx.storage.put("pending", 1);
      instance.ctx.abort("stop this alarm", { retryAlarm });
    });

    expect(await container.deliverAlarm(scheduled, 0)).toMatchObject({
      outcome: "aborted",
      retry: retryAlarm,
      retryCountsAgainstLimit: true,
    });
  });

  test("ctx.abort remains terminal when the alarm has no outstanding writes", async () => {
    const { container, stub, instance } = await counterContainer();
    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    await container.waitOutputLocks();
    vi.spyOn(instance, "alarm").mockImplementationOnce(async () => {
      instance.ctx.abort("stop this alarm", { retryAlarm: false });
    });

    expect(await container.deliverAlarm(scheduled, 0)).toMatchObject({
      outcome: "aborted",
      retry: false,
      retryCountsAgainstLimit: true,
    });
  });

  test("a class with no alarm handler reports script-not-found and is not retried", async () => {
    // ← "Attempted to run a scheduled alarm without a handler" (`global-scope.c++:543-549`),
    // which returns `{retry: false, outcome: SCRIPT_NOT_FOUND}` rather than throwing.
    //
    // Reachable exactly where upstream says it is: `assertCanSetAlarm`'s
    // `Initializing` arm lets a constructor arm an alarm because "we don't
    // explicitly know if we have an alarm handler or not, so just let it happen.
    // We'll handle it when we go to run the alarm."
    const scheduled = Date.now() + 60_000;
    const container = await createActorContainer(options());
    await container.start((ctx) => new Alarmless(ctx, scheduled));
    await container.waitOutputLocks();

    expect(await container.deliverAlarm(scheduled, 0)).toEqual({
      outcome: "script-not-found",
      retry: false,
      retryCountsAgainstLimit: true,
    });
    // SCRIPT_NOT_FOUND does not retry, so the deferred deleter cleared the alarm rather than
    // leaving one nothing can ever answer.
    expect(await container.run(() => container.state.storage.getAlarm())).toBe(null);
  });

  test("a cancelled arm is not a failure", async () => {
    // ← `CancelAlarmHandler` → `{retry: false, outcome: CANCELED}`
    // (`global-scope.c++:684-688`). Reached by delivering an alarm SQLite has
    // moved past, which asks the scheduler to reschedule and cancels this run.
    const { container, stub } = await counterContainer();
    const later = Date.now() + 600_000;
    await stub.arm(later);
    await container.waitOutputLocks();

    expect(await container.deliverAlarm(later - 1_000, 0)).toEqual({
      outcome: "canceled",
      retry: false,
      retryCountsAgainstLimit: true,
    });
  });

  // ← workerd 7f905c44, worker-entrypoint-test.c++.
  test.each([false, true])("abandonAlarm waits for the input gate (abort: %s)", async (abort) => {
    const { container, stub } = await counterContainer();
    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const holding = container.run(() =>
      container.state.blockConcurrencyWhile(async () => {
        started.resolve();
        await release.promise;
      }),
    );
    await started.promise;

    const abandon = container.abandonAlarm(scheduled);
    const settled = vi.fn();
    void abandon.then(settled, settled);
    await portHop();
    expect(settled).not.toHaveBeenCalled();
    if (abort) {
      container.abort("actor evicted");
      await expect(abandon).rejects.toThrow("actor evicted");
      release.resolve();
      await holding.catch(() => {});
    } else {
      release.resolve();
      await holding;
      expect(await abandon).toBe(null);
      expect(await container.run(() => container.state.storage.getAlarm())).toBe(null);
    }
  });

  test("aborting a stalled abandonment releases its input lock", async () => {
    const started = Promise.withResolvers<void>();
    const blocked = Promise.withResolvers<void>();
    const released = vi.fn();
    const { container, stub } = await counterContainer({
      gateHooks: {
        input: {
          inputGateLocked() {},
          inputGateReleased: released,
          inputGateWaiterAdded() {},
          inputGateWaiterRemoved() {},
        },
      },
      ports: {
        ...options().ports,
        alarms: {
          scheduleRun: vi.fn()
            .mockResolvedValueOnce(undefined)
            .mockImplementationOnce(() => {
              started.resolve();
              return blocked.promise;
            }),
        },
      },
    });
    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    const abandon = container.abandonAlarm(scheduled - 1);
    await started.promise;
    released.mockClear();
    container.abort("actor evicted");
    await expect(abandon).rejects.toThrow("actor evicted");
    expect(released).toHaveBeenCalledTimes(1);
    blocked.resolve();
  });

  test("abandonAlarm rejects when the actor input gate is broken", async () => {
    const { container } = await counterContainer();
    await expect(container.run(() =>
      container.state.blockConcurrencyWhile(async () => {
        throw new Error("gate broke");
      }),
    )).rejects.toThrow("gate broke");
    await expect(container.abandonAlarm(Date.now())).rejects.toThrow("gate broke");
  });

  test("abandonAlarm reaches the storage engine and reports the newer alarm", async () => {
    // ← `ActorSqlite::abandonAlarm` (`io/actor-sqlite.c++:1039-1060`), which the
    // scheduler needs when it gives up (`alarm-scheduler.c++:244`).
    const { container, stub } = await counterContainer();
    const scheduled = Date.now() + 60_000;
    await stub.arm(scheduled);
    await container.waitOutputLocks();

    // The actor has moved on: abandoning the old time must not clear the new one.
    const newer = scheduled + 60_000;
    await stub.arm(newer);
    await container.waitOutputLocks();
    expect(await container.abandonAlarm(scheduled)).toBe(newer);

    // Abandoning the alarm the actor actually holds clears it.
    expect(await container.abandonAlarm(newer)).toBe(null);
    expect(await container.run(() => stub.ctx.storage.getAlarm())).toBe(null);
  });
});

describe("the Worker Loader binding", () => {
  /**
   * ← `WorkerdApi::compileGlobals`'s `Global::WorkerLoader` arm
   * (`server/workerd-api.c++:748-752`). `api/worker-loader.ts` owns the loader's
   * behaviour and tests it; what is here is the one thing only the container can
   * answer — that the loader is bound to THIS container's `IoContext`, which is
   * what makes `makeReentryCallback` inherit the right critical section.
   */
  const namespace: IsolateChannelFactory = {
    loadIsolate: (request) => {
      void request.fetchSource().catch(() => {});
      return {
        getEntrypoint: () => {
          throw new Error("no transport in this lane");
        },
        getActorClass: () => ({ className: "Loaded", requireAllowsTransfer: () => {} }),
      };
    },
    getNullClientChannel: () => ({}) as unknown as Fetcher,
  };

  const loaderOptions = {
    compatDateValidation: "codeVersion",
    allowExperimentalFeatures: true,
  } as const;

  const source = {
    compatibilityDate: "2025-01-01",
    mainModule: "main.js",
    modules: { "main.js": "export default {}" },
  };

  test("the loader it builds runs inside the container's own gated slice", async () => {
    const container = await createActorContainer(options());
    const loader = container.workerLoader(namespace, loaderOptions);

    const stub = await container.run(() => loader.get("child", () => source));
    expect(stub.getDurableObjectClass("Loaded")).toBeInstanceOf(DurableObjectClass);
  });

  test("and refuses outside one, because a loader over a foreign context would not", async () => {
    const container = await createActorContainer(options());
    const loader = container.workerLoader(namespace, loaderOptions);

    expect(() => loader.load(source)).toThrow("load(): no input lock available in this context");
    await container.run(() => {
      expect(() => loader.load(source)).not.toThrow();
    });
  });
});

/**
 * Breaks the output gate the way a failed commit does — by closing the database
 * out from under an outstanding write — which is the only reset this runtime can
 * produce that is not a `ctx.abort()`.
 */
function breakOutputGate(container: ActorContainer): void {
  container.state.storage.put("gate", 1).catch(() => {});
  (container.state.storage as unknown as { getSqliteDb(): { close(): void } })
    .getSqliteDb()
    .close();
}
