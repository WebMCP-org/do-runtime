import { describe, expect, it, vi } from "vitest";
import { createNodeSqlProvider } from "../../backends/node-sqlite";
import { HibernatableWebSocketRegistry, type RehydratedWebSocket } from "../api/web-socket";
import { IoContext } from "../io/io-context";
import { InputGate, OutputGate } from "../io/io-gate";
import { createActorContainer, noFacets } from "../server/actor-container";
import type { UpgradeWebSocket } from "../browser";
import {
  connectMessagePortWebSocket,
  installWebSocketUpgradeGlobals,
  upgradeWebSocket,
} from "../browser";
import {
  MessagePortWebSocket,
  bridgeWebSocket,
  type MessagePortWebSocketData,
  type MessagePortWebSocketWireMessage,
} from "./message-port-websocket";

/** Collect errors reported through `queueMicrotask` instead of failing the run with them. */
function captureReported(): { readonly reported: unknown[]; restore(): void } {
  const reported: unknown[] = [];
  const nativeQueueMicrotask = globalThis.queueMicrotask;
  const queue = vi.spyOn(globalThis, "queueMicrotask").mockImplementation((callback) =>
    nativeQueueMicrotask(() => {
      try {
        callback();
      } catch (error) {
        reported.push(error);
      }
    }),
  );
  return { reported, restore: () => queue.mockRestore() };
}

/** A 101 answer carrying `webSocket`, without installing the upgrade globals. */
function upgradeResponse(webSocket: object): Response {
  return Object.defineProperties(new Response(null), {
    status: { value: 101 },
    webSocket: { value: webSocket },
  });
}

/** What the far end of a bridge's MessagePort receives. */
function recordWire(port: MessagePort): MessagePortWebSocketWireMessage[] {
  const wire: MessagePortWebSocketWireMessage[] = [];
  port.addEventListener("message", (event: MessageEvent<MessagePortWebSocketWireMessage>) => {
    wire.push(event.data);
  });
  port.start();
  return wire;
}

function socketContainer(uniqueKey: string, webSockets: readonly RehydratedWebSocket[] = []) {
  return createActorContainer({
    id: "socket",
    uniqueKey,
    exports: {},
    env: {},
    ports: {
      sql: createNodeSqlProvider(),
      facets: noFacets,
      alarms: { scheduleRun: async () => {} },
      timer: { now: () => Date.now(), afterDelay: () => new Promise(() => {}) },
    },
    webSockets,
  });
}

type CloseRecord = { readonly code: number; readonly reason: string; readonly wasClean: boolean };

/** A bridge whose physical host vanished, as a host's own subclass reports it. */
class VanishingBridge extends MessagePortWebSocket {
  vanish(code: number, reason: string): void {
    this.disconnect(code, reason);
  }
}

/**
 * A classic `WebSocketPair` whose host half is bridged to a MessagePort, with
 * what each half observes. `peer` is the far end of the bridge's port. `route`
 * bridges through `connectMessagePortWebSocket()` instead.
 */
async function bridgedPair(uniqueKey: string, route = false) {
  const container = await socketContainer(uniqueKey);
  const pair = await container.run(() => {
    const sockets = new container.globals.WebSocketPair();
    sockets[1].accept();
    return sockets;
  });
  const actor: unknown[] = [];
  pair[1].addEventListener("close", ({ code, reason, wasClean }) => {
    actor.push({ code, reason, wasClean, readyState: pair[1].readyState });
  });
  pair[1].addEventListener("error", () => actor.push("error"));
  const response = upgradeResponse(pair[0]);
  const runtime = upgradeWebSocket(response)!;
  const host: CloseRecord[] = [];
  runtime.addEventListener("close", (event) => {
    const { code, reason, wasClean } = event as CloseEvent;
    host.push({ code, reason, wasClean });
  });
  const channel = new MessageChannel();
  const bridge = new VanishingBridge("ws://actor.test", channel.port1, false);
  // Upgrading the same response again yields `runtime`, so both paths bridge it.
  if (route) await connectMessagePortWebSocket(bridge, "ws://actor.test", async () => response);
  else bridgeWebSocket(runtime, bridge);
  return { container, peer: channel.port2, bridge, runtime, actor, host, server: pair[1] };
}

/**
 * What a hibernatable actor's `webSocketClose` sees for one wire close, over a
 * bridged `WebSocketPair` or a raw `MessagePortWebSocket` rehydrated after a
 * Worker restart. The handler reciprocates, as the Agents SDK does.
 */
async function hibernatableClose(rehydrated: boolean, code: number, reason: string) {
  const channel = new MessageChannel();
  const port = new MessagePortWebSocket("ws://actor.test", channel.port1, false);
  const container = await socketContainer(
    `message-port-websocket-parity-${code}`,
    rehydrated ? [{ socket: port }] : [],
  );
  const closes: unknown[] = [];
  await container.start(() => ({
    webSocketClose(socket: WebSocket, ...close: [number, string, boolean]): void {
      closes.push([...close, socket.readyState]);
      socket.close(1000);
    },
  }));
  if (!rehydrated) {
    const pair = await container.run(() => {
      const sockets = new container.globals.WebSocketPair();
      container.state.acceptWebSocket(sockets[1]);
      return sockets;
    });
    bridgeWebSocket(upgradeWebSocket(upgradeResponse(pair[0]))!, port);
  }
  try {
    channel.port2.postMessage({ type: "close", code, reason } satisfies MessagePortWebSocketWireMessage);
    await vi.waitFor(() => expect(closes).toHaveLength(1));
    await container.drainWaitUntil();
    expect(container.state.getWebSockets()).toEqual([]);
    return closes;
  } finally {
    container.abort();
    channel.port2.close();
  }
}

class MemorySocket extends EventTarget implements UpgradeWebSocket {
  readonly sent: MessagePortWebSocketData[] = [];
  readyState = MessagePortWebSocket.CONNECTING;

  accept(): void {
    this.readyState = MessagePortWebSocket.OPEN;
    this.dispatchEvent(new Event("open"));
  }

  send(data: MessagePortWebSocketData): void {
    this.sent.push(data);
  }

  close(code = 1000, reason = ""): void {
    if (this.readyState === MessagePortWebSocket.CLOSED) return;
    this.readyState = MessagePortWebSocket.CLOSED;
    this.dispatchEvent(new CloseEvent("close", { code, reason, wasClean: true }));
  }

  receive(data: MessagePortWebSocketData): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

describe("MessagePortWebSocket", () => {
  it("queues structured-clone frames until the accepting endpoint opens", async () => {
    const channel = new MessageChannel();
    const socket = new MessagePortWebSocket("ws://actor.test", channel.port1, false);
    const messages: MessagePortWebSocketData[] = [];
    socket.addEventListener("message", (event) => messages.push(event.data));

    channel.port2.postMessage({
      type: "message",
      data: new Uint8Array([7, 8, 9]).buffer,
    } satisfies MessagePortWebSocketWireMessage);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(socket.readyState).toBe(MessagePortWebSocket.CONNECTING);
    expect(messages).toEqual([]);

    socket.accept();
    await vi.waitFor(() => expect(messages).toHaveLength(1));
    const [message] = messages;
    expect(message).toBeInstanceOf(ArrayBuffer);
    if (!(message instanceof ArrayBuffer)) throw new TypeError("expected an ArrayBuffer frame");
    expect([...new Uint8Array(message)]).toEqual([7, 8, 9]);

    socket.close();
    channel.port2.close();
  });

  it.each([
    { name: "an unsupported frame", message: { type: "message", data: { unsupported: true } } },
    // A CloseEvent code is an unsigned short, so these would not arrive as sent.
    { name: "a close code above 65535", message: { type: "close", code: 70_000, reason: "" } },
    { name: "a negative close code", message: { type: "close", code: -1, reason: "" } },
  ])("closes on a malformed wire message: $name", async ({ message }) => {
    const channel = new MessageChannel();
    const socket = new MessagePortWebSocket("ws://actor.test", channel.port1);
    const closed = new Promise<CloseEvent>((resolve) => {
      socket.addEventListener("close", resolve, { once: true });
    });

    channel.port2.postMessage(message);

    await expect(closed).resolves.toMatchObject({
      code: 1002,
      reason: "Invalid MessagePort WebSocket message",
      wasClean: true,
    });
    channel.port2.close();
  });

  it("reports a throwing onmessage without skipping listeners or later frames", async () => {
    const { reported, restore } = captureReported();
    const channel = new MessageChannel();
    const socket = new MessagePortWebSocket("ws://actor.test", channel.port1, false);
    const arrived: unknown[] = [];
    channel.port1.addEventListener("message", (event) => arrived.push(event.data));
    const failure = new Error("onmessage failed");
    const handled: MessagePortWebSocketData[] = [];
    const listened: MessagePortWebSocketData[] = [];
    socket.onmessage = (event) => {
      handled.push(event.data);
      if (event.data === "first") throw failure;
    };
    socket.addEventListener("message", (event) => listened.push(event.data));
    try {
      for (const data of ["first", "second"]) {
        channel.port2.postMessage({ type: "message", data } satisfies MessagePortWebSocketWireMessage);
      }
      await vi.waitFor(() => expect(arrived).toHaveLength(2));
      socket.open();
      for (const data of ["third", "fourth"]) {
        channel.port2.postMessage({ type: "message", data } satisfies MessagePortWebSocketWireMessage);
      }

      const frames = ["first", "second", "third", "fourth"];
      await vi.waitFor(() => expect(listened).toEqual(frames));
      expect(handled).toEqual(frames);
      expect(reported).toEqual([failure]);
      expect(socket.readyState).toBe(MessagePortWebSocket.OPEN);
    } finally {
      restore();
      socket.close();
      channel.port2.close();
    }
  });

  it("dispatches a close that arrives while connecting and discards queued frames", async () => {
    const channel = new MessageChannel();
    const socket = new MessagePortWebSocket("ws://actor.test", channel.port1, false);
    const events: string[] = [];
    socket.addEventListener("message", (event) => events.push(`message ${String(event.data)}`));
    socket.addEventListener("close", (event) => events.push(`close ${event.code} ${event.reason}`));

    channel.port2.postMessage({ type: "message", data: "queued" } satisfies MessagePortWebSocketWireMessage);
    channel.port2.postMessage({
      type: "close",
      code: 4409,
      reason: "worker stopped",
    } satisfies MessagePortWebSocketWireMessage);
    await vi.waitFor(() => expect(socket.readyState).toBe(MessagePortWebSocket.CLOSED));
    socket.open();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(events).toEqual(["close 4409 worker stopped"]);
    channel.port2.close();
  });

  it("carries frames and close state in both directions", async () => {
    const channel = new MessageChannel();
    const left = new MessagePortWebSocket("ws://actor.test", channel.port1);
    const right = new MessagePortWebSocket("ws://actor.test", channel.port2);
    const received: MessagePortWebSocketData[] = [];
    const closed: CloseEvent[] = [];
    right.addEventListener("message", (event) => received.push(event.data));
    right.addEventListener("close", (event) => closed.push(event));
    await vi.waitFor(() => expect(left.readyState).toBe(MessagePortWebSocket.OPEN));

    left.send("hello");
    await vi.waitFor(() => expect(received).toEqual(["hello"]));

    left.close(1000, "finished");
    await vi.waitFor(() => expect(right.readyState).toBe(MessagePortWebSocket.CLOSED));
    expect(closed[0]).toMatchObject({ code: 1000, reason: "finished", wasClean: true });
  });

  it("bridges a runtime socket without exposing transport choreography", async () => {
    const channel = new MessageChannel();
    const bridge = new MessagePortWebSocket("ws://actor.test", channel.port1, false);
    const client = new MessagePortWebSocket("ws://actor.test", channel.port2);
    const runtime = new MemorySocket();
    const received: MessagePortWebSocketData[] = [];
    client.addEventListener("message", (event) => received.push(event.data));

    bridgeWebSocket(runtime, bridge);
    await vi.waitFor(() => expect(client.readyState).toBe(MessagePortWebSocket.OPEN));
    client.send("to actor");
    await vi.waitFor(() => expect(runtime.sent).toEqual(["to actor"]));

    runtime.receive("to client");
    await vi.waitFor(() => expect(received).toEqual(["to client"]));

    runtime.close(1000, "done");
    await vi.waitFor(() => expect(client.readyState).toBe(MessagePortWebSocket.CLOSED));
  });

  it("delivers state queued before the actor returns its WebSocket upgrade", async () => {
    const NativeRequest = globalThis.Request;
    const NativeResponse = globalThis.Response;
    installWebSocketUpgradeGlobals();
    const container = await socketContainer("message-port-websocket-test");
    const channel = new MessageChannel();
    const bridge = new MessagePortWebSocket("ws://actor.test", channel.port1, false);
    const client = new MessagePortWebSocket("ws://actor.test", channel.port2);
    try {
      const response = await container.run(() => {
        const pair = new container.globals.WebSocketPair();
        container.state.acceptWebSocket(pair[1]);
        pair[1].send("initial state");
        // The wire takes bytes. Even a Blob sent before the 101 must arrive as an ArrayBuffer.
        pair[1].send(new Uint8Array([1, 2]));
        pair[1].send(new Blob([new Uint8Array([3, 4])]));
        pair[1].send("ready");
        return new Response(null, { status: 101, webSocket: pair[0] });
      });
      await container.waitOutputLocks();
      const runtime = upgradeWebSocket(response)!;
      const received: MessagePortWebSocketData[] = [];
      client.addEventListener("message", (event) => received.push(event.data));

      bridgeWebSocket(runtime, bridge);
      await vi.waitFor(() =>
        expect(received).toEqual([
          "initial state",
          new Uint8Array([1, 2]).buffer,
          new Uint8Array([3, 4]).buffer,
          "ready",
        ]),
      );
    } finally {
      bridge.close();
      client.close();
      container.abort();
      globalThis.Request = NativeRequest;
      globalThis.Response = NativeResponse;
    }
  });

  it("refuses a runtime socket after its MessagePort transport closed", () => {
    const channel = new MessageChannel();
    const bridge = new MessagePortWebSocket("ws://actor.test", channel.port1, false);
    const runtime = new MemorySocket();
    bridge.close();

    bridgeWebSocket(runtime, bridge);

    expect(runtime.readyState).toBe(MessagePortWebSocket.CLOSED);
    channel.port2.close();
  });

  it("closes the runtime peer with the client's code and drops frames queued behind it", async () => {
    const container = await socketContainer("message-port-websocket-close");
    const pair = await container.run(() => {
      const sockets = new container.globals.WebSocketPair();
      sockets[1].accept();
      return sockets;
    });
    const peerCloses: number[] = [];
    pair[1].addEventListener("close", (event) => peerCloses.push(event.code));
    const channel = new MessageChannel();
    const bridge = new MessagePortWebSocket("ws://actor.test", channel.port1, false);
    const wire = recordWire(channel.port2);
    try {
      bridgeWebSocket(upgradeWebSocket(upgradeResponse(pair[0]))!, bridge);
      await container.run(() => pair[1].send("before close"));
      await vi.waitFor(() => expect(wire).toHaveLength(1));
      await container.run(() => {
        pair[1].send("queued behind the close");
        bridge.close(1008, "client left");
      });
      await container.drainWaitUntil();

      await vi.waitFor(() => expect(peerCloses).toEqual([1008]));
      expect(wire).toEqual([
        { type: "message", data: "before close" },
        { type: "close", code: 1008, reason: "client left" },
      ]);
    } finally {
      container.abort();
      channel.port2.close();
    }
  });

  // A host reports a peer that vanished, such as a chrome.runtime.Port that
  // disconnected with lastError, as a wire close of 1006. close() refuses that
  // code, so before the fix the bridge threw inside its listener.
  it.each([
    {
      name: "a wire close 1006",
      code: 1006,
      reason: "Could not establish connection. Receiving end does not exist.",
    },
    { name: "a wire close 1006 routed by connectMessagePortWebSocket()", code: 1006, reason: "gone", route: true },
    { name: "a wire close 1005", code: 1005, reason: "" },
    { name: "a wire close 1015", code: 1015, reason: "TLS handshake failed" },
    { name: "a wire close with reserved 1004", code: 1004, reason: "reserved" },
    { name: "a wire close with out-of-range 5000", code: 5000, reason: "" },
    { name: "a wire close 1000 with a 124-byte reason", code: 1000, reason: "x".repeat(124) },
    { name: "an unclean disconnect() with the valid code 1001", code: 1001, reason: "", disconnect: true },
  ])("ends the runtime pair abnormally on $name", async ({
    code,
    reason,
    route = false,
    disconnect = false,
  }) => {
    const { container, peer, bridge, runtime, actor, host } = await bridgedPair(
      `message-port-websocket-abnormal-${code}`,
      route,
    );
    try {
      if (disconnect) bridge.vanish(code, reason);
      else peer.postMessage({ type: "close", code, reason } satisfies MessagePortWebSocketWireMessage);

      // A dropped connection: the host's code and reason, unclean, closed, no handshake.
      const dropped = { code, reason, wasClean: false };
      await vi.waitFor(() =>
        expect(actor).toEqual([{ ...dropped, readyState: MessagePortWebSocket.CLOSED }]),
      );
      expect(host).toEqual([dropped]);
      expect(runtime.readyState).toBe(MessagePortWebSocket.CLOSED);
    } finally {
      container.abort();
      peer.close();
    }
  });

  it("keeps an empty close frame clean without sending reserved code 1005 over the port", async () => {
    const { container, peer, server, actor, host } = await bridgedPair("empty-close");
    try {
      const remote = new MessagePortWebSocket("ws://actor.test", peer);
      const closed = Promise.withResolvers<CloseEvent>();
      remote.addEventListener("close", closed.resolve);
      await container.run(() => server.close());
      await expect(closed.promise).resolves.toMatchObject({ code: 1000, reason: "", wasClean: true });
      const empty = { code: 1005, reason: "", wasClean: true };
      expect(host).toEqual([empty]);
      await vi.waitFor(() => {
        expect(actor).toEqual([{ ...empty, readyState: MessagePortWebSocket.CLOSED }]);
      });
    } finally {
      container.abort();
      peer.close();
    }
  });

  it("closes the runtime pair with a handshake on a wire close that close() accepts", async () => {
    const { container, peer, runtime, actor, host } = await bridgedPair(
      "message-port-websocket-clean-close",
    );
    try {
      peer.postMessage({ type: "close", code: 4000, reason: "bye" } satisfies MessagePortWebSocketWireMessage);

      // The actor's echo completes the handshake the host half started.
      const closed = { code: 4000, reason: "bye", wasClean: true };
      await vi.waitFor(() => {
        expect(actor).toEqual([{ ...closed, readyState: MessagePortWebSocket.CLOSED }]);
        expect(host).toEqual([closed]);
      });
      expect(runtime.readyState).toBe(MessagePortWebSocket.CLOSED);
    } finally {
      container.abort();
      peer.close();
    }
  });

  // One wire close must reach a hibernatable actor alike whether its socket is a
  // bridged pair half or a raw MessagePortWebSocket rehydrated after a Worker
  // restart. The rows also pin isCleanWireClose() to validateClose().
  it.each([
    { name: "1006", code: 1006, reason: "gone", wasClean: false },
    { name: "1005", code: 1005, reason: "", wasClean: false },
    { name: "1004", code: 1004, reason: "", wasClean: false },
    { name: "1015", code: 1015, reason: "", wasClean: false },
    { name: "999", code: 999, reason: "", wasClean: false },
    { name: "5000", code: 5000, reason: "", wasClean: false },
    { name: "1000 with a 124-byte reason", code: 1000, reason: "é".repeat(62), wasClean: false },
    { name: "4999 with a 123-byte reason", code: 4999, reason: `${"é".repeat(61)}x`, wasClean: true },
  ])("reports a wire close $name to a hibernatable actor alike, bridged or rehydrated", async ({
    code,
    reason,
    wasClean,
  }) => {
    // The socket is CLOSING inside webSocketClose, as after any peer close, and
    // the handler's reciprocal close() raises no second event.
    const expected = [[code, reason, wasClean, MessagePortWebSocket.CLOSING]];
    expect(await hibernatableClose(false, code, reason)).toEqual(expected);
    expect(await hibernatableClose(true, code, reason)).toEqual(expected);
  });

  it("drops what the actor queued behind its output lock when the peer vanishes", async () => {
    const input = new InputGate();
    const output = new OutputGate();
    const ctx = new IoContext(
      {
        getInputGate: () => input,
        getOutputGate: () => output,
        shutdownActorCache() {},
        assertCanSetAlarm() {},
      },
      { now: () => 0, afterDelay: () => new Promise<void>(() => {}) },
    );
    const registry = new HibernatableWebSocketRegistry(ctx, { message() {}, close() {}, error() {} });
    const pair = new registry.WebSocketPair();
    await ctx.run(() => pair[1].accept());
    const actor: CloseRecord[] = [];
    pair[1].addEventListener("close", ({ code, reason, wasClean }) => {
      actor.push({ code, reason, wasClean });
    });
    const runtime = upgradeWebSocket(upgradeResponse(pair[0]))!;
    const host: unknown[] = [];
    runtime.addEventListener("message", (event) => host.push((event as MessageEvent).data));
    runtime.addEventListener("close", () => host.push("close"));
    const channel = new MessageChannel();
    const wire = recordWire(channel.port2);
    bridgeWebSocket(runtime, new MessagePortWebSocket("ws://actor.test", channel.port1, false));
    const write = Promise.withResolvers<void>();
    void ctx.lockOutputWhile(write.promise);
    await ctx.run(() => {
      pair[1].send("queued");
      pair[1].close(4000, "actor closing");
    });

    channel.port2.postMessage({ type: "close", code: 1006, reason: "gone" } satisfies MessagePortWebSocketWireMessage);
    await vi.waitFor(() => expect(actor).toEqual([{ code: 1006, reason: "gone", wasClean: false }]));
    write.resolve();
    await ctx.drainWaitUntil();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // The pump still writes the frame and close it held, but the dropped
    // connection delivers neither.
    expect(actor).toHaveLength(1);
    expect(host).toEqual(["close"]);
    expect(wire).toEqual([]);
  });

  it("closes 1011 and rejects when no route matches", async () => {
    const channel = new MessageChannel();
    const bridge = new MessagePortWebSocket("ws://actor.test/missing", channel.port1, false);
    const wire = recordWire(channel.port2);

    await expect(
      connectMessagePortWebSocket(bridge, "ws://actor.test/missing", async () => null),
    ).rejects.toThrow("No WebSocket route matched http://actor.test/missing");
    await vi.waitFor(() =>
      expect(wire).toEqual([{ type: "close", code: 1011, reason: "No WebSocket route matched" }]),
    );
    channel.port2.close();
  });

  it.each([
    { name: "keeps a 123-byte refusal", refusal: "x".repeat(123), reason: "x".repeat(123) },
    { name: "drops a 124-byte refusal", refusal: "x".repeat(124), reason: "WebSocket upgrade rejected" },
    { name: "drops a non-ASCII refusal", refusal: "Non autorisé", reason: "WebSocket upgrade rejected" },
  ])(
    "closes 1008 and $name as the reason",
    async ({ refusal, reason }) => {
      const channel = new MessageChannel();
      const bridge = new MessagePortWebSocket("ws://actor.test", channel.port1, false);
      const wire = recordWire(channel.port2);

      await expect(
        connectMessagePortWebSocket(
          bridge,
          "ws://actor.test",
          async () => new Response(refusal, { status: 403 }),
        ),
      ).rejects.toThrow("WebSocket upgrade failed with 403 for http://actor.test/");
      await vi.waitFor(() => expect(wire).toEqual([{ type: "close", code: 1008, reason }]));
      channel.port2.close();
    },
  );

  it("closes 1011 and rethrows when routing throws", async () => {
    const failure = new Error("route failed");
    const channel = new MessageChannel();
    const bridge = new MessagePortWebSocket("ws://actor.test", channel.port1, false);
    const wire = recordWire(channel.port2);

    await expect(
      connectMessagePortWebSocket(bridge, "ws://actor.test", async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    await vi.waitFor(() =>
      expect(wire).toEqual([{ type: "close", code: 1011, reason: "WebSocket connection failed" }]),
    );
    channel.port2.close();
  });

  it("routes fetch-upgraded sockets and forwards a refusal reason to the client", async () => {
    const runtime = new MemorySocket();
    const requests: (readonly [string, string | null])[] = [];
    const route = async (request: Request): Promise<Response> => {
      requests.push([request.url, request.headers.get("Upgrade")]);
      return new URL(request.url).pathname === "/refused"
        ? new Response("Unauthorized", { status: 401 })
        : upgradeResponse(runtime);
    };
    const refusedChannel = new MessageChannel();
    const refused = new MessagePortWebSocket("ws://actor.test/refused", refusedChannel.port1, false);
    const refusal = new Promise<CloseEvent>((resolve) => {
      refused.addEventListener("close", resolve, { once: true });
    });
    const channel = new MessageChannel();
    const client = new MessagePortWebSocket("wss://actor.test/agents/counter", channel.port1);

    await expect(
      connectMessagePortWebSocket(
        new MessagePortWebSocket("ws://actor.test/refused", refusedChannel.port2, false),
        "ws://actor.test/refused",
        route,
      ),
    ).rejects.toThrow("WebSocket upgrade failed with 401 for http://actor.test/refused");
    await expect(refusal).resolves.toMatchObject({ code: 1008, reason: "Unauthorized" });

    await connectMessagePortWebSocket(
      new MessagePortWebSocket("wss://actor.test/agents/counter", channel.port2, false),
      "wss://actor.test/agents/counter",
      route,
    );
    await vi.waitFor(() => expect(client.readyState).toBe(MessagePortWebSocket.OPEN));
    client.send("request");
    await vi.waitFor(() => expect(runtime.sent).toEqual(["request"]));
    expect(requests).toEqual([
      ["http://actor.test/refused", "websocket"],
      ["https://actor.test/agents/counter", "websocket"],
    ]);
    client.close();
  });
});
