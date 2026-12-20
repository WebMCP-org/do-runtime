import { newMessagePortRpcSession, RpcTarget } from "capnweb";
import { config } from "../starter/flash/server/config";
import { newMatch, tick, play, snapshot } from "../starter/flash/server/referee";
import { AGENT_ORIGIN, type AgentRpc, type AgentBoot } from "../src/wire";

class Log extends RpcTarget {
  log(line: string, error: boolean) {
    if (error) console.warn(line);
  }
}

// Use Studio's SQLite/OPFS worker with a compiled-in class. No editor,
// bundler or network round trip is needed to play against Pip.
export function practice() {
  const worker = new Worker(new URL("../src/worker/agent.worker.ts", import.meta.url), {
    name: "flash-practice",
    type: "module",
  });
  const { port1, port2 } = new MessageChannel();
  worker.postMessage({ port: port2, source: { starter: "flash" } } satisfies AgentBoot, [port2]);
  const actor = newMessagePortRpcSession<AgentRpc>(port1, new Log());
  const ready = actor.ready();
  addEventListener("pagehide", () => worker.terminate(), { once: true });
  addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });
  return async (body?: string) => {
    await ready;
    const reply = await actor.request({
      method: body ? "POST" : "GET",
      url: AGENT_ORIGIN + "/api/practice",
      headers: [],
      ...(body ? { body: new TextEncoder().encode(body) } : {}),
    });
    return new Response(reply.body.slice(), { status: reply.status });
  };
}

// With no OPFS, use the same transitions for one tab. Never send practice moves to the network.
export function temporaryPractice() {
  const match = newMatch(config, true);
  return async (body?: string) => {
    const now = Date.now();
    tick(match, now);
    if (body) play(match, 0, JSON.parse(body), now);
    match.revision++;
    return Response.json({ seat: 0, game: snapshot(match) });
  };
}
