// The browser supplies code as data. Only Cloudflare's new Worker evaluates it.
// Do not accept a target path, account, existing Worker name or bindings from a project.
export type Snapshot = { actor: string; server: string; app: string; html: string };

export function isSnapshot(value: Partial<Snapshot>): value is Snapshot {
  return (
    typeof value?.actor === "string" &&
    /^[$A-Z_a-z][$\w]*$/.test(value.actor) &&
    [value.server, value.app, value.html].every((field) => typeof field === "string")
  );
}

export function upload(snapshot: Snapshot, sdk: string) {
  const { actor, server, app, html } = snapshot;
  const form = new FormData();
  form.set(
    "metadata",
    JSON.stringify({
      main_module: "worker.mjs",
      compatibility_date: "2026-08-20",
      compatibility_flags: ["nodejs_compat"],
      bindings: [{ type: "durable_object_namespace", name: "AGENT", class_name: actor }],
      migrations: { new_tag: "v1", new_sqlite_classes: [actor] },
    }),
  );
  function part(name: string, source: string, type = "application/javascript+module") {
    form.set(name, new Blob([source], { type }), name);
  }
  part("agents", sdk);
  part("server.mjs", server);
  part("index.html", html, "text/plain");
  part("app.txt", app, "text/plain");
  part(
    "worker.mjs",
    `export { ${actor} } from "./server.mjs";
import html from "./index.html";
import app from "./app.txt";
export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/api/")) return env.AGENT.getByName("default").fetch(request);
    if (pathname === "/app.js") return new Response(app, { headers: { "content-type": "text/javascript" } });
    if (pathname === "/") return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
    return new Response(null, { status: 404 });
  }
};`,
  );
  return form;
}

export async function deploy(snapshot: Snapshot, sdk: string, token: string, account: string) {
  const name = "fern-" + crypto.randomUUID().replaceAll("-", "");
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${name}`;
  const headers = { authorization: `Bearer ${token}` };
  const put = await fetch(base, {
    method: "PUT",
    headers: { ...headers, "if-none-match": "*" },
    body: upload(snapshot, sdk),
  });
  if (!put.ok) {
    const failure = (await put.json().catch(() => null)) as { errors?: { code: number }[] } | null;
    const code = failure?.errors?.[0]?.code;
    throw new Error(`Worker upload failed (HTTP ${put.status}${code ? ", Cloudflare " + code : ""}).`);
  }
  const route = await fetch(base + "/subdomain", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ enabled: true, previews_enabled: false }),
  });
  if (!route.ok)
    throw new Error(`Worker ${name} created. Could not enable workers.dev (HTTP ${route.status}).`);
  return name;
}
