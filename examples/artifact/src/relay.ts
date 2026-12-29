import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { WebSocket as Peer, WebSocketServer } from "ws";
import { z } from "zod";
import { openTunnel, pairProtocol } from "./pair.ts";

const host = "127.0.0.1";
const directory = () => join(process.env.ARTIFACT_HOME || join(homedir(), ".artifact"), "sessions");
const descriptor = z.strictObject({
  id: z.uuid(),
  port: z.int().min(1).max(65535),
  origin: z.string(),
  key: z.base64url(),
});

// A crash can leave a file or another foreground process can reuse the port.
// Only the matching live relay counts. Never send the CLI key during discovery.
async function active() {
  const dir = directory();
  if (!existsSync(dir)) return [];
  const found = await Promise.all(
    readdirSync(dir).map(async (name) => {
      if (!name.endsWith(".json")) return;
      try {
        const entry = descriptor.parse(JSON.parse(readFileSync(join(dir, name), "utf8")));
        const probe = await fetch(`http://${host}:${entry.port}/`, {
          method: "HEAD",
          redirect: "error",
          signal: AbortSignal.timeout(1_000),
        });
        if (probe.headers.get("artifact-session") === entry.id) return entry;
      } catch {
        // File or tab went away during discovery.
      }
    }),
  );
  return found.filter((entry) => entry !== undefined);
}

export async function sessions() {
  return (await active()).map(({ id, origin }) => ({ id, origin }));
}

const cliProtocol = (key: string) => `artifact-cli.${key}`;
const tunnelTimeoutMs = 10_000;

export async function openSession(id?: string): Promise<WebSocket> {
  const matches = (await active()).filter((s) => id === undefined || id === s.id);
  const [target] = matches;
  if (!target) throw new Error("No matching session. Run artifact connect or artifact ls.");
  if (matches.length > 1)
    throw new Error("Multiple sessions. Choose one with --session from artifact ls.");
  const socket = new WebSocket(`ws://${host}:${target.port}/cli`, cliProtocol(target.key));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      fail();
      socket.close();
    }, tunnelTimeoutMs + 1_000);
    const fail = () => {
      clearTimeout(timer);
      reject(new Error("Artifact tab unavailable. Check the paired tab and run artifact ls."));
    };
    socket.onerror = socket.onclose = fail;
    socket.onopen = () => {
      clearTimeout(timer);
      socket.onopen = socket.onerror = socket.onclose = null;
      resolve(socket);
    };
  });
}

function forward(from: Peer, to: Peer) {
  from.on("message", (data, binary) => {
    if (to.readyState === Peer.OPEN) to.send(data, { binary });
  });
  from.once("close", () => to.close());
}

export async function connect(site: string): Promise<void> {
  const url = URL.parse(site);
  if (!url || !/^https?:$/.test(url.protocol) || url.href !== url.origin + "/")
    throw new Error("Expected an HTTP(S) origin, e.g. http://localhost:5173.");
  const { origin } = url;
  const id = randomUUID();
  const secret = randomBytes(16).toString("base64url");
  const key = randomBytes(32).toString("base64url");
  const sockets = new WebSocketServer({ noServer: true });
  const pending = new Map<string, (tab?: Peer) => void>();
  let control: Peer | undefined;
  const server = createServer((req, res) => {
    if (
      req.method === "HEAD" &&
      req.url === "/" &&
      req.headers.host === address &&
      req.headers.origin === undefined &&
      control?.readyState === Peer.OPEN
    ) {
      res.setHeader("artifact-session", id);
    }
    res.end();
  });
  server.listen(0, host);
  await once(server, "listening");
  const bound = server.address();
  if (!bound || typeof bound === "string") throw new Error("Expected a loopback port.");
  const { port } = bound;
  const address = `${host}:${port}`;
  const dir = directory();
  const file = join(dir, id + ".json");
  const stop = () => {
    if (!server.listening) return;
    server.close();
    server.closeAllConnections();
    for (const cancel of pending.values()) cancel();
    for (const peer of sockets.clients) peer.terminate();
    sockets.close();
  };
  server.on("upgrade", (request, stream, head) => {
    stream.on("error", () => stream.destroy());
    const { headers, url } = request;
    const protocol = headers["sec-websocket-protocol"];
    const reject = () => stream.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    if (!server.listening || headers.host !== address || !url) return reject();
    const accept = (ready: (peer: Peer) => void) =>
      sockets.handleUpgrade(request, stream, head, (peer) => {
        peer.on("error", () => peer.terminate());
        ready(peer);
      });
    if (headers.origin === origin && protocol === pairProtocol(secret)) {
      if (url === "/pair" && !control) {
        return accept((peer) => {
          control = peer;
          console.error("Paired", origin, "as", id);
          peer.once("close", stop);
        });
      }
      const attach = pending.get(url);
      return attach ? accept(attach) : reject();
    }
    if (
      headers.origin !== undefined ||
      protocol !== cliProtocol(key) ||
      url !== "/cli" ||
      control?.readyState !== Peer.OPEN
    )
      return reject();

    // As in Rook, hold the CLI upgrade until the browser answers. No queued RPC
    // frames and no command socket can be reassigned to a different tab.
    const open = openTunnel.parse({ type: "open", id: randomUUID() });
    const path = "/tunnel/" + open.id;
    const timer = setTimeout(() => stream.destroy(), tunnelTimeoutMs);
    const forget = () => {
      clearTimeout(timer);
      pending.delete(path);
    };
    stream.once("close", forget);
    pending.set(path, (tab) => {
      forget();
      if (!tab) return stream.destroy();
      if (stream.destroyed) return tab.terminate();
      accept((cli) => {
        forward(cli, tab);
        forward(tab, cli);
      });
    });
    control.send(JSON.stringify(open));
  });
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify({ id, origin, port, key }), { mode: 0o600, flag: "wx" });
    process.stdout.write(`${port}.${secret}\n`);
    await once(server, "close");
  } finally {
    stop();
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    rmSync(file, { force: true });
  }
}
