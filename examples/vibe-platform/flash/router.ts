interface Env {
  AGENT: DurableObjectNamespace;
  LIMIT: RateLimit;
  ASSETS: Fetcher;
}
export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    const id = /^\/api\/flash\/([a-f0-9]{32})$/.exec(url.pathname)?.[1];
    if (!id || url.search) return new Response(null, { status: 404 });
    const write = request.method === "POST";
    if (!write && request.method !== "GET") return new Response(null, { status: 405 });
    if ((write || request.headers.has("upgrade")) && request.headers.get("origin") !== url.origin)
      return new Response(null, { status: 403 });
    if (write && Number(request.headers.get("content-length") ?? Infinity) > 512)
      return new Response(null, { status: 413 });
    const { success } = await env.LIMIT.limit({ key: request.headers.get("cf-connecting-ip") ?? "local" });
    if (!success) return new Response(null, { status: 429 });
    return env.AGENT.getByName(id).fetch(request);
  },
};
