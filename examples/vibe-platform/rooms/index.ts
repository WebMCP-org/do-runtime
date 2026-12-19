export { Match } from "../starter/game/server/agent";

interface Env {
  MATCHES: DurableObjectNamespace;
  LIMIT: RateLimit;
}

// Only the checked-in game runs here. A table accepts moves, never user code.
export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    const room = url.searchParams.get("room");
    if (url.pathname !== "/api/game" || !room || !/^[a-f0-9]{32}$/.test(room))
      return new Response(null, { status: 404 });
    if (!["GET", "POST"].includes(request.method)) return new Response(null, { status: 405 });
    if (request.method === "POST" || request.headers.has("upgrade")) {
      if (request.headers.get("origin") !== url.origin) return new Response(null, { status: 403 });
    }
    const { success } = await env.LIMIT.limit({ key: request.headers.get("cf-connecting-ip") ?? "local" });
    if (!success) return new Response("Slow down and retry in a minute.", { status: 429 });
    if (request.method === "POST" && Number(request.headers.get("content-length") ?? Infinity) > 256)
      return new Response(null, { status: 413 });
    return env.MATCHES.getByName(room).fetch(request);
  },
};
