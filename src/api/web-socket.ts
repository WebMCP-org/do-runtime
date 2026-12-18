/**
 * ← workerd `src/workerd/api/web-socket.{h,c++}` — classic and hibernatable
 * socket delivery over the actor's input/output gates.
 *
 * The runtime owns the WebSocket object produced by `WebSocketPair`; embedders
 * still own network transports supplied as `RawWebSocket`s. Hibernation state is
 * per container and can be mirrored through `HibernationHost` for reconstruction.
 */

import { atCheckpointEnd, type IoContext } from "../io/io-context";
import type { CriticalSection } from "../io/io-gate";
import { deserializeValue, serializeValue } from "./actor-state";
import { platformWebSocket } from "./platform";
import { observeWorkerOperation } from "./cloudflare-workers";

export interface RawWebSocket {
  addEventListener(type: string, listener: (event: Event) => void): void;
  send(data: string | ArrayBufferLike | ArrayBufferView | Blob): void;
  close(code?: number, reason?: string): void;
  readonly readyState?: number;
  /** Bytes the transport still holds after send() returns, when available. */
  readonly bufferedAmount?: number;
  binaryType?: string;
}

export interface HibernationHost {
  /** Retained auto-response configuration, restored before actor construction. */
  readonly autoResponsePair: { request: string; response: string } | null;
  accepted(socket: RawWebSocket, tags: readonly string[]): void;
  attachment(socket: RawWebSocket, bytes: Uint8Array | null): void;
  autoResponse(pair: { request: string; response: string } | null): void;
  autoResponseTimestamp(socket: RawWebSocket, timestamp: number): void;
  closed(socket: RawWebSocket): void;
}

export type RehydratedWebSocket = {
  socket: RawWebSocket;
  tags?: readonly string[];
  attachment?: Uint8Array;
  autoResponseTimestamp?: number;
};

type WebSocketPairConstructor = typeof WebSocketPair;

class WebSocketRequestResponsePairImpl implements WebSocketRequestResponsePair {
  readonly #request: string;
  readonly #response: string;

  constructor(request: string, response: string) {
    this.#request = String(request);
    this.#response = String(response);
  }

  get request(): string {
    return this.#request;
  }

  get response(): string {
    return this.#response;
  }
}

const RuntimeWebSocketRequestResponsePair: typeof WebSocketRequestResponsePair =
  new Proxy(WebSocketRequestResponsePairImpl, {
    apply(): never {
      throw new TypeError(
        "Failed to construct 'WebSocketRequestResponsePair': Please use the 'new' operator, this DOM object constructor cannot be called as a function.",
      );
    },
  });

export { RuntimeWebSocketRequestResponsePair as WebSocketRequestResponsePair };

type RuntimeWebSocketPair = {
  0: AcceptedWebSocket;
  1: AcceptedWebSocket;
};

/** Host adoption must install a single read loop, even across different actors. */
export const ALREADY_ACCEPTED_MESSAGE =
  "acceptWebSocket(): this socket has already been accepted by an actor. A socket's frames are " +
  "delivered by exactly one read loop, and a second accept would deliver them under two gates.";

const HIBERNATION_ALREADY_ACCEPTED_MESSAGE =
  "Cannot call `acceptWebSocket()` if the WebSocket was already accepted via `accept()`";
const HIBERNATION_AFTER_ACCEPT_MESSAGE =
  "Can't accept() WebSocket after enabling hibernation.";
const HIBERNATION_PAIR_USED_MESSAGE =
  "Cannot call `acceptWebSocket()` on this WebSocket because its pair has already been accepted or used in a Response.";

// ← workerd 46d3b421. The two limits are independent.
const MAX_CLASSIC_SOCKETS = 32_768;
const MAX_HIBERNATABLE_SOCKETS = 32_768;
const MAX_TAGS = 10;
const MAX_TAG_LENGTH = 256;
const MAX_ATTACHMENT_BYTES = 16_384;
const MAX_AUTO_RESPONSE_BYTES = 2_048;
const MAX_EVENT_TIMEOUT = 604_800_000;
const MAX_CLOSE_REASON_BYTES = 123;

const WEB_SOCKET_READY_STATES = {
  READY_STATE_CONNECTING: 0,
  READY_STATE_OPEN: 1,
  READY_STATE_CLOSING: 2,
  READY_STATE_CLOSED: 3,
  CONNECTING: 0,
  OPEN: 1,
  CLOSING: 2,
  CLOSED: 3,
} as const;

const textEncoder = new TextEncoder();

const SOCKET_EVENTS = ["open", "message", "close", "error"] as const;
type SocketEvent = (typeof SOCKET_EVENTS)[number];

type PairState = {
  used: boolean;
  /** One half went out in a Response, so the other half's peer is the network. */
  coupled?: true;
  /** Both halves, so coupling one can settle what the other already wrote. */
  halves?: readonly [AcceptedWebSocket, AcceptedWebSocket];
};

type SocketAcceptance =
  | { mode: "classic" }
  | { mode: "hibernatable"; registry: HibernatableWebSocketRegistry; tags: readonly string[] };

type ClassicSlot = WeakRef<AcceptedWebSocket>;

type SocketDelivery =
  | { mode: "pending" }
  | { mode: "classic"; criticalSection: CriticalSection | undefined }
  | { mode: "hibernatable"; registry: HibernatableWebSocketRegistry };

type SocketMetadata = {
  accepted?: SocketAcceptance;
  attachment?: Uint8Array;
  /** The actor's gated side of a host transport, kept across registries. */
  wrapper?: AcceptedWebSocket;
  /**
   * ← `HibernatableReleaseState` set by `initiateHibernatableRelease()`
   * (`web-socket.c++:1665`), which `sendHibernatableWebSocketClose` calls right
   * before the JS `webSocketClose` handler (`global-scope.c++:995-1000`).
   */
  closeDispatched?: true;
  /**
   * A pair half's own close is written and its completion not yet observed.
   * See `ownCloseWritten()`.
   */
  ownCloseCompletion?: "pending";
  /**
   * ← `native.state.init<Released>()` in `tryReleaseNative()` (`web-socket.c++:1430-1438`).
   * After this `getTags()` no longer finds an accepted socket.
   */
  released?: true;
};

/**
 * ← the pump continuation (`web-socket.c++:1202-1233`). It releases a
 * hibernatable socket only when it runs after the close event was dispatched:
 * `closedIncoming` and the release state are both set by
 * `initiateHibernatableRelease()`. The other `tryReleaseNative()` callers are
 * not reached by a hibernatable socket that closed cleanly: a disconnect
 * without a Close frame (`:910`), `send()`/`close()` in the error state
 * (`:936`, `:1030`), and the `accept()` read loop (`:1553`). A continuation
 * that ran earlier released nothing, and no later one comes, so the socket
 * stays accepted with its tags.
 *
 * When the continuation runs is a property of the transport, measured against
 * raw workerd 1.20261031.1 (docs/workerd-sync.md):
 *
 * - A network transport's write completes at once and its continuation is the
 *   next turn. The peer's echo takes longer, so own close then echo leaves the
 *   socket accepted, and a close sent from `webSocketClose` releases it. A pair
 *   whose other half went out in a Response (`coupleToHost()`) is one of these:
 *   its peer is the network.
 * - A `WebSocketPair` write completes when the other half reads it, inside the
 *   same isolate, and the continuation lands after this socket's next
 *   hibernation event. That event is the echo when nothing is queued ahead of
 *   it, which releases the socket; a message ahead of the echo takes it, and
 *   the socket stays accepted.
 */
function ownCloseWritten(state: SocketMetadata, pair: boolean): void {
  if (pair && state.closeDispatched === undefined) {
    state.ownCloseCompletion = "pending";
    return;
  }
  atCheckpointEnd(() => {
    completeOwnClose(state);
  });
}

function completeOwnClose(state: SocketMetadata): void {
  delete state.ownCloseCompletion;
  if (state.closeDispatched !== undefined) state.released = true;
}

/** Raw listeners follow transport ownership without retaining a released actor wrapper. */
type SocketReceiver = { socket: AcceptedWebSocket; reading?: Promise<void> };

const metadata = new WeakMap<object, SocketMetadata>();

function socketMetadata(socket: object): SocketMetadata {
  let value = metadata.get(socket);
  if (value === undefined) {
    value = {};
    metadata.set(socket, value);
  }
  return value;
}

function isRawWebSocket(value: unknown): value is RawWebSocket {
  return (
    typeof value === "object" &&
    value !== null &&
    "addEventListener" in value &&
    typeof value.addEventListener === "function" &&
    "send" in value &&
    typeof value.send === "function" &&
    "close" in value &&
    typeof value.close === "function"
  );
}

function requireWebSocket(value: unknown, operation: string): RawWebSocket {
  if (!isRawWebSocket(value)) {
    throw new TypeError(
      `Failed to execute '${operation}' on 'WebSocket': parameter 1 is not of type 'WebSocket'.`,
    );
  }
  return value;
}

function serializeAttachment(socket: RawWebSocket, value: unknown): void {
  try {
    structuredClone(value);
  } catch (error) {
    if (error instanceof DOMException && error.name === "DataCloneError") {
      throw new DOMException(
        error.message.replace(/^Failed to execute 'structuredClone' on '[^']+': /, ""),
        "DataCloneError",
      );
    }
    throw error;
  }
  const bytes = serializeValue(value);
  // ponytail: the local codec's string envelope is seven bytes wider than V8's;
  // replace this size adapter if the package adopts V8 wire bytes.
  const measuredBytes =
    typeof value === "string" ? textEncoder.encode(value).byteLength + 5 : bytes.byteLength;
  if (measuredBytes > MAX_ATTACHMENT_BYTES) {
    throw new Error(
      `A WebSocket 'attachment' cannot be larger than ${MAX_ATTACHMENT_BYTES} bytes.'attachment' was ${measuredBytes} bytes.`,
    );
  }
  const state = socketMetadata(socket);
  state.attachment = bytes;
  if (state.accepted?.mode === "hibernatable") {
    state.accepted.registry.attachmentChanged(socket, bytes);
  }
}

function deserializeAttachment(socket: RawWebSocket): unknown {
  const attachment = socketMetadata(socket).attachment;
  if (attachment === undefined) return null;
  return deserializeValue("WebSocket attachment", attachment);
}

function serializeAttachmentMethod(this: unknown, value?: unknown): void {
  if (arguments.length === 0) {
    throw new TypeError(
      "Failed to execute 'serializeAttachment' on 'WebSocket': parameter 1 is not of type 'Value'.",
    );
  }
  serializeAttachment(requireWebSocket(this, "serializeAttachment"), value);
}

function deserializeAttachmentMethod(this: unknown): unknown {
  return deserializeAttachment(requireWebSocket(this, "deserializeAttachment"));
}

function cloneMessageData(data: unknown): string | ArrayBuffer | Blob {
  if (typeof data === "string") return data;
  // The wire carries the Blob's bytes, independent of shadowed size or read methods.
  if (data instanceof Blob) return Blob.prototype.slice.call(data);
  if (data instanceof ArrayBuffer) return data.slice(0);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice().buffer;
  }
  return String(data);
}

function payloadBytes(message: string | ArrayBuffer | Blob): number {
  if (typeof message === "string") return textEncoder.encode(message).byteLength;
  return message instanceof Blob ? message.size : message.byteLength;
}

class MemoryWebSocketEndpoint extends EventTarget implements RawWebSocket {
  peer!: MemoryWebSocketEndpoint;
  #sentClose = false;
  bufferedAmount = 0;

  // AcceptedWebSocket already took an owned snapshot before queuing.
  send(data: string | ArrayBuffer | Blob, bytes = payloadBytes(data)): void {
    if (this.#sentClose) return;
    this.bufferedAmount += bytes;
    this.peer.dispatchEvent(new MessageEvent("message", { data }));
  }

  // A pair drains as the peer reads, even if accept() came after send().
  consumed(event: MessageEvent<string | ArrayBuffer>): void {
    this.peer.bufferedAmount -= payloadBytes(event.data);
  }

  // A close frame without a body is reported as 1005. Applications cannot send
  // that reserved code explicitly (LegacyWebSocketAdapter::close).
  close(code = 1005, reason = ""): void {
    if (this.#sentClose) return;
    this.#sentClose = true;
    this.peer.dispatchEvent(new CloseEvent("close", { code, reason, wasClean: true }));
  }

  /** Drop the connection: each end that has not heard a close hears this one, unclean. */
  abort(code: number, reason: string): void {
    const unheard = [this.peer, this].filter((end) => !end.peer.#sentClose);
    this.#sentClose = true;
    this.peer.#sentClose = true;
    for (const end of unheard) {
      end.dispatchEvent(new CloseEvent("close", { code, reason, wasClean: false }));
    }
  }
}

/**
 * `bridgeWebSocket()` reports its transport's close through this realm-shared
 * key rather than an import, which keeps the runtime out of the
 * `browser/message-port-websocket` entry.
 */
const TRANSPORT_CLOSED = Symbol.for("@mcp-b/do-runtime/web-socket-transport-closed");

/** One public socket identity, in classic or hibernatable mode after acceptance. */
export class AcceptedWebSocket extends EventTarget implements RawWebSocket, WebSocket {
  static readonly READY_STATE_CONNECTING = WEB_SOCKET_READY_STATES.READY_STATE_CONNECTING;
  static readonly READY_STATE_OPEN = WEB_SOCKET_READY_STATES.READY_STATE_OPEN;
  static readonly READY_STATE_CLOSING = WEB_SOCKET_READY_STATES.READY_STATE_CLOSING;
  static readonly READY_STATE_CLOSED = WEB_SOCKET_READY_STATES.READY_STATE_CLOSED;
  static readonly CONNECTING = WEB_SOCKET_READY_STATES.CONNECTING;
  static readonly OPEN = WEB_SOCKET_READY_STATES.OPEN;
  static readonly CLOSING = WEB_SOCKET_READY_STATES.CLOSING;
  static readonly CLOSED = WEB_SOCKET_READY_STATES.CLOSED;

  declare readonly READY_STATE_CONNECTING: 0;
  declare readonly READY_STATE_OPEN: 1;
  declare readonly READY_STATE_CLOSING: 2;
  declare readonly READY_STATE_CLOSED: 3;
  declare readonly CONNECTING: 0;
  declare readonly OPEN: 1;
  declare readonly CLOSING: 2;
  declare readonly CLOSED: 3;
  #queuedBytes = 0;
  readonly extensions = "";
  readonly protocol = "";
  readonly url = "";

  #ctx: IoContext | undefined;
  readonly #socket: RawWebSocket;
  readonly #pairState: PairState | undefined;
  readonly #receiver: SocketReceiver;
  #released = false;
  #delivery: SocketDelivery = { mode: "pending" };
  #pump: Promise<void> = Promise.resolve();
  #pending: { type: SocketEvent; event: Event }[] = [];
  #readyState: WebSocket["readyState"] = AcceptedWebSocket.OPEN;
  #ownClose = false;
  #allowHalfOpen = false;
  #classicSlot: ClassicSlot | undefined;
  #peerClose = false;
  #binaryType: "blob" | "arraybuffer" = "blob";

  declare onopen: WebSocket["onopen"];
  declare onmessage: WebSocket["onmessage"];
  declare onclose: WebSocket["onclose"];
  declare onerror: WebSocket["onerror"];
  #handlers?: Partial<Record<SocketEvent, object>>;

  // ← workerd 7e5a277b, EventTarget::setEventHandlerAttribute. The listener
  // owns a position, independent of the current function's identity. Replacing
  // the function keeps that position. Clearing the attribute gives it up.
  static {
    for (const type of SOCKET_EVENTS) {
      Object.defineProperty(this.prototype, `on${type}`, {
        configurable: true,
        enumerable: true,
        get(this: AcceptedWebSocket) {
          return this.#handlers?.[type] ?? null;
        },
        set(this: AcceptedWebSocket, value: unknown) {
          if (typeof value === "function" || (typeof value === "object" && value !== null)) {
            this.#handlers ??= {};
            if (this.#handlers[type] === undefined) {
              this.removeEventListener(type, this.#invokeHandler);
              this.addEventListener(type, this.#invokeHandler);
            }
            this.#handlers[type] = value;
          } else if (this.#handlers?.[type] !== undefined) {
            delete this.#handlers[type];
            this.removeEventListener(type, this.#invokeHandler);
          }
        },
      });
    }
  }

  #invokeHandler(event: Event): void {
    try {
      const type = event.type as SocketEvent;
      const handler = this.#handlers?.[type] ?? this[`on${type}`];
      if (typeof handler !== "function") return;
      // JSG passes the global object as the receiver (socketHandlerPosition).
      if (Reflect.apply(handler, globalThis, [event]) === true) event.preventDefault();
    } catch (error) {
      // EventTarget reports throws to the host. Keep actor failures on the
      // same waitUntil channel as the rest of the gated delivery.
      if (this.#ctx === undefined) throw error;
      this.#ctx.addWaitUntil(Promise.reject(error));
    }
  }

  constructor(
    ctx: IoContext | undefined,
    socket: RawWebSocket,
    pairState?: PairState,
    receiver?: SocketReceiver,
  ) {
    super();
    this.#ctx = ctx;
    this.#socket = socket;
    this.#pairState = pairState;
    this.#receiver = receiver ?? { socket: this };
    this.#receiver.socket = this;
    // ← EventTarget::dispatchEventImpl. An own property that bypasses the
    // setter runs before ordinary listeners. The first assignment through
    // the setter moves this listener to its registration position.
    for (const type of SOCKET_EVENTS) super.addEventListener(type, this.#invokeHandler);
    if (pairState === undefined && ctx !== undefined) this.#enableClassic();
    if (receiver === undefined) {
      const target = this.#receiver;
      for (const type of SOCKET_EVENTS) {
        socket.addEventListener(type, (event: Event) => {
          target.socket.#read(type, event);
        });
      }
    }
  }

  get readyState(): WebSocket["readyState"] {
    return this.#readyState;
  }

  get bufferedAmount(): number {
    if (this.#released) return 0;
    return this.#queuedBytes + (this.#socket.bufferedAmount ?? 0);
  }

  get binaryType(): "blob" | "arraybuffer" {
    return this.#binaryType;
  }

  set binaryType(value: "blob" | "arraybuffer") {
    if (value === "blob" || value === "arraybuffer") this.#binaryType = value;
  }

  accept(options?: WebSocketAcceptOptions): void {
    if (this.#released) {
      throw new TypeError("Can't accept() WebSocket that was already used in a response.");
    }
    if (this.#delivery.mode === "hibernatable") {
      throw new TypeError(HIBERNATION_AFTER_ACCEPT_MESSAGE);
    }
    // ← LegacyWebSocketAdapter::accept. Repeated calls keep the original options.
    if (this.#delivery.mode === "classic") return;
    this.#enableClassic(options?.allowHalfOpen ?? false);
    this.#markPairUsed();
  }

  #requireAccepted(): void {
    if (this.#delivery.mode === "pending" && this.#ctx !== undefined) {
      throw new TypeError(
        "You must call one of accept() or state.acceptWebSocket() on this WebSocket before sending messages.",
      );
    }
  }

  send(data: string | ArrayBufferLike | ArrayBufferView | Blob): void {
    if (this.#released) return;
    if (this.#ownClose && !this.#ctx?.isAborted()) {
      throw new TypeError("Can't call WebSocket send() after close().");
    }
    this.#requireAccepted();
    const message = cloneMessageData(data);
    const bytes = payloadBytes(message);
    this.#queuedBytes += bytes;
    // A hibernation handler can write back on a pair until it replies with close.
    if (this.#readyState === AcceptedWebSocket.CLOSED) return;
    if (this.#peerClose && this.#pairState === undefined) return;
    this.#markPairUsed();
    this.#enqueue(() => {
      if (this.#socket instanceof MemoryWebSocketEndpoint) this.#socket.send(message, bytes);
      else this.#socket.send(message);
      this.#queuedBytes -= bytes;
    });
  }

  /** Internal hibernation replies share the pump without waiting on unrelated storage. */
  sendAutoResponse(message: string): void {
    if (this.#released || this.#readyState >= AcceptedWebSocket.CLOSING) return;
    this.#enqueue(() => this.#socket.send(message), Promise.resolve());
  }

  close(code?: number, reason?: string): void {
    if (this.#released) return;
    // workerd validates even a repeated close before consulting readyState.
    if (this.#delivery.mode === "hibernatable" || this.#pairState !== undefined) {
      validateClose(code, reason);
    }
    if (this.#readyState === AcceptedWebSocket.CLOSED || this.#ownClose) return;
    this.#requireAccepted();
    this.#markPairUsed();
    this.#ownClose = true;
    this.#readyState = this.#peerClose ? AcceptedWebSocket.CLOSED : AcceptedWebSocket.CLOSING;
    this.#enqueue(() => {
      this.#socket.close(code, reason);
      if (this.#peerClose) this.#releaseClassic();
      if (this.#delivery.mode === "hibernatable") {
        ownCloseWritten(
          socketMetadata(this),
          this.#socket instanceof MemoryWebSocketEndpoint && this.#pairState?.coupled !== true,
        );
      }
    });
  }

  /**
   * The host transport under this socket closed. A clean close with a code and
   * reason `close()` accepts closes the socket with a handshake. Any other, such
   * as the 1006 a host reports for a vanished MessagePort peer, drops a pair's
   * connection instead of throwing: each half that has not heard a close
   * receives it verbatim and unclean.
   */
  [TRANSPORT_CLOSED](code: number, reason: string, wasClean = true): void {
    const socket = this.#socket;
    const dropped = !wasClean || !isValidClose(code, reason);
    if (dropped && !this.#released && socket instanceof MemoryWebSocketEndpoint) {
      socket.abort(code, reason);
      return;
    }
    this.close(code, reason);
  }

  serializeAttachment(value: unknown): void {
    if (arguments.length === 0) serializeAttachmentMethod.call(this);
    else serializeAttachment(this, value);
  }

  deserializeAttachment(): unknown {
    return deserializeAttachment(this);
  }

  acceptHibernation(registry: HibernatableWebSocketRegistry): void {
    if (this.#delivery.mode !== "pending") {
      throw new Error(HIBERNATION_ALREADY_ACCEPTED_MESSAGE);
    }
    // ← DurableObjectState::acceptWebSocket requires the peer to be awaiting coupling.
    if (this.#ctx === undefined || this.#pairState?.used) {
      throw new Error(HIBERNATION_PAIR_USED_MESSAGE);
    }
    this.#markPairUsed();
    this.#activateHibernation(registry, this.#ctx);
  }

  rehydrateHibernation(registry: HibernatableWebSocketRegistry, ctx: IoContext): void {
    this.#activateHibernation(registry, ctx);
  }

  #activateHibernation(registry: HibernatableWebSocketRegistry, ctx: IoContext): void {
    this.#releaseClassic();
    this.#ctx = ctx;
    this.#delivery = { mode: "hibernatable", registry };
    this.#pending = [];
  }

  markUsedInResponse(): void {
    this.#markPairUsed();
  }

  /** Move the transport into a host wrapper; actor-retained references become inert. */
  coupleToHost(): AcceptedWebSocket {
    if (this.#released) {
      throw new TypeError("Can't return WebSocket that was already used in a response.");
    }
    if (this.#delivery.mode !== "pending") {
      const method = this.#delivery.mode === "hibernatable" ? "acceptWebSocket" : "accept";
      throw new TypeError(`Can't return WebSocket in a Response after calling ${method}().`);
    }
    const host = new AcceptedWebSocket(undefined, this.#socket, this.#pairState, this.#receiver);
    host.#pending = this.#pending;
    host.#readyState = this.#readyState;
    host.#ownClose = this.#ownClose;
    host.#peerClose = this.#peerClose;
    // This half now carries wire frames to the host, including MessagePorts.
    host.#binaryType = "arraybuffer";
    this.#markPairUsed();
    if (this.#pairState !== undefined) {
      this.#pairState.coupled = true;
      // ← the coupling pump starts reading as the Response goes out, so a close
      // the other half wrote before this point completes now, ahead of the echo
      // the host sends once it accepts, not when its next event arrives. Raw
      // workerd keeps the tags through the echo of such a close
      // (docs/workerd-sync.md, close before the Response is returned).
      const other = this.#pairState.halves?.find((half) => half !== this);
      const state = other === undefined ? undefined : socketMetadata(other);
      if (state?.ownCloseCompletion !== undefined) completeOwnClose(state);
    }
    this.#released = true;
    this.#ctx = undefined;
    this.#pending = [];
    this.#readyState = AcceptedWebSocket.CLOSED;
    return host;
  }

  #markPairUsed(): void {
    if (this.#pairState !== undefined) this.#pairState.used = true;
  }

  // One abort hook per actor. Neither the hook nor the quota should keep
  // an otherwise unreachable pair alive. A completed handshake returns
  // the slot immediately, even when the application keeps its wrapper.
  static readonly #classic = new WeakMap<IoContext, {
    live: Set<ClassicSlot>;
    collected: FinalizationRegistry<ClassicSlot>;
  }>();

  static #claimClassic(ctx: IoContext, socket: AcceptedWebSocket): ClassicSlot {
    if (ctx.isAborted()) throw ctx.getAbortReason();
    let slots = this.#classic.get(ctx);
    if (slots === undefined) {
      const live = new Set<ClassicSlot>();
      slots = { live, collected: new FinalizationRegistry((slot) => live.delete(slot)) };
      this.#classic.set(ctx, slots);
      void ctx.onAbort().catch(() => {
        for (const slot of live) {
          const current = slot.deref();
          if (!current) continue;
          try {
            current.#dropWith(ctx);
          } catch (error) {
            // A host transport can throw from close(). Drop the other sockets too.
            ctx.addWaitUntil(Promise.reject(error));
          }
        }
        live.clear();
      });
    }
    if (slots.live.size >= MAX_CLASSIC_SOCKETS) {
      throw new Error(
        `only ${MAX_CLASSIC_SOCKETS} non-hibernatable websockets can be open on a single Durable Object instance`,
      );
    }
    const slot = new WeakRef(socket);
    slots.live.add(slot);
    slots.collected.register(socket, slot, slot);
    return slot;
  }

  #releaseClassic(): void {
    if (!this.#classicSlot || !this.#ctx) return;
    const slots = AcceptedWebSocket.#classic.get(this.#ctx)!;
    slots.live.delete(this.#classicSlot);
    slots.collected.unregister(this.#classicSlot);
    this.#classicSlot = undefined;
  }

  #enableClassic(allowHalfOpen = false): void {
    const ctx = this.#ctx;
    if (ctx) this.#classicSlot = AcceptedWebSocket.#claimClassic(ctx, this);
    this.#allowHalfOpen = allowHalfOpen;
    const delivery: SocketDelivery = {
      mode: "classic",
      criticalSection: ctx?.getCriticalSection(),
    };
    this.#delivery = delivery;
    socketMetadata(this).accepted = { mode: "classic" };
    const pending = this.#pending;
    this.#pending = [];
    for (const item of pending) {
      this.#deliverClassic(item.type, item.event, delivery.criticalSection);
    }
  }

  /**
   * Pair halves perform the WebSocket close handshake in-memory. An
   * embedder-supplied raw socket owns its own protocol and only reports.
   * A dropped connection leaves nobody to answer.
   */
  #answerPeerClose(event: CloseEvent): void {
    if (
      this.#pairState === undefined ||
      !event.wasClean ||
      event.code === 1006 ||
      event.code === 1015
    ) {
      this.#readyState = AcceptedWebSocket.CLOSED;
      this.#releaseClassic();
    } else if (!this.#allowHalfOpen) {
      if (event.code === 1005) this.close();
      else this.close(event.code, event.reason);
    }
  }

  /**
   * ← a classic socket is owned by its `IoContext`, and tearing the context down
   * drops the connection. Without this an aborted actor's socket stays OPEN while
   * `#enqueue` discards every write, and a caller that kept it waits forever.
   * A socket that moved on (to a host, to hibernation, to another context) is
   * no longer this context's to drop.
   */
  #dropWith(ctx: IoContext): void {
    if (this.#ctx !== ctx || this.#delivery.mode !== "classic") return;
    this.#releaseClassic();
    if (this.#readyState === AcceptedWebSocket.CLOSED) return;
    this.#readyState = AcceptedWebSocket.CLOSED;
    this.#ownClose = true;
    const socket = this.#socket;
    if (socket instanceof MemoryWebSocketEndpoint) socket.abort(1006, "");
    else socket.close();
  }

  // Blob reads in the JS host can take several turns. Keep later frames
  // (including close) behind the read, following the receiver if it moves
  // into a Response in the meantime. Other traffic stays synchronous.
  #read(type: SocketEvent, event: Event): void {
    const target = this.#receiver;
    const data: unknown = type === "message" ? (event as MessageEvent).data : undefined;
    // Host transports may reuse a view as soon as their listener returns.
    // Pair frames already own a snapshot taken at send().
    if (
      !(this.#socket instanceof MemoryWebSocketEndpoint) &&
      (ArrayBuffer.isView(data) || data instanceof ArrayBuffer)
    ) {
      event = messageEvent(event as MessageEvent, cloneMessageData(data));
    }
    if (target.reading === undefined && !(data instanceof Blob)) {
      this.#receive(type, event);
      return;
    }
    const read = async () => {
      if (data instanceof Blob) {
        const bytes = await Blob.prototype.arrayBuffer.call(data);
        event = messageEvent(event as MessageEvent, bytes);
      }
      target.socket.#receive(type, event);
    };
    const reading = (target.reading ?? Promise.resolve())
      .then(read)
      .catch(() => target.socket.#receive("error", new Event("error")));
    target.reading = reading;
    const complete = reading.then(() => {
      if (target.reading === reading) delete target.reading;
    });
    this.#ctx?.addWaitUntil(complete);
  }

  #receive(type: SocketEvent, event: Event): void {
    const delivery = this.#delivery;
    if (delivery.mode === "pending") this.#pending.push({ type, event });
    else if (delivery.mode === "classic") {
      this.#deliverClassic(type, event, delivery.criticalSection);
    } else {
      this.#beginDelivery(type, event);
      delivery.registry.receive(this, type, event);
    }
  }

  #beginDelivery(type: SocketEvent, event: Event): void {
    if (type === "message" && this.#socket instanceof MemoryWebSocketEndpoint) {
      this.#socket.consumed(event as MessageEvent);
    }
    if (type !== "close") return;
    if (this.#ownClose) {
      this.#readyState = AcceptedWebSocket.CLOSED;
      this.#releaseClassic();
    } else {
      this.#peerClose = true;
      this.#readyState = AcceptedWebSocket.CLOSING;
      if (this.#delivery.mode === "classic") this.#answerPeerClose(event as CloseEvent);
    }
  }

  #deliverClassic(
    type: SocketEvent,
    event: Event,
    criticalSection: CriticalSection | undefined,
  ): void {
    const deliver = (): void => {
      // The read loop advances under the input gate. Earlier message handlers
      // can still send replies even if the raw close frame is already queued.
      this.#beginDelivery(type, event);
      this.dispatchEvent(cloneEventFor(type, event, this.#binaryType));
    };
    const ctx = this.#ctx;
    if (ctx === undefined) queueMicrotask(deliver);
    // An aborted context refuses `run()`; the frame has nobody left to deliver to.
    else if (!ctx.isAborted()) ctx.addWaitUntil(ctx.run(deliver, { input: criticalSection }));
  }

  #enqueue(write: () => void, outputLock?: Promise<void>): void {
    const ctx = this.#ctx;
    if (ctx === undefined) {
      write();
      return;
    }
    const lock = outputLock ?? ctx.waitForOutputLocks();
    this.#pump = this.#pump.then(async () => {
      await lock;
      // A constructor can enqueue messages and then fail before the gate releases.
      if (this.#released || ctx.isAborted()) return;
      write();
    });
    ctx.addWaitUntil(this.#pump);
  }
}

for (const [name, value] of Object.entries(WEB_SOCKET_READY_STATES)) {
  Object.defineProperty(AcceptedWebSocket.prototype, name, { value, enumerable: true });
}

type HandlerDispatch = {
  message(socket: RawWebSocket, message: string | ArrayBuffer): unknown;
  close(socket: RawWebSocket, code: number, reason: string, wasClean: boolean): unknown;
  error(socket: RawWebSocket, error: unknown): unknown;
};

type RegistryEntry = {
  /** What the actor holds: a pair half, or the gated wrapper of a host transport. */
  readonly socket: AcceptedWebSocket;
  /** The identity hibernation hosts mirror. */
  readonly raw: RawWebSocket;
  readonly tags: string[];
  autoResponseTimestamp?: number;
};

export class HibernatableWebSocketRegistry {
  readonly #ctx: IoContext;
  readonly #dispatch: HandlerDispatch;
  readonly #host: HibernationHost | undefined;
  readonly #entries: RegistryEntry[] = [];
  #autoResponse: WebSocketRequestResponsePair | null = null;
  #eventTimeout: number | null = null;
  #pairConstructor: WebSocketPairConstructor | undefined;

  constructor(
    ctx: IoContext,
    dispatch: HandlerDispatch,
    host?: HibernationHost,
    rehydrated: readonly RehydratedWebSocket[] = [],
  ) {
    this.#ctx = ctx;
    this.#dispatch = dispatch;
    this.#host = host;
    const pair = host?.autoResponsePair;
    if (pair != null) {
      this.setWebSocketAutoResponse(new RuntimeWebSocketRequestResponsePair(pair.request, pair.response));
    }
    for (const value of rehydrated) this.#rehydrate(value);
  }

  get WebSocketPair(): WebSocketPairConstructor {
    this.#pairConstructor ??= new Proxy(
      class WebSocketPair {
        declare readonly 0: WebSocket;
        declare readonly 1: WebSocket;
      },
      { construct: () => this.#createPair() },
    );
    return this.#pairConstructor;
  }

  acceptWebSocket(socket: RawWebSocket, tags?: string[]): void {
    if (!isRawWebSocket(socket)) {
      throw new TypeError(
        "Failed to execute 'acceptWebSocket' on 'DurableObjectState': parameter 1 is not of type 'WebSocket'.",
      );
    }
    const state = socketMetadata(socket);
    if (state.accepted !== undefined) throw new Error(HIBERNATION_ALREADY_ACCEPTED_MESSAGE);
    if (this.#entries.length >= MAX_HIBERNATABLE_SOCKETS) {
      throw new Error(
        `only ${MAX_HIBERNATABLE_SOCKETS} websockets can be accepted on a single Durable Object instance`,
      );
    }
    const normalizedTags = normalizeTags(tags);
    const accepted = socket instanceof AcceptedWebSocket ? socket : this.#wrap(socket);
    if (accepted === socket) accepted.acceptHibernation(this);
    state.accepted = { mode: "hibernatable", registry: this, tags: normalizedTags };
    this.#entries.push({ socket: accepted, raw: socket, tags: normalizedTags });
    this.#host?.accepted(socket, normalizedTags);
  }

  getWebSockets(tag?: string): WebSocket[] {
    if (arguments.length > 0) {
      if (typeof tag !== "string") return [];
      return this.#entries
        .filter((entry) => entry.tags.includes(tag))
        .map((entry) => entry.socket);
    }
    return this.#entries.map((entry) => entry.socket).reverse();
  }

  getTags(socket: RawWebSocket): string[] {
    const state = isRawWebSocket(socket) ? metadata.get(socket) : undefined;
    if (state?.accepted === undefined || state.released !== undefined) {
      throw new Error(
        "you must call 'acceptWebSocket()' before attempting to access the tags of a WebSocket.",
      );
    }
    if (state.accepted.mode !== "hibernatable") {
      throw new Error("only hibernatable websockets can have tags.");
    }
    return [...state.accepted.tags];
  }

  setWebSocketAutoResponse(pair?: WebSocketRequestResponsePair): void {
    if (pair === undefined) {
      this.#autoResponse = null;
      this.#host?.autoResponse(null);
      return;
    }
    if (!(pair instanceof WebSocketRequestResponsePairImpl)) {
      throw new TypeError(
        "Failed to execute 'setWebSocketAutoResponse' on 'DurableObjectState': parameter 1 is not of type 'WebSocketRequestResponsePair'.",
      );
    }
    validateAutoResponseSize("Request", pair.request);
    validateAutoResponseSize("Response", pair.response);
    this.#autoResponse = pair;
    this.#host?.autoResponse({ request: pair.request, response: pair.response });
  }

  getWebSocketAutoResponse(): WebSocketRequestResponsePair | null {
    const pair = this.#autoResponse;
    return pair === null
      ? null
      : new RuntimeWebSocketRequestResponsePair(pair.request, pair.response);
  }

  getWebSocketAutoResponseTimestamp(socket: RawWebSocket): Date | null {
    if (!isRawWebSocket(socket)) {
      throw new TypeError(
        "Failed to execute 'getWebSocketAutoResponseTimestamp' on 'DurableObjectState': parameter 1 is not of type 'WebSocket'.",
      );
    }
    const timestamp = this.#entryFor(socket)?.autoResponseTimestamp;
    return timestamp === undefined ? null : new Date(timestamp);
  }

  setHibernatableWebSocketEventTimeout(value?: number): void {
    if (value === undefined || Number(value) === 0) {
      this.#eventTimeout = null;
      return;
    }
    const number = Number(value);
    if (Number.isNaN(number)) {
      throw new TypeError("The value cannot be converted because it is not an integer.");
    }
    if (number < 0) {
      throw new TypeError(
        "The value cannot be converted because it is negative and this API expects a positive number.",
      );
    }
    if (number > 0xffff_ffff) {
      throw new TypeError("Value out of range. Must be less than or equal to 4294967295.");
    }
    const timeout = Math.trunc(number);
    if (timeout > MAX_EVENT_TIMEOUT) {
      throw new Error(`Event timeout should not exceed ${MAX_EVENT_TIMEOUT} ms.`);
    }
    this.#eventTimeout = timeout;
  }

  getHibernatableWebSocketEventTimeout(): number | null {
    return this.#eventTimeout;
  }

  attachmentChanged(socket: RawWebSocket, bytes: Uint8Array): void {
    const entry = this.#entryFor(socket);
    if (entry !== undefined) this.#host?.attachment(entry.raw, bytes);
  }

  receive(socket: RawWebSocket, type: SocketEvent, event: Event): void {
    const entry = this.#entries.find((candidate) => candidate.socket === socket);
    if (entry === undefined) return;
    if (type === "message") {
      const data = (event as MessageEvent).data as unknown;
      if (typeof data === "string" && data === this.#autoResponse?.request) {
        entry.autoResponseTimestamp = this.#ctx.now();
        this.#host?.autoResponseTimestamp(entry.raw, entry.autoResponseTimestamp);
        // A host transport answers directly, as it does while the actor is evicted.
        const raw = entry.raw;
        if (raw instanceof AcceptedWebSocket) {
          raw.sendAutoResponse(this.#autoResponse.response);
        } else if ((raw.readyState ?? AcceptedWebSocket.OPEN) < AcceptedWebSocket.CLOSING) {
          raw.send(this.#autoResponse.response);
        }
        return;
      }
      // The wrapper decodes Blob and view inputs before admitting the event.
      if (typeof data !== "string" && !(data instanceof ArrayBuffer)) {
        throw new TypeError("Expected a decoded WebSocket frame");
      }
      this.#schedule(entry, "message", () => this.#dispatch.message(socket, data));
      return;
    }
    if (type === "close") {
      const close = event as CloseEvent;
      this.#schedule(
        entry,
        "close",
        () => this.#dispatch.close(socket, close.code, close.reason, close.wasClean),
      );
      return;
    }
    if (type === "error") this.#schedule(entry, "error", () => this.#dispatch.error(socket, event));
  }

  /**
   * One hibernatable event. workerd's bookkeeping for it lands a turn after the
   * handler's synchronous part, which is what `atCheckpointEnd` is:
   *
   * - A close event leaves `getWebSockets()` there. ← `readLoop` returns once the
   *   custom event does, and `handleSocketTermination` drops the socket
   *   (`legacy-hibernation-manager.c++:470-478,654-660`); the event finishes with
   *   the handler's synchronous part, its promise being a `waitUntil`
   *   (`global-scope.c++:999`). So the handler itself still lists the socket.
   * - A pair half's pending own-close completion is observed there (see
   *   `ownCloseWritten()`).
   *
   * A close that never reaches a handler (an aborted context) still leaves the list.
   */
  #schedule(entry: RegistryEntry, type: SocketEvent, handler: () => unknown): void {
    const isClose = type === "close";
    const state = socketMetadata(entry.raw);
    let settled = false;
    const settle = (): void => {
      if (settled) return;
      settled = true;
      if (isClose) this.#remove(entry);
      if (state.ownCloseCompletion !== undefined) completeOwnClose(state);
    };
    let entered = false;
    const run = observeWorkerOperation("do_runtime.actor.websocket_" + type, (span) => {
      const queuedAt = span?.isTraced ? performance.now() : undefined;
      return this.#ctx.run(() => {
        if (queuedAt !== undefined) {
          span?.setAttribute("do_runtime.actor.input_wait_ms", performance.now() - queuedAt);
        }
        entered = true;
        if (isClose) state.closeDispatched = true;
        try {
          return handler();
        } finally {
          if (isClose || state.ownCloseCompletion !== undefined) atCheckpointEnd(settle);
        }
      });
    });
    this.#ctx.addWaitUntil(
      run.then(
        () => {},
        (error: unknown) => {
          if (!entered && isClose) settle();
          throw error;
        },
      ),
    );
  }

  #remove(entry: RegistryEntry): void {
    const index = this.#entries.indexOf(entry);
    if (index === -1) return;
    this.#entries.splice(index, 1);
    this.#host?.closed(entry.raw);
  }

  #entryFor(socket: RawWebSocket): RegistryEntry | undefined {
    return this.#entries.find((entry) => entry.socket === socket || entry.raw === socket);
  }

  /**
   * The actor's side of a host transport, output-gated like a pair half. One
   * wrapper per transport shares its metadata and moves to a replacement
   * registry, so the actor sees one stable socket and frames arrive once.
   */
  #wrap(raw: RawWebSocket): AcceptedWebSocket {
    const state = socketMetadata(raw);
    // Start pending. A hibernation transport never occupies a classic slot.
    state.wrapper ??= new AcceptedWebSocket(undefined, raw);
    metadata.set(state.wrapper, state);
    state.wrapper.rehydrateHibernation(this, this.#ctx);
    return state.wrapper;
  }

  #rehydrate(value: RehydratedWebSocket): void {
    const socket = value.socket;
    if (!isRawWebSocket(socket)) {
      throw new TypeError("ActorContainerOptions.webSockets contains a non-WebSocket value.");
    }
    const tags = normalizeTags(value.tags);
    const state = socketMetadata(socket);
    state.accepted = { mode: "hibernatable", registry: this, tags };
    // ← `initNative()` (`web-socket.c++:283-293`): a socket woken from hibernation
    // is Accepted again, its tags readable, whatever its own close did before.
    delete state.closeDispatched;
    delete state.ownCloseCompletion;
    delete state.released;
    if (value.attachment !== undefined) {
      state.attachment = value.attachment.slice();
    }
    if (socket instanceof AcceptedWebSocket) socket.rehydrateHibernation(this, this.#ctx);
    const accepted = socket instanceof AcceptedWebSocket ? socket : this.#wrap(socket);
    const entry: RegistryEntry = { socket: accepted, raw: socket, tags };
    if (value.autoResponseTimestamp !== undefined) {
      entry.autoResponseTimestamp = value.autoResponseTimestamp;
    }
    this.#entries.push(entry);
  }

  #createPair(): RuntimeWebSocketPair {
    const pairState: PairState = { used: false };
    const left = new MemoryWebSocketEndpoint();
    const right = new MemoryWebSocketEndpoint();
    left.peer = right;
    right.peer = left;
    const halves = [
      new AcceptedWebSocket(this.#ctx, left, pairState),
      new AcceptedWebSocket(this.#ctx, right, pairState),
    ] as const;
    pairState.halves = halves;
    return { 0: halves[0], 1: halves[1] };
  }
}

export function acceptWebSocket(ctx: IoContext, socket: RawWebSocket): AcceptedWebSocket {
  const state = socketMetadata(socket);
  if (state.accepted !== undefined) throw new Error(ALREADY_ACCEPTED_MESSAGE);
  if (socket instanceof AcceptedWebSocket) {
    socket.accept();
    return socket;
  }
  const accepted = new AcceptedWebSocket(ctx, socket);
  state.accepted = { mode: "classic" };
  return accepted;
}

export function markWebSocketUsed(socket: RawWebSocket): void {
  if (socket instanceof AcceptedWebSocket) socket.markUsedInResponse();
}

// Agents wraps each connection's close method and calls the Workers prototype
// to reach the original. A native close rejects pair halves as illegal receivers.
// Give actor scopes their own prototype and leave the host transport untouched.
export class ActorWebSocket extends platformWebSocket {
  override close(code?: number, reason?: string): void {
    if (this instanceof AcceptedWebSocket) {
      AcceptedWebSocket.prototype.close.call(this, code, reason);
    } else {
      super.close(code, reason);
    }
  }
}

export function installWebSocketGlobals(
  target: object,
  pairConstructor: WebSocketPairConstructor,
): void {
  const constructor = ActorWebSocket;
  for (const [name, value] of Object.entries(WEB_SOCKET_READY_STATES)) {
    defineValue(constructor, name, value);
    defineValue(constructor.prototype, name, value);
  }
  defineValue(constructor.prototype, "serializeAttachment", serializeAttachmentMethod);
  defineValue(constructor.prototype, "deserializeAttachment", deserializeAttachmentMethod);
  defineValue(target, "WebSocket", constructor);
  defineValue(target, "WebSocketPair", pairConstructor);
  defineValue(target, "WebSocketRequestResponsePair", RuntimeWebSocketRequestResponsePair);
}

function defineValue(target: object, name: string, value: unknown): void {
  const current = Object.getOwnPropertyDescriptor(target, name);
  if (current?.configurable === false) return;
  Object.defineProperty(target, name, { configurable: true, writable: true, value });
}

function normalizeTags(tags: unknown): string[] {
  if (tags === undefined) return [];
  if (!Array.isArray(tags)) {
    throw new TypeError(
      "Failed to execute 'acceptWebSocket' on 'DurableObjectState': parameter 2 is not of type 'Array'.",
    );
  }
  if (tags.length > MAX_TAGS) {
    throw new Error(`a Hibernatable WebSocket cannot have more than ${MAX_TAGS} tags`);
  }
  const normalized = [...new Set(tags.map(String))];
  for (const tag of normalized) {
    if (tag.length > MAX_TAG_LENGTH) {
      throw new Error(
        `"${tag}" is longer than the max tag length (${MAX_TAG_LENGTH} characters).`,
      );
    }
  }
  return normalized;
}

function validateAutoResponseSize(side: "Request" | "Response", value: string): void {
  const bytes = textEncoder.encode(value).byteLength;
  if (bytes > MAX_AUTO_RESPONSE_BYTES) {
    throw new RangeError(
      `${side} cannot be larger than ${MAX_AUTO_RESPONSE_BYTES} bytes. A ${side.toLowerCase()} of size ${bytes} was provided.`,
    );
  }
}

function validateClose(code: number | undefined, reason?: string): void {
  // Match the pinned workerd oracle without the opt-in pedantic_wpt flag.
  // Server policy/restart codes are valid; only reserved wire codes are excluded.
  // isCleanWireClose() in browser/message-port-websocket.ts mirrors these rules.
  if (
    code !== undefined &&
    (code < 1000 || code >= 5000 || [1004, 1005, 1006, 1015].includes(code))
  ) {
    throw new DOMException(`Invalid WebSocket close code: ${code}.`, "InvalidAccessError");
  }
  if (textEncoder.encode(reason).byteLength > MAX_CLOSE_REASON_BYTES) {
    throw new DOMException(
      `WebSocket close reason must not be longer than ${MAX_CLOSE_REASON_BYTES} bytes when UTF-8 encoded.`,
      "SyntaxError",
    );
  }
  if (code === undefined && reason !== undefined) {
    throw new DOMException(
      "If you specify a WebSocket close reason, you must also specify a code.",
      "InvalidAccessError",
    );
  }
}

function isValidClose(code: number, reason: string): boolean {
  try {
    validateClose(code, reason);
    return true;
  } catch {
    return false;
  }
}

function messageEvent(source: MessageEvent, data: unknown): MessageEvent {
  return new MessageEvent("message", {
    data,
    origin: source.origin,
    lastEventId: source.lastEventId,
  });
}

function cloneEventFor(type: SocketEvent, event: Event, binaryType: BinaryType): Event {
  if (type === "message") {
    const source = event as MessageEvent;
    const data: unknown = source.data;
    const binary = binaryType === "blob" && data instanceof ArrayBuffer;
    return messageEvent(source, binary ? new Blob([data]) : data);
  }
  if (type === "close") {
    const source = event as CloseEvent;
    return new CloseEvent("close", {
      code: source.code,
      reason: source.reason,
      wasClean: source.wasClean,
    });
  }
  return new Event(type);
}
