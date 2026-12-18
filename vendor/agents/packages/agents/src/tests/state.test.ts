/**
 * State Management Tests
 *
 * CODE REVIEW NOTES - Future improvements to address:
 *
 * SERVER-SIDE (packages/agents/src/index.ts):
 *
 * 1. State getter has side effects - The `get state()` accessor calls `setState()`
 *    on first access when initialState is defined. This triggers DB writes, broadcasts,
 *    and onStateUpdate. Consider lazy init that only caches locally without full setState flow.
 *
 * 2. DEFAULT_STATE sentinel pattern - Uses object identity (`===`) with `{}` sentinel.
 *    A Symbol('uninitialized') would be more explicit and safer.
 *
 * 3. SQL writes could be atomic - The STATE_ROW_ID and STATE_WAS_CHANGED writes in
 *    _setStateInternal could be combined into a single transaction.
 *
 * CLIENT-SIDE (packages/agents/src/client.ts & react.tsx):
 *
 * 4. No optimistic update confirmation - setState() immediately calls onStateUpdate
 *    before server confirmation. No way to know if update succeeded or rollback on failure.
 *
 * 5. No state getter on client - Clients can setState and receive onStateUpdate, but
 *    no getState() or state property. Users must track state themselves.
 *
 * 6. Silent failure on parse errors - Invalid JSON is silently swallowed with a TODO.
 *    Should log in development or provide onError callback.
 */

import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { getAgentByName } from "..";
import { State } from "../state";
import { MessageType } from "../types";
import { withCapabilityHarness } from "./shared/capability-harness";

// Helper to connect WebSocket to an agent
async function connectWS(path: string) {
  const res = await exports.default.fetch(`http://example.com${path}`, {
    headers: { Upgrade: "websocket" }
  });
  expect(res.status).toBe(101);
  const ws = res.webSocket as WebSocket;
  expect(ws).toBeDefined();
  ws.accept();
  return { ws };
}

/** Wait until `messages` holds one that matches: the event, not a time. */
async function arrived<T>(
  messages: T[],
  match: (message: T) => boolean,
  count = 1
): Promise<void> {
  await vi.waitFor(
    () => {
      expect(messages.filter(match).length).toBeGreaterThanOrEqual(count);
    },
    { timeout: 5000, interval: 10 }
  );
}

/** Wait for the three frames a new connection gets (identity, state, MCP). */
function initialFrames(messages: unknown[]): Promise<void> {
  return arrived(messages, () => true, 3);
}

// Helper to wait for a WebSocket message
function waitForMessage(
  ws: WebSocket,
  timeout = 1000,
  type?: string
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const onMessage = (e: MessageEvent) => {
      const message = JSON.parse(e.data as string) as { type?: string };
      if (type !== undefined && message.type !== type) return;
      clearTimeout(timer);
      ws.removeEventListener("message", onMessage);
      resolve(message);
    };
    const timer = setTimeout(() => {
      ws.removeEventListener("message", onMessage);
      reject(new Error("Timeout waiting for message"));
    }, timeout);
    ws.addEventListener("message", onMessage);
  });
}

describe("state management", () => {
  describe("initialState", () => {
    it("should return initialState on first access", async () => {
      const agentStub = await getAgentByName(
        env.TestStateAgent,
        "initial-state-test"
      );

      const state = await agentStub.getState();

      expect(state).toEqual({
        count: 0,
        items: [],
        lastUpdated: null
      });
    });

    it("should persist initialState to SQLite on first access", async () => {
      const agentStub = await getAgentByName(
        env.TestStateAgent,
        "initial-persist-test"
      );

      // First access triggers persistence
      await agentStub.getState();

      // Get a new stub (simulates restart) and verify state persisted
      const agentStub2 = await getAgentByName(
        env.TestStateAgent,
        "initial-persist-test"
      );
      const state = await agentStub2.getState();

      expect(state).toEqual({
        count: 0,
        items: [],
        lastUpdated: null
      });
    });

    it("should return undefined when no initialState defined", async () => {
      const agentStub = await getAgentByName(
        env.TestStateAgentNoInitial,
        "no-initial-test"
      );

      const state = await agentStub.getState();

      expect(state).toBeUndefined();
    });
  });

  describe("setState", () => {
    it("should update state immediately", async () => {
      const agentStub = await getAgentByName(
        env.TestStateAgent,
        "set-state-immediate-test"
      );

      const newState = {
        count: 42,
        items: ["a", "b", "c"],
        lastUpdated: "2024-01-01"
      };

      await agentStub.updateState(newState);
      const state = await agentStub.getState();

      expect(state).toEqual(newState);
    });

    it("should persist state to SQLite", async () => {
      const agentStub = await getAgentByName(
        env.TestStateAgent,
        "set-state-persist-test"
      );

      const newState = {
        count: 100,
        items: ["persisted"],
        lastUpdated: "2024-12-31"
      };

      await agentStub.updateState(newState);

      // Get new stub (simulates restart)
      const agentStub2 = await getAgentByName(
        env.TestStateAgent,
        "set-state-persist-test"
      );
      const state = await agentStub2.getState();

      expect(state).toEqual(newState);
    });

    it("should not reset to initialState on subsequent accesses", async () => {
      const agentStub = await getAgentByName(
        env.TestStateAgent,
        "no-reset-test"
      );

      // Set custom state
      const customState = {
        count: 999,
        items: ["custom"],
        lastUpdated: "custom"
      };
      await agentStub.updateState(customState);

      // Access state multiple times
      const state1 = await agentStub.getState();
      const state2 = await agentStub.getState();

      // Get new stub
      const agentStub2 = await getAgentByName(
        env.TestStateAgent,
        "no-reset-test"
      );
      const state3 = await agentStub2.getState();

      expect(state1).toEqual(customState);
      expect(state2).toEqual(customState);
      expect(state3).toEqual(customState);
    });
  });

  describe("onStateChanged callback", () => {
    it("should be called when setState is invoked", async () => {
      const agentStub = await getAgentByName(
        env.TestStateAgent,
        "on-state-changed-test"
      );

      await agentStub.clearStateUpdateCalls();

      const newState = {
        count: 1,
        items: ["test"],
        lastUpdated: "now"
      };
      await agentStub.updateState(newState);

      // onStateChanged runs via waitUntil; poll until observed
      let calls: Array<{ state: unknown; source: string }> = [];
      const start = Date.now();
      while (calls.length === 0 && Date.now() - start < 500) {
        calls = await agentStub.getStateUpdateCalls();
        if (calls.length === 0) {
          await new Promise((r) => setTimeout(r, 10));
        }
      }

      expect(calls.length).toBe(1);
      expect(calls[0].state).toEqual(newState);
    });

    it("should receive 'server' as source when agent calls setState", async () => {
      const agentStub = await getAgentByName(
        env.TestStateAgent,
        "server-source-test"
      );

      await agentStub.clearStateUpdateCalls();

      await agentStub.updateState({
        count: 5,
        items: [],
        lastUpdated: null
      });

      // onStateChanged runs via waitUntil; poll until observed
      let calls: Array<{ state: unknown; source: string }> = [];
      const start = Date.now();
      while (calls.length === 0 && Date.now() - start < 500) {
        calls = await agentStub.getStateUpdateCalls();
        if (calls.length === 0) {
          await new Promise((r) => setTimeout(r, 10));
        }
      }

      expect(calls.length).toBe(1);
      expect(calls[0].source).toBe("server");
    });
  });

  describe("client state sync", () => {
    it("should send current state to new connections", async () => {
      const room = `state-sync-${crypto.randomUUID()}`;

      // First set some state
      const agentStub = await getAgentByName(env.TestStateAgent, room);
      const customState = {
        count: 77,
        items: ["synced"],
        lastUpdated: "sync-test"
      };
      await agentStub.updateState(customState);

      // Now connect via WebSocket
      const { ws } = await connectWS(`/agents/test-state-agent/${room}`);

      // First message is identity, then state
      const identityMsg = (await waitForMessage(ws)) as { type: string };
      expect(identityMsg.type).toBe(MessageType.CF_AGENT_IDENTITY);

      const stateMsg = (await waitForMessage(ws)) as {
        type: string;
        state: unknown;
      };
      expect(stateMsg.type).toBe(MessageType.CF_AGENT_STATE);
      expect(stateMsg.state).toEqual(customState);

      ws.close();
    });

    it("should broadcast state to connected clients on setState", async () => {
      const room = `broadcast-${crypto.randomUUID()}`;

      // Connect via WebSocket first
      const { ws } = await connectWS(`/agents/test-state-agent/${room}`);

      // Collect all messages
      const messages: unknown[] = [];
      ws.addEventListener("message", (e: MessageEvent) => {
        messages.push(JSON.parse(e.data as string));
      });

      await initialFrames(messages);

      // Now update state from agent
      const agentStub = await getAgentByName(env.TestStateAgent, room);
      const newState = {
        count: 88,
        items: ["broadcast"],
        lastUpdated: "broadcast-test"
      };
      await agentStub.updateState(newState);
      await arrived(
        messages,
        (m) =>
          (m as { type: string; state?: { count?: number } }).type ===
            MessageType.CF_AGENT_STATE &&
          (m as { state?: { count?: number } }).state?.count === 88
      );

      // Find the broadcast message (should be after initial messages)
      const broadcastMsg = messages.find(
        (m) =>
          (m as { type: string; state?: { count?: number } }).type ===
            MessageType.CF_AGENT_STATE &&
          (m as { state?: { count?: number } }).state?.count === 88
      ) as { type: string; state: unknown } | undefined;

      expect(broadcastMsg).toBeDefined();
      expect(broadcastMsg?.state).toEqual(newState);

      ws.close();
    });

    it("should handle client-initiated state updates", async () => {
      const room = `client-update-${crypto.randomUUID()}`;

      // Connect via WebSocket
      const { ws } = await connectWS(`/agents/test-state-agent/${room}`);

      // Consume initial messages (identity, state, mcp_servers)
      await waitForMessage(ws);
      await waitForMessage(ws);
      await waitForMessage(ws);

      // Send state update from client (uses same CF_AGENT_STATE type)
      const clientState = {
        count: 123,
        items: ["from-client"],
        lastUpdated: "client-initiated"
      };
      ws.send(
        JSON.stringify({
          type: MessageType.CF_AGENT_STATE,
          state: clientState
        })
      );

      // Verify state was updated, once the update is processed
      const agentStub = await getAgentByName(env.TestStateAgent, room);
      await vi.waitFor(
        async () => {
          expect(await agentStub.getState()).toEqual(clientState);
        },
        { timeout: 5000, interval: 10 }
      );
      const state = await agentStub.getState();

      expect(state).toEqual(clientState);

      ws.close();
    });
  });

  describe("state with no initialState agent", () => {
    it("should allow setting state when no initialState defined", async () => {
      const agentStub = await getAgentByName(
        env.TestStateAgentNoInitial,
        "set-when-no-initial-test"
      );

      // Initially undefined
      const initialState = await agentStub.getState();
      expect(initialState).toBeUndefined();

      // Set state
      const newState = { custom: "data", count: 42 };
      await agentStub.updateState(newState);

      // Verify set
      const state = await agentStub.getState();
      expect(state).toEqual(newState);
    });

    it("should persist state when no initialState defined", async () => {
      const agentStub = await getAgentByName(
        env.TestStateAgentNoInitial,
        "persist-no-initial-test"
      );

      const newState = { persisted: true };
      await agentStub.updateState(newState);

      // Get new stub
      const agentStub2 = await getAgentByName(
        env.TestStateAgentNoInitial,
        "persist-no-initial-test"
      );
      const state = await agentStub2.getState();

      expect(state).toEqual(newState);
    });
  });

  describe("persisted state migration", () => {
    it("migrates persisted state before exposure without update side effects", async () => {
      const agentStub = await getAgentByName(
        env.TestStateAgent,
        `migrated-persisted-state-${crypto.randomUUID()}`
      );

      await agentStub.insertLegacyPersistedState();

      await expect(agentStub.getState()).resolves.toEqual({
        count: 7,
        items: ["legacy"],
        lastUpdated: "migrated"
      });
      await expect(agentStub.getPersistedStateRow()).resolves.toBe(
        '{"count":7,"items":["legacy"],"lastUpdated":"migrated"}'
      );
      await expect(agentStub.getStateUpdateCalls()).resolves.toEqual([]);
    });

    it("leaves persisted state unchanged when migration fails so hydration can retry", async () => {
      const agentStub = await getAgentByName(
        env.TestStateAgent,
        `failed-persisted-state-migration-${crypto.randomUUID()}`
      );

      await agentStub.insertUnmigratablePersistedState();

      await expect(agentStub.getPersistedStateHydrationError()).resolves.toBe(
        "Persisted Agent state migration failed"
      );
      await expect(agentStub.getPersistedStateHydrationError()).resolves.toBe(
        "Persisted Agent state migration failed"
      );
      await expect(agentStub.getPersistedStateRow()).resolves.toBe(
        '{"migrationFails":true}'
      );
    });

    it("reports an oversized migration without caching it or losing the old row", async () => {
      await withCapabilityHarness(async ({ install }) => {
        const seeded = install(new State<string>());
        await seeded.lifecycle.start();
        seeded.capability.set("old");

        let corrected = false;
        const { capability } = install(
          new State<string>({
            migratePersistedState: (stored) =>
              corrected ? `recovered ${stored}` : "x".repeat(9_000_000)
          })
        );
        expect(() => capability.get()).toThrow(
          /SQLITE_TOOBIG.*8 MiB in production/
        );
        corrected = true;
        expect(capability.get()).toBe("recovered old");
        expect(install(new State<string>()).capability.get()).toBe(
          "recovered old"
        );
      });
    });

    // Vendor divergence: the hook runs on State's own load path, so direct
    // capability readers (WebSockets.sendState/broadcastState) see it too.
    it("migrates losslessly inside the State capability's get()", async () => {
      await withCapabilityHarness(async ({ install, storage }) => {
        const migratePersistedState = (state: unknown) =>
          ({ ...(state as object), migrated: true }) as unknown;
        const rowState = () =>
          storage.sql
            .exec<{ state: string }>("SELECT state FROM cf_agents_state")
            .one().state;
        const seeded = install(new State());
        await seeded.lifecycle.start();
        seeded.capability.set({ v: 1 });

        const migrated = install(new State({ migratePersistedState }));
        expect(migrated.capability.get()).toEqual({ v: 1, migrated: true });
        expect(rowState()).toBe('{"v":1,"migrated":true}');

        storage.sql.exec("UPDATE cf_agents_state SET state = 'invalid{json'");
        const corrupt = install(
          new State({ initialState: { v: 0 }, migratePersistedState })
        );
        expect(() => corrupt.capability.get()).toThrow();
        expect(() => corrupt.capability.get()).toThrow();
        expect(rowState()).toBe("invalid{json");
      });
    });
  });

  describe("error recovery", () => {
    it("retries hydration after the application repairs corrupted state JSON", async () => {
      // Use a unique name so this agent hasn't accessed state yet
      const agentStub = await getAgentByName(
        env.TestStateAgent,
        `corrupted-state-test-${crypto.randomUUID()}`
      );

      // Insert corrupted state directly (before any state access)
      await agentStub.insertCorruptedState();

      await expect(
        agentStub.getPersistedStateHydrationError()
      ).resolves.toContain("invalid{json");
      await expect(
        agentStub.getPersistedStateHydrationError()
      ).resolves.toContain("invalid{json");
      await expect(agentStub.getPersistedStateRow()).resolves.toBe(
        "invalid{json"
      );
      await expect(agentStub.getStateUpdateCalls()).resolves.toEqual([]);

      // A corrected row can still pass through the normal migration path.
      await agentStub.insertLegacyPersistedState();
      await expect(agentStub.getState()).resolves.toEqual({
        count: 7,
        items: ["legacy"],
        lastUpdated: "migrated"
      });
    });
  });

  describe("validateStateChange validation", () => {
    it("should not broadcast state if validateStateChange throws", async () => {
      const room = `throwing-state-${crypto.randomUUID()}`;

      // Connect a WebSocket client first
      const { ws } = await connectWS(
        `/agents/test-throwing-state-agent/${room}`
      );

      // Collect all messages
      const messages: Array<{ type: string; state?: unknown }> = [];
      ws.addEventListener("message", (e: MessageEvent) => {
        messages.push(JSON.parse(e.data as string));
      });

      await initialFrames(messages);

      // Clear messages to only capture new ones
      const initialCount = messages.length;

      // Get the agent stub and try to set invalid state (count = -1 triggers throw)
      const agentStub = await getAgentByName(env.TestThrowingStateAgent, room);

      // This should throw in validateStateChange (sync gate)
      try {
        await agentStub.updateState({
          count: -1,
          items: ["invalid"],
          lastUpdated: "should-not-broadcast"
        });
      } catch {
        // Expected to throw
      }

      // A valid update after it is broadcast in order on the same socket, so
      // once its broadcast arrives, one for the rejected update would have too.
      await agentStub.updateState({
        count: 7,
        items: ["marker"],
        lastUpdated: "after-rejected"
      });
      await arrived(
        messages,
        (m) =>
          m.type === MessageType.CF_AGENT_STATE &&
          (m.state as { count?: number } | undefined)?.count === 7
      );

      // If validateStateChange throws, state should NOT be broadcast
      const newMessages = messages.slice(initialCount);
      const stateMessages = newMessages.filter(
        (m) => m.type === MessageType.CF_AGENT_STATE
      );
      expect(
        stateMessages.map((m) => (m.state as { count?: number }).count)
      ).toEqual([7]);

      ws.close();
    });

    it("should broadcast state when validateStateChange succeeds", async () => {
      const room = `valid-state-${crypto.randomUUID()}`;

      // Connect a WebSocket client first
      const { ws } = await connectWS(
        `/agents/test-throwing-state-agent/${room}`
      );

      // Collect all messages
      const messages: Array<{ type: string; state?: { count?: number } }> = [];
      ws.addEventListener("message", (e: MessageEvent) => {
        messages.push(JSON.parse(e.data as string));
      });

      await initialFrames(messages);

      // Clear messages to only capture new ones
      const initialCount = messages.length;

      // Get the agent stub and set valid state
      const agentStub = await getAgentByName(env.TestThrowingStateAgent, room);

      await agentStub.updateState({
        count: 42,
        items: ["valid"],
        lastUpdated: "should-broadcast"
      });

      // Then a second update: once its broadcast arrives, every broadcast
      // for the first has arrived too.
      await agentStub.updateState({
        count: 7,
        items: ["marker"],
        lastUpdated: "after-valid"
      });
      await arrived(
        messages,
        (m) => m.type === MessageType.CF_AGENT_STATE && m.state?.count === 7
      );

      // Should have received exactly one broadcast for the first update
      const newMessages = messages
        .slice(initialCount)
        .filter((m) => m.state?.count !== 7);
      const stateMessages = newMessages.filter(
        (m) => m.type === MessageType.CF_AGENT_STATE
      );

      expect(stateMessages.length).toBe(1);
      expect(stateMessages[0].state?.count).toBe(42);

      ws.close();
    });

    it("should still broadcast state even if onStateChanged throws", async () => {
      const room = `on-state-changed-throws-${crypto.randomUUID()}`;

      // Connect a WebSocket client first
      const { ws } = await connectWS(
        `/agents/test-throwing-state-agent/${room}`
      );

      // Collect all messages
      const messages: Array<{ type: string; state?: { count?: number } }> = [];
      ws.addEventListener("message", (e: MessageEvent) => {
        messages.push(JSON.parse(e.data as string));
      });

      await initialFrames(messages);

      // Clear messages to only capture new ones
      const initialCount = messages.length;

      const agentStub = await getAgentByName(env.TestThrowingStateAgent, room);
      await agentStub.clearOnErrorCalls();

      // This triggers onStateChanged to throw (count === -2) but should not block broadcast
      await agentStub.updateState({
        count: -2,
        items: ["still-broadcast"],
        lastUpdated: "onStateChanged-throws"
      });

      // A second update's broadcast arrives after every one for the first.
      await agentStub.updateState({
        count: 7,
        items: ["marker"],
        lastUpdated: "after-throwing-hook"
      });
      await arrived(
        messages,
        (m) => m.type === MessageType.CF_AGENT_STATE && m.state?.count === 7
      );

      const newMessages = messages
        .slice(initialCount)
        .filter((m) => m.state?.count !== 7);
      const stateMessages = newMessages.filter(
        (m) => m.type === MessageType.CF_AGENT_STATE
      );

      expect(stateMessages.length).toBe(1);
      expect(stateMessages[0].state?.count).toBe(-2);

      // Error should have been routed through onError (best-effort). The hook
      // runs after the broadcast, in its own task, so wait for the error.
      await vi.waitFor(
        async () => {
          const errors = await agentStub.getOnErrorCalls();
          expect(errors.some((e) => e.includes("onStateChanged failed"))).toBe(
            true
          );
        },
        { timeout: 5000, interval: 10 }
      );

      ws.close();
    });

    it("should send CF_AGENT_STATE_ERROR to client when validateStateChange rejects a client-originated update", async () => {
      const room = `validate-client-${crypto.randomUUID()}`;

      const { ws } = await connectWS(
        `/agents/test-throwing-state-agent/${room}`
      );

      // Wait for the initial identity, state and MCP metadata.
      // The state getter's first access may broadcast an extra state message,
      // and the retained-run collection replay may still follow MCP metadata.
      let initMsg: { type: string };
      do {
        initMsg = (await waitForMessage(ws)) as { type: string };
      } while (initMsg.type !== MessageType.CF_AGENT_MCP_SERVERS);

      const errorResponse = waitForMessage(
        ws,
        1000,
        MessageType.CF_AGENT_STATE_ERROR
      );
      // Send invalid state from the client (count: -1 triggers validateStateChange throw)
      ws.send(
        JSON.stringify({
          type: MessageType.CF_AGENT_STATE,
          state: { count: -1, items: ["invalid"], lastUpdated: "client" }
        })
      );

      // Wait for the error response deterministically
      const errorMsg = (await errorResponse) as {
        type: string;
        error?: string;
      };

      // Should have received a CF_AGENT_STATE_ERROR
      expect(errorMsg.type).toBe(MessageType.CF_AGENT_STATE_ERROR);
      expect(errorMsg.error).toBe("State update rejected");

      ws.close();
    });

    it("should send state broadcast (not error) for valid client-originated updates", async () => {
      const room = `validate-client-valid-${crypto.randomUUID()}`;

      const { ws } = await connectWS(
        `/agents/test-throwing-state-agent/${room}`
      );

      const messages: Array<{ type: string; state?: { count?: number } }> = [];
      ws.addEventListener("message", (e: MessageEvent) => {
        messages.push(JSON.parse(e.data as string));
      });
      await initialFrames(messages);

      // Send valid state from the client
      ws.send(
        JSON.stringify({
          type: MessageType.CF_AGENT_STATE,
          state: { count: 10, items: ["valid"], lastUpdated: "client" }
        })
      );

      // Once the update is stored, a server update's broadcast on the same
      // socket arrives after any error frame for the client's.
      const agentStub = await getAgentByName(env.TestThrowingStateAgent, room);
      await vi.waitFor(
        async () => {
          expect((await agentStub.getState())?.count).toBe(10);
        },
        { timeout: 5000, interval: 10 }
      );
      await agentStub.updateState({
        count: 7,
        items: ["marker"],
        lastUpdated: "after-client"
      });
      await arrived(
        messages,
        (m) => m.type === MessageType.CF_AGENT_STATE && m.state?.count === 7
      );

      // Should NOT have received an error
      const errorMessages = messages.filter(
        (m) => m.type === MessageType.CF_AGENT_STATE_ERROR
      );
      expect(errorMessages.length).toBe(0);

      ws.close();
    });
  });

  describe("onStateChanged hook", () => {
    it("should call onStateChanged after setState (server-side)", async () => {
      const room = `persisted-hook-${crypto.randomUUID()}`;
      const agentStub = await getAgentByName(env.TestPersistedStateAgent, room);

      await agentStub.clearPersistedCalls();

      await agentStub.updateState({
        count: 7,
        items: ["persisted"],
        lastUpdated: "server"
      });

      // onStateChanged runs via waitUntil; poll until observed
      let calls: Array<{ state: unknown; source: string }> = [];
      const start = Date.now();
      while (Date.now() - start < 2000) {
        calls = await agentStub.getPersistedCalls();
        if (calls.length > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      expect(calls.length).toBeGreaterThanOrEqual(1);
      const last = calls[calls.length - 1];
      expect(last.source).toBe("server");
      expect((last.state as { count: number }).count).toBe(7);
    });

    it("should call onStateChanged with connection source for client-originated updates", async () => {
      const room = `persisted-hook-client-${crypto.randomUUID()}`;

      const { ws } = await connectWS(
        `/agents/test-persisted-state-agent/${room}`
      );

      // Consume initial messages (identity, state, mcp_servers)
      await waitForMessage(ws);
      await waitForMessage(ws);
      await waitForMessage(ws);

      const agentStub = await getAgentByName(env.TestPersistedStateAgent, room);
      await agentStub.clearPersistedCalls();

      // Send state update from client
      ws.send(
        JSON.stringify({
          type: MessageType.CF_AGENT_STATE,
          state: { count: 99, items: ["from-client"], lastUpdated: "client" }
        })
      );

      // Poll for the hook to fire
      let calls: Array<{ state: unknown; source: string }> = [];
      const start = Date.now();
      while (Date.now() - start < 2000) {
        calls = await agentStub.getPersistedCalls();
        if (calls.length > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      expect(calls.length).toBeGreaterThanOrEqual(1);
      const last = calls[calls.length - 1];
      // Source should be a connection ID (not "server")
      expect(last.source).not.toBe("server");
      expect((last.state as { count: number }).count).toBe(99);

      ws.close();
    });

    it("should throw if both onStateUpdate and onStateChanged are overridden on the same class", async () => {
      const room = `both-hooks-${crypto.randomUUID()}`;

      // The error is thrown at construction time (in the Agent constructor),
      // so getAgentByName itself will reject.
      let threw = false;
      let errorMessage = "";
      try {
        const agentStub = await getAgentByName(env.TestBothHooksAgent, room);
        await agentStub.updateState({
          count: 1,
          items: [],
          lastUpdated: null
        });
      } catch (e) {
        threw = true;
        errorMessage = e instanceof Error ? e.message : String(e);
      }
      expect(threw).toBe(true);
      expect(errorMessage).toContain(
        "Cannot override both onStateChanged and onStateUpdate"
      );
    });
  });
});
