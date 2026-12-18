/**
 * Hibernatable WebSockets, measured against the pinned workerd lane and then
 * replayed unchanged against the two do-runtime lanes.
 */

import { describe, expect, it } from "vitest";
import { host } from "conformance:host";
import type { ProbeActor } from "../host";

type CapturedError = { name: string; message: string };

async function eventually<T>(read: () => Promise<T>, ready: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 5_000;
  let value = await read();
  while (!ready(value) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    value = await read();
  }
  expect(ready(value)).toBe(true);
  return value;
}

async function journal(actor: ProbeActor): Promise<{
  events: Record<string, unknown>[];
  afterTurn: Record<string, unknown>[];
  trace: string[];
  listenerMessages: number;
  clients: Record<string, unknown[]>;
  closes: Record<string, { code: number; reason: string; wasClean: boolean }[]>;
  listed: string[];
}> {
  return await actor.call("socketJournal");
}

/**
 * A value read in a hibernation handler's synchronous part, asserted only where
 * that part runs on time.
 *
 * vitest-pool-workers wraps every Durable Object method. Its wrapper queues the
 * call and awaits the instance before calling the user's handler
 * (`@cloudflare/vitest-pool-workers/dist/worker/lib/cloudflare/test-internal.mjs`,
 * `enqueueInvocation` then `await this[kEnsureInstance]()`), so on the workerd
 * lane `webSocketClose` and `webSocketMessage` start at least one I/O turn
 * late. workerd settles a closed socket on exactly that turn: it leaves
 * `getWebSockets()` and may be released (no tags). The oracle lane therefore
 * only ever sees the state after that turn, and its sync-handler reading is the
 * wrapper's delay rather than workerd. The sync values asserted here were
 * measured against raw `workerd serve` 1.20261031.1 with no wrapper
 * (docs/workerd-sync.md, "getTags() and listing during webSocketClose").
 * Each row also asserts the reads after an awaited timer (`afterTurn`), which
 * every lane, the oracle included, reaches undistorted.
 */
const handlerEntryDelayed = host.lane === "workerd";
function onTime<T>(value: T): unknown {
  return handlerEntryDelayed ? expect.anything() : value;
}

const NOT_ACCEPTED: CapturedError = {
  name: "Error",
  message: "you must call 'acceptWebSocket()' before attempting to access the tags of a WebSocket.",
};

describe("acceptWebSocket and getWebSockets", () => {
  it("§1.8 reassigning a classic WebSocket handler keeps its listener position", async () => {
    const actor = await host.spawn("ws-handler-position");
    expect(await actor.call("socketHandlerPosition")).toEqual(["first", "middle:global", "last"]);
  });

  it("validates pair writes before acceptance and across a no-status handshake", async () => {
    const actor = await host.spawn("ws-write-sequence");
    const beforeAccept = {
      name: "TypeError",
      message:
        "You must call one of accept() or state.acceptWebSocket() on this WebSocket before sending messages.",
    };
    expect(await actor.call("socketWriteSequence")).toEqual({
      send: beforeAccept,
      close: beforeAccept,
      reason: {
        name: "InvalidAccessError",
        message: "If you specify a WebSocket close reason, you must also specify a code.",
      },
      invalid: { name: "InvalidAccessError", message: "Invalid WebSocket close code: 1005." },
      events: [[1005, true, 3], [1005, true, 3]],
    });
  });

  it("A1-A4 refuses cross-accepts, enforces pair use, and permits the client half", async () => {
    const actor = await host.spawn("ws-accept");
    const usedPair = {
      name: "Error",
      message:
        "Cannot call `acceptWebSocket()` on this WebSocket because its pair has already been accepted or used in a Response.",
    };
    expect(await actor.call("acceptanceSemantics")).toEqual({
      doubleHibernation: {
        name: "Error",
        message: "Cannot call `acceptWebSocket()` if the WebSocket was already accepted via `accept()`",
      },
      classicThenHibernation: {
        name: "Error",
        message: "Cannot call `acceptWebSocket()` if the WebSocket was already accepted via `accept()`",
      },
      hibernationThenClassic: {
        name: "TypeError",
        message: "Can't accept() WebSocket after enabling hibernation.",
      },
      clientHalfAccepted: ["client-half"],
      bothHibernatable: usedPair,
      usedPair,
    });

    expect(await actor.call("acceptAfterAwait")).toEqual(["after-await"]);
    await actor.call("stashSocketForLaterEvent");
    // An unused pair survives across events. Pair USE, not pair creation, is the boundary.
    expect(await actor.call("acceptSocketFromLaterEvent")).toBeNull();
  });

  it("A5 coerces, de-duplicates, and bounds tags with workerd's errors", async () => {
    const actor = await host.spawn("ws-tags");
    const result = await actor.call<{
      normalized: string[];
      tooMany: CapturedError;
      tooLong: CapturedError;
      nonArray: CapturedError;
    }>("tagSemantics");
    const longTag = "x".repeat(257);
    expect(result).toEqual({
      normalized: ["", "123", "null", "[object Object]", "dup"],
      tooMany: {
        name: "Error",
        message: "a Hibernatable WebSocket cannot have more than 10 tags",
      },
      tooLong: {
        name: "Error",
        message: `"${longTag}" is longer than the max tag length (256 characters).`,
      },
      nonArray: {
        name: "TypeError",
        message:
          "Failed to execute 'acceptWebSocket' on 'DurableObjectState': parameter 2 is not of type 'Array'.",
      },
    });
  });

  it("B1-B3 returns snapshots with LIFO unfiltered and FIFO tagged ordering", async () => {
    const actor = await host.spawn("ws-order");
    expect(await actor.call("orderingSemantics")).toEqual({
      all: ["third", "second", "first"],
      shared: ["first", "second"],
      alpha: ["first"],
      lower: [],
      empty: [],
      nonString: [],
      freshArray: true,
      sameObjects: true,
    });
  });

  it("counts classic sockets independently and returns both slots after close", async () => {
    const actor = await host.spawn("ws-classic-capacity");
    const full = {
      name: "Error",
      message: "only 32768 non-hibernatable websockets can be open on a single Durable Object instance",
    };
    expect(await actor.call("classicSocketCapacity")).toEqual({
      full,
      repeated: null,
      independent: null,
      recovered: null,
      fullAgain: full,
    });
  }, 60_000);

  it("a repeated accept preserves allowHalfOpen and permits a final reply", async () => {
    const actor = await host.spawn("ws-half-open");
    expect(await actor.call("halfOpenSocket")).toEqual([2, "last", 4002]);
  });

  it("I enforces the per-instance 32768 socket cap", async () => {
    const actor = await host.spawn("ws-capacity");
    expect(await actor.call("socketCapacity")).toEqual({
      name: "Error",
      message: "only 32768 websockets can be accepted on a single Durable Object instance",
    });
  }, 60_000);
});

describe("attachments", () => {
  it("C1-C7 snapshots structured clones, distinguishes undefined, and works on any socket", async () => {
    const actor = await host.spawn("ws-attachments");
    expect(await actor.call("attachmentSemantics")).toEqual({
      snapshot: 1,
      freshClone: true,
      neverSerialized: null,
      explicitUndefined: "undefined",
      zeroArgument: {
        name: "TypeError",
        message:
          "Failed to execute 'serializeAttachment' on 'WebSocket': parameter 1 is not of type 'Value'.",
      },
      rich: { map: true, date: true, bigint: "bigint", bytes: true, cyclic: true },
      functionError: {
        name: "DataCloneError",
        // Native clone errors include Function#toString, whose whitespace is compiler-owned.
        message: expect.stringMatching(/^function foo\(\)\s*\{\s*\} could not be cloned\.$/),
      },
      symbolError: { name: "DataCloneError", message: "Symbol(s) could not be cloned." },
      sizePass: null,
      sizeFail: {
        name: "Error",
        message:
          "A WebSocket 'attachment' cannot be larger than 16384 bytes.'attachment' was 16385 bytes.",
      },
      classic: "classic",
      client: "closed",
    });
  });
});

describe("handler dispatch and close state", () => {
  it("D1-D3 dispatches methods only and normalizes binary messages to ArrayBuffer", async () => {
    const actor = await host.spawn("ws-dispatch");
    await actor.call("openSelfSocket", "socket", ["socket"]);
    await actor.call("sendSelf", "socket", "hello");
    await actor.call("sendSelfBinary", "socket", [1, 2, 3]);
    await actor.call("sendSelf", "socket", "echo");

    const result = await eventually(
      () => journal(actor),
      (value) => value.events.length >= 3 && value.clients.socket?.includes("echoed"),
    );
    expect(result.listenerMessages).toBe(0);
    expect(result.events.slice(0, 3)).toEqual([
      { id: "socket", message: { kind: "string", value: "hello" } },
      { id: "socket", message: { kind: "ArrayBuffer", value: [1, 2, 3] } },
      { id: "socket", message: { kind: "string", value: "echo" } },
    ]);
    expect(result.clients.socket).toContain("echoed");
  });

  it("D2 silently drops missing and throwing handlers and keeps later delivery alive", async () => {
    const actor = await host.spawn("ws-handler-failures");
    await actor.call("openSelfSocket", "socket", ["socket"]);
    // Missing for one dispatch, then restored by that dispatch itself; frames arrive in order.
    await actor.call("removeSocketMessageHandler");
    await actor.call("sendSelf", "socket", "missing");
    await actor.call("throwOnNextSocketMessage");
    await actor.call("sendSelf", "socket", "throws");
    await actor.call("sendSelf", "socket", "survives");

    const result = await eventually(
      () => journal(actor),
      (value) => value.events.some((event) => JSON.stringify(event).includes("survives")),
    );
    expect(result.events).toEqual([
      { id: "socket", message: { kind: "string", value: "survives" } },
    ]);
    expect(result.listed).toEqual(["socket"]);
    expect(result.closes.socket).toEqual([]);
  });

  it("D4 overlaps handler promises but waits for blockConcurrencyWhile", async () => {
    // Frames dispatch in order, so the trace alone says overlap or serialization.
    const concurrent = await host.spawn("ws-concurrent");
    await concurrent.call("openSelfSocket", "socket", ["socket"]);
    await concurrent.call("sendSelf", "socket", "slow:one");
    await concurrent.call("sendSelf", "socket", "slow:two");
    const overlapping = await eventually(
      () => journal(concurrent),
      (value) => value.trace.length === 4,
    );
    expect(overlapping.trace).toEqual([
      "start:slow:one",
      "start:slow:two",
      "end:slow:one",
      "end:slow:two",
    ]);

    const blocked = await host.spawn("ws-blocked");
    await blocked.call("openSelfSocket", "socket", ["socket"]);
    await blocked.call("sendSelf", "socket", "block:one");
    await blocked.call("sendSelf", "socket", "block:two");
    const serialized = await eventually(
      () => journal(blocked),
      (value) => value.trace.length === 4,
    );
    expect(serialized.trace).toEqual([
      "start:block:one",
      "end:block:one",
      "start:block:two",
      "end:block:two",
    ]);
  });

  it("a classic peer can reply until the read loop reaches close", async () => {
    const actor = await host.spawn("ws-before-close");
    expect(await actor.call("replyBeforeSocketClose")).toEqual({
      events: [
        ["message", 1, null],
        ["close", 3, "TypeError"],
      ],
      replies: ["reply"],
      drained: 0,
    });
  });

  it("D5/B4 reports peer close while listed, tolerates reciprocity, then evicts", async () => {
    const actor = await host.spawn("ws-peer-close");
    await actor.call("openSelfSocket", "socket", ["socket"]);
    await actor.call("closeSelfClient", "socket", 4001, "bye");
    const result = await eventually(
      () => journal(actor),
      (value) => value.afterTurn.some((event) => event.event === "close"),
    );
    expect(result.events.at(-1)).toEqual({
      id: "socket",
      close: { code: 4001, reason: "bye", wasClean: true },
      readyState: 2,
      listedDuringHandler: onTime(true),
      tagsDuringHandler: ["socket"],
      sendAfterPeerClose: null,
      reciprocalClose: null,
    });
    // The sender is still reading. webSocketClose may send a final frame before replying.
    expect(result.clients.socket).toEqual(["after-peer-close"]);
    // The close the handler sent completes after the close event was dispatched,
    // which releases the socket (`web-socket.c++:1216-1229`).
    expect(result.afterTurn).toEqual([
      { id: "socket", event: "close", listed: false, tags: NOT_ACCEPTED },
    ]);
    expect((await journal(actor)).listed).toEqual([]);
  });

  it("D6-D7 own close echoes, send-after-close throws synchronously, and close validates", async () => {
    const actor = await host.spawn("ws-own-close");
    await actor.call("openSelfSocket", "socket", ["socket"]);
    expect(await actor.call("sendAfterOwnClose", "socket")).toEqual({
      name: "TypeError",
      message: "Can't call WebSocket send() after close().",
    });
    const result = await eventually(
      () => journal(actor),
      (value) => value.afterTurn.some((event) => event.event === "close"),
    );
    expect(result.events.at(-1)).toEqual({
      id: "socket",
      close: { code: 4002, reason: "server out", wasClean: true },
      readyState: 3,
      listedDuringHandler: onTime(true),
      // Still accepted while the handler runs: the release needs the close event dispatched.
      tagsDuringHandler: onTime(["socket"]),
      sendAfterPeerClose: {
        name: "TypeError",
        message: "Can't call WebSocket send() after close().",
      },
      reciprocalClose: null,
    });
    // A pair's own close completes when the other half reads it. With nothing queued
    // ahead of the echo that lands after the close event, which releases the socket
    // (1.20261023.1 onward; 1.20260815.1 never released it).
    expect(result.afterTurn).toEqual([
      { id: "socket", event: "close", listed: false, tags: NOT_ACCEPTED },
    ]);

    const invalidCode = (code: number): CapturedError => ({
      name: "InvalidAccessError",
      message: `Invalid WebSocket close code: ${code}.`,
    });
    expect(await actor.call("closeValidation")).toEqual({
      code999: invalidCode(999),
      code1004: invalidCode(1004),
      code1005: invalidCode(1005),
      code1006: invalidCode(1006),
      code1015: invalidCode(1015),
      code5000: invalidCode(5000),
      longReason: {
        name: "SyntaxError",
        message: "WebSocket close reason must not be longer than 123 bytes when UTF-8 encoded.",
      },
      code1000: null,
      code1001: null,
      code1002: null,
      code1008: null,
      code1011: null,
      code3000: null,
      code4999: null,
    });
  });

  it("D6 a message after own close keeps the tags, and so does the close that follows it", async () => {
    const actor = await host.spawn("ws-message-after-own-close");
    await actor.call("openSelfSocket", "socket", ["socket"]);
    await actor.call("closeSelfServerThenSendSelf", "socket", "tags:after-own-close");
    const result = await eventually(
      () => journal(actor),
      (value) =>
        value.afterTurn.some((event) => event.event === "message") &&
        value.afterTurn.some((event) => event.event === "close"),
    );
    expect(result.events).toEqual([
      {
        id: "socket",
        message: { kind: "string", value: "tags:after-own-close" },
        listedDuringHandler: onTime(true),
        tagsDuringHandler: ["socket"],
      },
      {
        id: "socket",
        close: { code: 4002, reason: "server out", wasClean: true },
        readyState: 3,
        listedDuringHandler: onTime(true),
        tagsDuringHandler: ["socket"],
        sendAfterPeerClose: {
          name: "TypeError",
          message: "Can't call WebSocket send() after close().",
        },
        reciprocalClose: null,
      },
    ]);
    // The message took the turn the echo would have had, so the own close completed
    // before the close event was dispatched and nothing ever releases the socket.
    expect(result.afterTurn).toEqual([
      { id: "socket", event: "message", listed: false, tags: ["socket"] },
      { id: "socket", event: "close", listed: false, tags: ["socket"] },
    ]);
  });

  it("D6 a network client's echo of own close keeps the tags", async () => {
    const actor = await host.spawn("ws-own-close-network");
    const client = await host.connect(actor, ["connection-id"]);
    expect(await actor.call("closeTagged", "connection-id", 4002, "server out")).toBe(1);
    expect(await client.nextClose()).toMatchObject({ code: 4002, reason: "server out" });
    const result = await eventually(
      () => journal(actor),
      (value) => value.afterTurn.some((event) => event.event === "close"),
    );
    // Unlike a pair, a network write completes without waiting for the peer to read it, so
    // the own close is complete before the echo's close event and nothing releases the
    // socket (raw workerd 1.20261031.1: net:own, net:closeFromFetch).
    expect(result.afterTurn).toEqual([
      { id: "connection-id", event: "close", listed: false, tags: ["connection-id"] },
    ]);
  });

  it("D6 an own close sent before the 101 is returned also keeps the tags through the echo", async () => {
    const actor = await host.spawn("ws-own-close-before-return");
    await actor.call("closeNextConnect", 4002, "server out");
    const client = await host.connect(actor, ["connection-id"]);
    expect(await client.nextClose()).toMatchObject({ code: 4002, reason: "server out" });
    const result = await eventually(
      () => journal(actor),
      (value) => value.afterTurn.some((event) => event.event === "close"),
    );
    // The coupling pump reads the queued close as the Response goes out, so the own close
    // is complete before the echo arrives (raw workerd 1.20261031.1: netCloseBeforeReturn).
    expect(result.events.at(-1)).toMatchObject({
      id: "connection-id",
      close: { code: 4002, reason: "server out", wasClean: true },
    });
    expect(result.afterTurn).toEqual([
      { id: "connection-id", event: "close", listed: false, tags: ["connection-id"] },
    ]);
  });

  it("D7 exposes ready states on the constructor and prototype", async () => {
    const actor = await host.spawn("ws-ready-state");
    expect(await actor.call("readyStateConstants")).toEqual({
      fresh: [1, 1],
      constructorValues: [0, 1, 2, 3, 0, 1, 2, 3],
      prototype: [0, 1, 2, 3, 0, 1, 2, 3],
    });
  });

  it("keeps root and facet socket registries isolated", async () => {
    const actor = await host.spawn("ws-facet-isolation");
    expect(await actor.call("facetSocketIsolation")).toEqual([1, 0, 1]);
  });
});

describe("auto-response, timeout, pair, and tags", () => {
  it("preserves auto-responses and their timestamps through eviction", async () => {
    const actor = await host.spawn("ws-auto-response-eviction");
    const client = await host.connect(actor, ["connection-id"]);
    const read = () =>
      actor.call<{
        pair: { request: string; response: string } | null;
        timestamp: number;
      }>("externalAutoResponse", "connection-id");
    await actor.call("setAutoResponse", "ping", "pong");
    await client.send("ping");
    expect(await client.nextMessage()).toBe("pong");
    const before = await read();
    expect(before.timestamp).toBeTypeOf("number");

    await host.evict(actor);
    expect(await read()).toEqual(before);
    await host.evict(actor);
    await client.send("ping");
    expect(await client.nextMessage()).toBe("pong");
    const after = await read();
    expect(after.pair).toEqual({ request: "ping", response: "pong" });
    expect(after.timestamp).toBeGreaterThanOrEqual(before.timestamp);
    expect(await actor.call("readExternalObservation")).toBeNull();
    await host.evict(actor);
    expect(await read()).toEqual(after);

    await actor.call("clearAutoResponse");
    await host.evict(actor);
    expect(await read()).toEqual({ pair: null, timestamp: after.timestamp });
    await client.send("ping");
    await eventually(
      () => actor.call("readExternalObservation"),
      (value) => value !== null,
    );
  });

  it("E1-E5 auto-responds exact text, stamps the socket, and clears with undefined", async () => {
    const actor = await host.spawn("ws-auto-response");
    await actor.call("openSelfSocket", "socket", ["socket"]);
    await actor.call("setAutoResponse", "ping", "pong");
    await actor.call("sendSelf", "socket", "ping");
    const answered = await eventually(
      () => journal(actor),
      (value) => value.clients.socket?.includes("pong"),
    );
    expect(answered.events).toEqual([]);
    const auto = await actor.call<{
      value: { request: string; response: string };
      fresh: boolean;
      timestamp: number;
      unacceptedTimestamp: null;
      badTimestamp: CapturedError;
      nullSetter: CapturedError;
    }>("autoResponseSemantics", "socket");
    expect(auto.value).toEqual({ request: "ping", response: "pong" });
    expect(auto.fresh).toBe(true);
    expect(auto.timestamp).toBeTypeOf("number");
    expect(auto.unacceptedTimestamp).toBeNull();
    expect(auto.badTimestamp).toEqual({
      name: "TypeError",
      message:
        "Failed to execute 'getWebSocketAutoResponseTimestamp' on 'DurableObjectState': parameter 1 is not of type 'WebSocket'.",
    });
    expect(auto.nullSetter).toEqual({
      name: "TypeError",
      message:
        "Failed to execute 'setWebSocketAutoResponse' on 'DurableObjectState': parameter 1 is not of type 'WebSocketRequestResponsePair'.",
    });

    await actor.call("sendSelf", "socket", "Ping");
    await actor.call("sendSelfBinary", "socket", [...new TextEncoder().encode("ping")]);
    await eventually(() => journal(actor), (value) => value.events.length === 2);
    await actor.call("clearAutoResponse");
    await actor.call("sendSelf", "socket", "ping");
    expect((await eventually(() => journal(actor), (value) => value.events.length === 3)).events).toHaveLength(3);
  });

  it("E6 bounds each auto-response side at 2048 UTF-8 bytes", async () => {
    const actor = await host.spawn("ws-auto-limits");
    expect(await actor.call("autoResponseLimits")).toEqual({
      request: {
        name: "RangeError",
        message: "Request cannot be larger than 2048 bytes. A request of size 2049 was provided.",
      },
      response: {
        name: "RangeError",
        message: "Response cannot be larger than 2048 bytes. A response of size 2049 was provided.",
      },
    });
  });

  it("F stores, coerces, bounds, and clears the event timeout", async () => {
    const actor = await host.spawn("ws-timeout");
    expect(await actor.call("timeoutSemantics")).toEqual({
      initial: null,
      thousand: 1_000,
      truncated: 1,
      coerced: 42,
      negative: {
        name: "TypeError",
        message:
          "The value cannot be converted because it is negative and this API expects a positive number.",
      },
      outOfRange: {
        name: "TypeError",
        message: "Value out of range. Must be less than or equal to 4294967295.",
      },
      sevenDays: { name: "Error", message: "Event timeout should not exceed 604800000 ms." },
      nan: {
        name: "TypeError",
        message: "The value cannot be converted because it is not an integer.",
      },
      cleared: null,
    });
  });

  it("G implements WebSocketRequestResponsePair as a coercing read-only value", async () => {
    const actor = await host.spawn("ws-pair-class");
    const result = await actor.call<{
      values: string[];
      json: string;
      hasSetter: boolean;
      withoutNew: CapturedError;
      badCoercion: CapturedError;
    }>("pairClassSemantics");
    expect(result.values).toEqual(["123", "null"]);
    expect(result.json).toBe("{}");
    expect(result.hasSetter).toBe(false);
    expect(result.withoutNew.message).toContain("Failed to construct 'WebSocketRequestResponsePair'");
    expect(result.badCoercion).toEqual({ name: "Error", message: "coercion failed" });
  });

  it("H distinguishes unaccepted, classic, and untagged hibernatable sockets", async () => {
    const actor = await host.spawn("ws-get-tags");
    expect(await actor.call("getTagsSemantics")).toEqual({
      unaccepted: {
        name: "Error",
        message:
          "you must call 'acceptWebSocket()' before attempting to access the tags of a WebSocket.",
      },
      classic: {
        name: "Error",
        message: "only hibernatable websockets can have tags.",
      },
      tags: [],
      fresh: true,
    });
  });
});

it("preserves tags and attachment across a real eviction without reconnecting", async () => {
  const actor = await host.spawn("ws-eviction");
  const client = await host.connect(actor, ["connection-id", "room"]);
  await actor.call("setHibernationMarker", "dirty-instance");
  await host.evict(actor);
  await client.send("after-wake");

  const observation = await eventually(
    () => actor.call<Record<string, unknown> | null>("readExternalObservation"),
    (value) => value !== null,
  );
  expect(observation).toEqual({
    id: "connection-id",
    message: { kind: "string", value: "after-wake" },
    attachment: {
      id: "connection-id",
      tags: ["connection-id", "room"],
      marker: "attachment-survived",
    },
    tags: ["connection-id", "room"],
    listed: true,
    actorName: "ws-eviction",
    marker: "init",
    connects: 1,
  });
});

it("a socket rehydrated after eviction can send to its client and delivers the client's close to webSocketClose", async () => {
  const actor = await host.spawn("ws-eviction-close");
  const client = await host.connect(actor, ["connection-id"]);
  await host.evict(actor);
  await client.send("echo");
  expect(await client.nextMessage()).toBe("echoed");

  await client.close(4000, "bye");
  const result = await eventually(
    () => journal(actor),
    (value) => value.afterTurn.some((event) => event.event === "close"),
  );
  expect(result.events.at(-1)).toEqual({
    id: "connection-id",
    close: { code: 4000, reason: "bye", wasClean: true },
    readyState: 2,
    listedDuringHandler: onTime(true),
    tagsDuringHandler: ["connection-id"],
    sendAfterPeerClose: null,
    reciprocalClose: null,
  });
  // A woken socket is accepted again, and the close its handler sends releases it.
  expect(result.afterTurn).toEqual([
    { id: "connection-id", event: "close", listed: false, tags: NOT_ACCEPTED },
  ]);
});

describe("§1.8 WebSocket write batch", () => {
  // UTF-8 bytes, view lengths and Blob sizes. Neither close nor its reason counts.
  const amounts = [0, 6, 9, 19, 23, 23, 25, 26, 29, 29];
  const frames = [
    "é🪶",
    [1, 2, 3],
    [...new TextEncoder().encode("0123456789")],
    "next",
    [],
    [2, 3],
    [6],
    "end",
  ];
  const close = { code: 4001, reason: "done", wasClean: true };

  for (const mode of ["classic", "classic-default", "hibernatable-send"]) {
    it(`${mode} keeps unread bytes counted and uses the peer’s binaryType`, async () => {
      const actor = await host.spawn(`ws-batch-${mode}`);
      const key = mode === "classic-default" ? "blob" : "buffer";
      expect(await actor.call("socketWriteBatch", mode)).toEqual({
        amounts,
        afterClose: "TypeError",
        waiting: 29,
        drained: 0,
        delivered: [
          ...frames.map((frame) => (typeof frame === "string" ? frame : { [key]: frame })),
          close,
        ],
      });
    });
  }

  it("delivers every Blob to webSocketMessage in order before webSocketClose", async () => {
    const actor = await host.spawn("ws-batch-hibernatable-receive");
    expect.soft(await actor.call("socketWriteBatch", "hibernatable-receive")).toEqual({
      amounts,
      afterClose: "TypeError",
    });
    const result = await eventually(
      () => journal(actor),
      (value) => value.events.some((event) => event.close),
    );
    expect(result.events.map((event) => event.message ?? event.close)).toEqual([
      ...frames.map((value) => ({
        kind: typeof value === "string" ? "string" : "ArrayBuffer",
        value,
      })),
      close,
    ]);
  });
});
