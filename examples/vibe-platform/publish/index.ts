import agents from "../.wrangler/agents.txt";
import { hash, maxSnapshotBytes, snapshotDigest } from "./snapshot";
import { deploy, readSnapshot } from "./worker";

type Env = { CLIENT_ID: string; ACCOUNT_ID: string; SUBDOMAIN: string };
const oauth = "https://dash.cloudflare.com/oauth2/";
const cookie = "__Host-studio";
const headers = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
};
function session(value = "") {
  return `${cookie}=${value}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=${value ? 600 : 0}`;
}

async function start(request: Request, client_id: string, redirect_uri: string) {
  // Require an explicit navigation from the top-level editor. An authored
  // worker may call fetch on this origin, but cannot initiate this gesture.
  if (request.headers.get("sec-fetch-dest") !== "document" || request.headers.get("sec-fetch-user") !== "?1")
    return new Response("Click Deploy in Studio.", { status: 403 });
  const digest = (await request.formData()).get("digest");
  if (typeof digest !== "string" || !/^[\w-]{43}$/.test(digest))
    return new Response("Invalid project digest", { status: 400 });
  const verifier = crypto.randomUUID() + crypto.randomUUID();
  const state = crypto.randomUUID();
  const params = new URLSearchParams({
    client_id,
    redirect_uri,
    state,
    response_type: "code",
    scope: "workers-scripts.admin",
    code_challenge_method: "S256",
    code_challenge: await hash(verifier),
  });
  return new Response(null, {
    status: 303,
    headers: {
      ...headers,
      location: oauth + "auth?" + params,
      "set-cookie": session([state, verifier, digest].join(".")),
    },
  });
}

async function finish(request: Request, env: Env, redirect_uri: string) {
  const reply = (result: { error: string } | { url: string }, status = 200) =>
    Response.json(result, { status, headers: { ...headers, "set-cookie": session() } });
  const stored = request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(cookie + "="));
  const [state, verifier, digest] = stored?.slice(cookie.length + 1).split(".") ?? [];
  const multipart = request.headers.get("content-type")?.startsWith("multipart/form-data;");
  if (!state || !verifier || !digest || !multipart)
    return reply({ error: "Deployment expired. Return to Studio and retry." }, 403);
  if (Number(request.headers.get("content-length")) > maxSnapshotBytes + 1024 * 1024)
    return reply({ error: "Build too large for this publisher. Use Export instead." }, 413);
  const body = await request.formData();
  const code = body.get("code");
  const manifest = body.get("project");
  const parts = body.getAll("asset");
  const files = parts.filter((part) => typeof part !== "string");
  if (
    body.get("state") !== state ||
    typeof code !== "string" ||
    !code ||
    typeof manifest !== "string" ||
    files.length !== parts.length ||
    (await snapshotDigest(manifest, files)) !== digest
  )
    return reply({ error: "The deployment no longer matches the approved project." }, 403);
  const project = readSnapshot(manifest, files);
  if (!project) return reply({ error: "Invalid build." }, 400);

  const client_id = env.CLIENT_ID;
  const exchange = await fetch(oauth + "token", {
    method: "POST",
    body: new URLSearchParams({
      client_id,
      redirect_uri,
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
    }),
  });
  if (!exchange.ok)
    return reply({ error: `Cloudflare authorization failed (HTTP ${exchange.status}).` }, 403);
  const { access_token } = await exchange.json<{ access_token?: string }>();
  if (!access_token) return reply({ error: "No Cloudflare access token received." }, 403);
  let result: { url: string } | { error: string };
  try {
    const name = await deploy(project, agents, access_token, env.ACCOUNT_ID);
    result = { url: `https://${name}.${env.SUBDOMAIN}.workers.dev/` };
  } catch (error) {
    result = { error: error instanceof Error ? error.message : "Deployment failed." };
  }
  // Never persist tokens or send them to a browser or project.
  const revoked = await fetch(oauth + "revoke", {
    method: "POST",
    body: new URLSearchParams({
      client_id,
      token: access_token,
      token_type_hint: "access_token",
    }),
  }).then(
    (response) => response.ok,
    () => false,
  );
  return Response.json(
    { ...result, revoked },
    {
      status: "error" in result ? 502 : 200,
      headers: { ...headers, "set-cookie": session() },
    },
  );
}

export default {
  async fetch(request: Request, env: Env) {
    const { origin, pathname } = new URL(request.url);
    if (!env.CLIENT_ID || !env.ACCOUNT_ID || !env.SUBDOMAIN)
      return new Response("Unconfigured", { status: 503 });
    const redirect = origin + "/publish/callback";
    if (request.method === "GET" && pathname === "/publish/config")
      return Response.json({ subdomain: env.SUBDOMAIN }, { headers });
    if (request.method === "GET" && pathname === "/publish/callback")
      return new Response(
        `<!DOCTYPE html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Deployment · DO Studio</title><link rel="stylesheet" href="/publish.css">
<main><img width="36" src="/canopy.svg" alt=""><h1>DO Studio</h1>
<p role="status">Publishing your app…</p><a id="app" hidden></a>
<a href="/">Return to workspace</a></main><script src="/finish.js"></script></html>`,
        { headers: { ...headers, "content-type": "text/html; charset=utf-8" } },
      );
    if (request.method !== "POST" || request.headers.get("origin") !== origin)
      return new Response("Forbidden", { status: 403 });
    try {
      if (pathname === "/publish/start") return await start(request, env.CLIENT_ID, redirect);
      if (pathname === "/publish/finish") return await finish(request, env, redirect);
      return new Response(null, { status: 404 });
    } catch {
      return Response.json({ error: "Deployment request failed." }, { status: 400, headers });
    }
  },
} satisfies ExportedHandler<Env>;
