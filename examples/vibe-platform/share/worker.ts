import { DurableObject } from "cloudflare:workers";
import { command, randomKey, token, type App, type Reply, type View } from "./model";
import { coverage, retainRequests, type Pending } from "./coverage";

interface Env {
  APPS: DurableObjectNamespace<Publication>;
  LIMIT: RateLimit;
  CREATE: RateLimit;
}
interface Stored {
  app: App;
  owner: string;
  link: string | null;
  edition: number;
  sequence: number;
  replies: (Reply & { participant: string })[];
  requests?: Pending[];
}

const headers = { "Cache-Control": "no-store" };
function error(status: number, message: string) {
  return new Response(message, { status, headers });
}
const gone = () => error(404, "This link is no longer available.");

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    const id = /^\/api\/([a-f0-9]{32})$/.exec(url.pathname)?.[1];
    if (!id || url.search) return gone();
    if (request.headers.get("Origin") !== url.origin) return error(403, "Use Fern to open this app.");
    if (request.headers.get("Upgrade") !== "websocket") {
      if (request.method !== "POST") return error(405, "POST required.");
      if (Number(request.headers.get("Content-Length") ?? Infinity) > 64000)
        return error(413, "This app is too large.");
    }
    const ip = request.headers.get("CF-Connecting-IP") ?? "local";
    if (!(await env.LIMIT.limit({ key: ip })).success)
      return error(429, "Too many requests. Try again in a minute.");
    return env.APPS.getByName(id).fetch(request);
  },
};

// All decisions for an app happen against the same synchronous SQLite snapshot.
// No await between checking a link, changing the roster and committing the update.
export class Publication extends DurableObject<Env> {
  async fetch(request: Request) {
    const upgrading = request.headers.get("Upgrade") === "websocket";
    // The browser offers a credential as a second protocol. Echo only "fern".
    const key = upgrading
      ? /^fern,\s*([a-f0-9]{32})$/.exec(request.headers.get("Sec-WebSocket-Protocol") ?? "")?.[1]
      : /^Bearer ([a-f0-9]{32})$/.exec(request.headers.get("Authorization") ?? "")?.[1];
    if (!key) return gone();
    const kv = this.ctx.storage.kv;
    if (upgrading) {
      const state = kv.get<Stored>("app");
      if (!state || (key !== state.owner && key !== state.link)) return gone();
      const { 0: client, 1: server } = new WebSocketPair();
      this.ctx.acceptWebSocket(server, [key === state.owner ? "owner" : "guest"]);
      return new Response(null, {
        status: 101,
        webSocket: client,
        headers: { "Sec-WebSocket-Protocol": "fern" },
      });
    }

    const parsed = command.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return error(400, "Check the details and try again.");
    const cmd = parsed.data;
    if (cmd.action === "publish" && cmd.edition === 0) {
      const ip = request.headers.get("CF-Connecting-IP") ?? "local";
      if (!(await this.env.CREATE.limit({ key: ip })).success)
        return error(429, "Try publishing again in a minute.");
    }
    let state = kv.get<Stored>("app");
    if (!state && cmd.action === "publish" && cmd.edition === 0) {
      state = { owner: key, link: null, app: cmd.app, edition: 0, sequence: 0, replies: [] };
    }
    if (!state || (key !== state.owner && key !== state.link)) return gone();
    const owner = key === state.owner;
    const participant = request.headers.get("X-Participant");
    const { replies } = state;
    if (cmd.action !== "read") {
      if (state.edition !== cmd.edition) return error(409, "The live app changed. Review it and try again.");
      const manage = cmd.action === "publish" || cmd.action === "reset" || cmd.action === "disable";
      const decide = cmd.action === "assign" || cmd.action === "decline";
      if ((manage || decide) !== owner) return error(403, "This action isn’t available.");
      if (manage) {
        if (cmd.action === "publish") {
          if (cmd.app.kind !== state.app.kind) return error(409, "Start a new app for this blueprint.");
          if (cmd.app.kind === "week" && state.app.kind === "week" && state.requests?.length)
            state.requests = retainRequests(state.app.shifts, cmd.app.shifts, state.requests);
          state.app = cmd.app;
          state.link ??= randomKey();
        } else {
          state.link = cmd.action === "disable" ? null : randomKey();
          delete state.requests;
        }
        state.edition++;
      } else if (decide || cmd.action === "request" || cmd.action === "withdraw") {
        if (state.app.kind !== "week" || (!owner && !token.safeParse(participant).success))
          return error(403, "This action isn’t available.");
        const result = coverage(state.app, state.requests ?? [], cmd, participant ?? "");
        if (typeof result === "string") return error(409, result);
        state.app = result.app;
        state.requests = result.requests;
        if (cmd.action === "assign") state.edition++;
      } else {
        const identity = token.safeParse(participant);
        if (!identity.success || state.app.kind !== (cmd.action === "rsvp" ? "invite" : "signup"))
          return error(403, "This action isn’t available.");
        const mine = replies.findIndex((r) => r.participant === participant);
        if (cmd.action === "leave") {
          if (mine >= 0) replies.splice(mine, 1);
        } else {
          if (mine < 0 && replies.length >= 300) return error(409, "This list is full.");
          const entry = { participant: identity.data, name: cmd.name };
          replies[mine < 0 ? replies.length : mine] =
            cmd.action === "rsvp" ? { ...entry, answer: cmd.answer } : entry;
        }
      }
      state.sequence++;
      kv.put("app", state);
      // Sockets carry invalidations only. A fresh authorized read supplies every view.
      for (const socket of this.ctx.getWebSockets()) {
        if (socket.readyState !== WebSocket.OPEN) continue;
        const guest = this.ctx.getTags(socket).includes("guest");
        if (guest && (cmd.action === "disable" || cmd.action === "reset")) socket.close(4001, "Link closed");
        else if (!guest || cmd.action !== "rsvp") socket.send("changed");
      }
    }

    const view: View = {
      app: state.app,
      edition: state.edition,
      sequence: state.sequence,
      replies: replies
        .filter((r) => owner || state.app.kind === "signup" || r.participant === participant)
        .map(({ participant: _, ...reply }) => reply),
    };
    if (state.app.kind === "week")
      view.requests = (state.requests ?? [])
        .filter((r) => owner || r.participant === participant)
        .map(({ participant: _, ...request }) => request);
    if (owner) view.link = state.link;
    else if (state.app.kind === "signup") view.mine = replies.findIndex((r) => r.participant === participant);
    return Response.json(view, { headers });
  }

  webSocketClose(socket: WebSocket) {
    socket.close();
  }

  webSocketMessage(socket: WebSocket) {
    socket.close(1008, "Read only");
  }
}
