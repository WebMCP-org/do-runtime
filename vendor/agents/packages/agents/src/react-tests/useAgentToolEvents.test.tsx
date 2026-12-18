/**
 * Browser tests for the `useAgentToolEvents` hook.
 *
 * The hook's whole job is to fold a stream of `agent-tool-event` frames into a
 * stable per-run view while surviving the two ways a frame can arrive twice:
 *   1. LIVE then REPLAY — the server re-sends a run's frames (same sequence
 *      numbers) to a reconnecting/late socket with `replay: true`.
 *   2. terminal then a stray `started` replay — the reducer must not resurrect a
 *      finished run.
 *
 * Dedupe is client-side and keyed by `(parentToolCallId, runId, sequence)` via a
 * per-socket set, so it is exercised here with a fake `EventTarget` "agent" (the hook
 * only needs `addEventListener`/`removeEventListener`) — the same lightweight
 * pattern `@cloudflare/ai-chat` uses for `useAgentChat`. No Worker required.
 *
 * Locks the live-vs-replay dedupe invariant that previously had ZERO React-test
 * coverage.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render as _render, cleanup } from "vitest-browser-react";
import { useAgentToolEvents } from "../react";
import { AgentToolProgressEmitter } from "../chat/agent-tools";
import type {
  AgentToolEvent,
  AgentToolEventMessage,
  AgentToolRunState
} from "../agent-tool-types";

// Async event dispatch lands outside act(), exactly like the real WebSocket
// path — mirror the agents `useAgent` suite and disable the act() environment
// after mount, then assert via `vi.waitFor` against a deterministic end-state.
const render: typeof _render = async (...args) => {
  const result = await _render(...args);
  // @ts-expect-error - globalThis is not typed
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  return result;
};

afterEach(() => {
  cleanup();
});

type ToolAgent = Parameters<typeof useAgentToolEvents>[0]["agent"];

function createToolAgent(): {
  agent: ToolAgent;
  dispatch: (message: AgentToolEventMessage) => void;
  raw: (data: unknown) => void;
  close: () => void;
} {
  const target = new EventTarget();
  const agent = {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target)
  } as ToolAgent;
  const raw = (data: unknown) =>
    target.dispatchEvent(new MessageEvent("message", { data }));
  const dispatch = (message: AgentToolEventMessage) =>
    raw(JSON.stringify(message));
  return {
    agent,
    dispatch,
    raw,
    close: () => target.dispatchEvent(new Event("close"))
  };
}

function evt(
  sequence: number,
  event: AgentToolEvent,
  opts?: { parentToolCallId?: string; replay?: true }
): AgentToolEventMessage {
  return {
    type: "agent-tool-event",
    sequence,
    ...(opts?.parentToolCallId !== undefined && {
      parentToolCallId: opts.parentToolCallId
    }),
    ...(opts?.replay && { replay: true }),
    event
  };
}

type RenderedState = {
  collection: ReturnType<typeof useAgentToolEvents>["collection"];
  runsById: Record<string, AgentToolRunState>;
  unboundRuns: AgentToolRunState[];
  runsByToolCallId: Record<string, AgentToolRunState[]>;
};

function Harness({
  agent,
  onReset
}: {
  agent: ToolAgent;
  onReset?: (reset: () => void) => void;
}) {
  const {
    runsById,
    unboundRuns,
    runsByToolCallId,
    resetLocalState,
    collection
  } = useAgentToolEvents({ agent });
  onReset?.(resetLocalState);
  return (
    <div data-testid="state">
      {JSON.stringify({ runsById, unboundRuns, runsByToolCallId, collection })}
    </div>
  );
}

function readState(container: HTMLElement): RenderedState {
  const text =
    container.querySelector('[data-testid="state"]')?.textContent ?? "{}";
  return JSON.parse(text) as RenderedState;
}

function runText(run: AgentToolRunState | undefined): string {
  if (!run) return "";
  return run.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text)
    .join("");
}

const TEXT_START = JSON.stringify({ type: "text-start", id: "t1" });
function delta(text: string): string {
  return JSON.stringify({ type: "text-delta", id: "t1", delta: text });
}

describe("useAgentToolEvents", () => {
  it("keeps stale runs through a failed replay and clears them on an empty successful one", async () => {
    const { agent, dispatch, raw, close } = createToolAgent();
    const { container } = await render(<Harness agent={agent} />);
    const read = () => readState(container);
    const ready = (runIds: string[]) =>
      raw(
        JSON.stringify({
          type: "agent-tool-collection",
          status: "ready",
          runIds
        })
      );
    expect(read().collection.status).toBe("loading");
    dispatch(
      evt(0, { kind: "started", runId: "r1", agentType: "A", order: 0 })
    );
    ready(["r1"]);
    await vi.waitFor(() =>
      expect(read().collection).toEqual({ status: "ready", stale: false })
    );
    close();
    await vi.waitFor(() =>
      expect(read().collection).toEqual({ status: "loading", stale: true })
    );
    raw(
      JSON.stringify({
        type: "agent-tool-collection",
        status: "error",
        error: "offline"
      })
    );
    await vi.waitFor(() =>
      expect(read().collection).toEqual({
        status: "error",
        stale: true,
        error: "offline"
      })
    );
    expect(read().runsById.r1.status).toBe("running");
    close();
    ready([]);
    await vi.waitFor(() =>
      expect(read().collection).toEqual({ status: "ready", stale: false })
    );
    expect(read().runsById).toEqual({});
    expect(read().unboundRuns).toEqual([]);
  });

  it("keeps a live finish that precedes the replayed start", async () => {
    const { agent, dispatch, raw, close } = createToolAgent();
    const { container } = await render(<Harness agent={agent} />);
    const runId = "r1";
    const started = evt(0, {
      kind: "started",
      runId,
      agentType: "A",
      order: 0
    });
    const ready = JSON.stringify({
      type: "agent-tool-collection",
      status: "ready",
      runIds: [runId]
    });
    dispatch(started);
    raw(ready);
    close();

    // The parent snapshots an active run, then reads an older child's
    // history. A live finish during that read is the only terminal frame.
    const text = evt(2, { kind: "chunk", runId, body: delta("Hello") });
    dispatch(text);
    dispatch(evt(3, { kind: "finished", runId, summary: "done" }));
    dispatch({ ...started, replay: true });
    dispatch(
      evt(1, { kind: "chunk", runId, body: TEXT_START }, { replay: true })
    );
    dispatch({ ...text, replay: true });
    raw(ready);

    await vi.waitFor(() => {
      const state = readState(container);
      expect(state.collection).toEqual({ status: "ready", stale: false });
      expect(state.runsById[runId]).toMatchObject({
        status: "completed",
        summary: "done"
      });
      expect(runText(state.runsById[runId])).toBe("Hello");
    });
  });

  it("forgets a finish with no matching start when replay ends", async () => {
    const { agent, dispatch, raw } = createToolAgent();
    const { container } = await render(<Harness agent={agent} />);
    const runId = "reused";
    dispatch(evt(1, { kind: "finished", runId, summary: "old run" }));
    raw(
      JSON.stringify({
        type: "agent-tool-collection",
        status: "ready",
        runIds: []
      })
    );
    dispatch(evt(0, { kind: "started", runId, agentType: "A", order: 0 }));
    await vi.waitFor(() =>
      expect(readState(container).runsById[runId]?.status).toBe("running")
    );
  });

  it("drops a REPLAY frame whose (parent, run, sequence) was already seen LIVE", async () => {
    const { agent, dispatch } = createToolAgent();
    const { container } = await render(<Harness agent={agent} />);

    // Live: start → text-start → "Hello"
    dispatch(
      evt(0, { kind: "started", runId: "r1", agentType: "A", order: 0 })
    );
    dispatch(evt(1, { kind: "chunk", runId: "r1", body: TEXT_START }));
    dispatch(evt(2, { kind: "chunk", runId: "r1", body: delta("Hello") }));

    // Replay the SAME seq-2 chunk (reconnect re-sends from the buffer), then a
    // genuinely new seq-3 chunk. If the replay were applied the text would read
    // "HelloHello world"; dedupe keeps it at "Hello world".
    dispatch(
      evt(
        2,
        { kind: "chunk", runId: "r1", body: delta("Hello") },
        { replay: true }
      )
    );
    dispatch(evt(3, { kind: "chunk", runId: "r1", body: delta(" world") }));

    await vi.waitFor(() => {
      expect(runText(readState(container).runsById.r1)).toBe("Hello world");
    });
  });

  it("applies distinct sequences for the same run (no over-dedupe)", async () => {
    const { agent, dispatch } = createToolAgent();
    const { container } = await render(<Harness agent={agent} />);

    dispatch(
      evt(0, { kind: "started", runId: "r1", agentType: "A", order: 0 })
    );
    dispatch(evt(1, { kind: "chunk", runId: "r1", body: TEXT_START }));
    dispatch(evt(2, { kind: "chunk", runId: "r1", body: delta("foo") }));
    dispatch(evt(3, { kind: "chunk", runId: "r1", body: delta("bar") }));

    await vi.waitFor(() => {
      expect(runText(readState(container).runsById.r1)).toBe("foobar");
    });
  });

  it("ignores a stray `started` replay after the run reached a terminal", async () => {
    const { agent, dispatch } = createToolAgent();
    const { container } = await render(<Harness agent={agent} />);

    dispatch(
      evt(0, { kind: "started", runId: "r1", agentType: "A", order: 0 })
    );
    dispatch(evt(1, { kind: "finished", runId: "r1", summary: "done" }));

    await vi.waitFor(() => {
      expect(readState(container).runsById.r1?.status).toBe("completed");
    });

    // A replayed `started` carries a NEW sequence (so the seenRef dedupe does
    // NOT drop it) — the reducer's terminal guard must keep the run `completed`
    // rather than resurrecting it to `running` or wiping its summary.
    dispatch(
      evt(
        2,
        { kind: "started", runId: "r1", agentType: "A", order: 0 },
        { replay: true }
      )
    );

    // Settle, then assert the terminal stuck.
    await new Promise((r) => setTimeout(r, 30));
    const run = readState(container).runsById.r1;
    expect(run?.status).toBe("completed");
    expect(run?.summary).toBe("done");
  });

  it("re-applies replayed frames after resetLocalState() clears the seen set", async () => {
    const { agent, dispatch } = createToolAgent();
    let reset: () => void = () => {};
    const { container } = await render(
      <Harness agent={agent} onReset={(r) => (reset = r)} />
    );

    dispatch(
      evt(0, { kind: "started", runId: "r1", agentType: "A", order: 0 })
    );
    dispatch(evt(1, { kind: "chunk", runId: "r1", body: TEXT_START }));
    dispatch(evt(2, { kind: "chunk", runId: "r1", body: delta("Hi") }));

    await vi.waitFor(() => {
      expect(runText(readState(container).runsById.r1)).toBe("Hi");
    });

    // Reset (e.g. the consumer cleared local UI state on a hard reload).
    reset();
    await vi.waitFor(() => {
      expect(Object.keys(readState(container).runsById)).toHaveLength(0);
    });

    // The identical frames now re-apply — dedupe was cleared with the state.
    dispatch(
      evt(0, { kind: "started", runId: "r1", agentType: "A", order: 0 })
    );
    dispatch(evt(1, { kind: "chunk", runId: "r1", body: TEXT_START }));
    dispatch(evt(2, { kind: "chunk", runId: "r1", body: delta("Hi") }));

    await vi.waitFor(() => {
      expect(runText(readState(container).runsById.r1)).toBe("Hi");
    });
  });

  it("groups runs by parentToolCallId and surfaces parentless runs as unbound", async () => {
    const { agent, dispatch } = createToolAgent();
    const { container } = await render(<Harness agent={agent} />);

    // Two children of one tool call (distinct order) + one parentless run.
    dispatch(
      evt(
        0,
        { kind: "started", runId: "child-b", agentType: "A", order: 1 },
        { parentToolCallId: "call-1" }
      )
    );
    dispatch(
      evt(
        1,
        { kind: "started", runId: "child-a", agentType: "A", order: 0 },
        { parentToolCallId: "call-1" }
      )
    );
    dispatch(
      evt(2, { kind: "started", runId: "loose", agentType: "A", order: 0 })
    );

    await vi.waitFor(() => {
      const s = readState(container);
      expect(s.runsByToolCallId["call-1"]?.map((r) => r.runId)).toEqual([
        "child-a",
        "child-b"
      ]);
      expect(s.unboundRuns.map((r) => r.runId)).toEqual(["loose"]);
    });
  });

  it("reflects each terminal status (finished / error / aborted / interrupted)", async () => {
    const { agent, dispatch } = createToolAgent();
    const { container } = await render(<Harness agent={agent} />);

    dispatch(
      evt(0, { kind: "started", runId: "ok", agentType: "A", order: 0 })
    );
    dispatch(evt(1, { kind: "finished", runId: "ok", summary: "all good" }));
    dispatch(
      evt(2, { kind: "started", runId: "boom", agentType: "A", order: 1 })
    );
    dispatch(evt(3, { kind: "error", runId: "boom", error: "kaboom" }));
    dispatch(
      evt(4, { kind: "started", runId: "stop", agentType: "A", order: 2 })
    );
    dispatch(evt(5, { kind: "aborted", runId: "stop", reason: "cancelled" }));
    dispatch(
      evt(6, { kind: "started", runId: "evicted", agentType: "A", order: 3 })
    );
    dispatch(
      evt(7, {
        kind: "interrupted",
        runId: "evicted",
        error: "deploy evicted the child",
        reason: "no-progress",
        childStillRunning: true
      })
    );

    await vi.waitFor(() => {
      const { runsById } = readState(container);
      expect(runsById.ok?.status).toBe("completed");
      expect(runsById.ok?.summary).toBe("all good");
      expect(runsById.boom?.status).toBe("error");
      expect(runsById.boom?.error).toBe("kaboom");
      expect(runsById.stop?.status).toBe("aborted");
      expect(runsById.stop?.error).toBe("cancelled");
      expect(runsById.evicted?.status).toBe("interrupted");
      expect(runsById.evicted?.reason).toBe("no-progress");
      expect(runsById.evicted?.childStillRunning).toBe(true);
    });
  });

  it("refreshes progress on a repeated identical progress emission", async () => {
    const { agent, dispatch } = createToolAgent();
    const { container } = await render(<Harness agent={agent} />);
    const bodies: string[] = [];
    const emitter = new AgentToolProgressEmitter({
      resolveActiveRun: () => ({ runId: "r1", requestId: "req-1" }),
      broadcast: (_requestId, body) => bodies.push(body),
      persistSnapshot: () => {},
      persistMilestone: () => 0
    });

    dispatch(
      evt(0, { kind: "started", runId: "r1", agentType: "A", order: 0 })
    );
    // A done frame bypasses coalescing, so both emissions land.
    emitter.report({ fraction: 1, message: "working" });
    dispatch(evt(1, { kind: "chunk", runId: "r1", body: bodies[0] }));
    let firstAt = 0;
    await vi.waitFor(() => {
      firstAt = readState(container).runsById.r1?.progress?.at ?? 0;
      expect(firstAt).toBeGreaterThan(0);
    });

    await new Promise((r) => setTimeout(r, 20));
    emitter.report({ fraction: 1, message: "working" });
    dispatch(evt(1, { kind: "chunk", runId: "r1", body: bodies[1] }));

    await vi.waitFor(() => {
      expect(
        readState(container).runsById.r1?.progress?.at ?? 0
      ).toBeGreaterThan(firstAt);
    });
  });

  it("applies unstored chunks sharing a sequence with each other and a stored chunk", async () => {
    const { agent, dispatch } = createToolAgent();
    const { container } = await render(<Harness agent={agent} />);

    dispatch(
      evt(0, { kind: "started", runId: "r1", agentType: "A", order: 0 })
    );
    dispatch(evt(1, { kind: "chunk", runId: "r1", body: TEXT_START }));
    for (const unstoredId of ["u1", "u2"]) {
      dispatch(
        evt(2, {
          kind: "chunk",
          runId: "r1",
          body: delta("X"),
          unstoredId
        })
      );
    }
    dispatch(evt(2, { kind: "chunk", runId: "r1", body: delta("B") }));
    dispatch(
      evt(2, { kind: "chunk", runId: "r1", body: delta("B") }, { replay: true })
    );

    await vi.waitFor(() => {
      expect(runText(readState(container).runsById.r1)).toBe("XXB");
    });
  });

  it("ignores non-string and malformed frames without throwing", async () => {
    const { agent, dispatch, raw } = createToolAgent();
    const { container } = await render(<Harness agent={agent} />);

    raw(123); // non-string data
    raw("{ not json");
    raw(JSON.stringify({ type: "agent-tool-event" }));
    raw(JSON.stringify({ type: "something-else" })); // wrong type
    dispatch(
      evt(0, { kind: "started", runId: "r1", agentType: "A", order: 0 })
    );

    await vi.waitFor(() => {
      expect(readState(container).runsById.r1?.status).toBe("running");
    });
  });
});
