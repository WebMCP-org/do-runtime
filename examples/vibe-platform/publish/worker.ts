import { z } from "zod";
import { assetType } from "../src/asset-path";
import type { Snapshot } from "./snapshot";

// The browser supplies code as data. Only Cloudflare's new Worker evaluates it.
// Module names, account, Worker name and bindings always come from the publisher.
const manifest = z.strictObject({
  actor: z.string().regex(/^[$A-Z_a-z][$\w]*$/),
  server: z.string(),
  app: z.string(),
  html: z.string(),
  assets: z.array(z.object({ path: z.string(), size: z.int().nonnegative() })),
});

export function readSnapshot(text: string, files: File[]): Snapshot | null {
  const parsed = manifest.safeParse(JSON.parse(text));
  if (!parsed.success || parsed.data.assets.length !== files.length) return null;
  const { assets, ...code } = parsed.data;
  const entries: Snapshot["assets"] = [];
  const paths = new Set<string>();
  for (const [i, { path, size }] of assets.entries()) {
    const file = files[i];
    if (!file || file.size !== size || paths.has(path)) return null;
    assetType(path);
    entries.push({ path, file });
    paths.add(path);
  }
  return { ...code, assets: entries };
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
  function part(name: string, source: string | Blob, type = "application/javascript+module") {
    form.set(name, new Blob([source], { type }), name);
  }
  part("agents", sdk);
  part("server.mjs", server);
  part("index.html", html, "text/plain");
  part("app.txt", app, "text/plain");
  // Cloudflare exposes data modules as ArrayBuffers. Keep the user path
  // solely as a lookup key and assign each module a publisher-owned name.
  const imports: string[] = [];
  const routes = snapshot.assets.map(({ path, file }, i) => {
    const name = `asset-${i}.bin`;
    part(name, file, "application/octet-stream");
    imports.push(`import asset${i} from "./${name}";`);
    return `[${JSON.stringify(path)}, [asset${i}, ${JSON.stringify(assetType(path))}]]`;
  });
  part(
    "worker.mjs",
    `export { ${actor} } from "./server.mjs";
import html from "./index.html";
import app from "./app.txt";
${imports.join("\n")}
const assets = new Map([${routes.join(",")}]);
export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/api/")) return env.AGENT.getByName("default").fetch(request);
    if (pathname === "/app.js") return new Response(app, { headers: { "content-type": "text/javascript" } });
    if (pathname === "/") return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
    const asset = assets.get(pathname);
    if (asset) return new Response(request.method === "HEAD" ? null : asset[0], {
      headers: { "content-type": asset[1], "x-content-type-options": "nosniff" },
    });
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
