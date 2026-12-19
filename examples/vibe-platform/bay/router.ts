interface Env {
  AGENT: DurableObjectNamespace;
  LIMIT: RateLimit;
  ASSETS: Fetcher;
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    const room = /^\/api\/bay\/([a-f0-9]{32})$/.exec(url.pathname)?.[1];
    if (!room || url.search) return new Response(null, { status: 404 });
    if (!["GET", "POST"].includes(request.method)) return new Response(null, { status: 405 });
    if (request.method === "POST" || request.headers.has("upgrade")) {
      if (request.headers.get("origin") !== url.origin) return new Response(null, { status: 403 });
    }
    if (request.method === "POST" && Number(request.headers.get("content-length") ?? Infinity) > 512)
      return new Response(null, { status: 413 });
    const { success } = await env.LIMIT.limit({ key: request.headers.get("cf-connecting-ip") ?? "local" });
    if (!success) return new Response("Try again in a minute.", { status: 429 });
    return env.AGENT.getByName(room).fetch(request);
  },
};
