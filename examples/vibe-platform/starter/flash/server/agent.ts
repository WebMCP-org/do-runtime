import { DurableObject } from "cloudflare:workers";
import { settings } from "../src/rules";
import { config } from "./config";
import { newMatch, tick, play, snapshot, type Match } from "./referee";

export class Flash extends DurableObject {
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS match_state(id INTEGER PRIMARY KEY, value TEXT NOT NULL)",
    );
  }
  private read(): Match | undefined {
    const row = this.ctx.storage.sql
      .exec<{ value: string }>("SELECT value FROM match_state WHERE id=1")
      .toArray()[0];
    return row && JSON.parse(row.value);
  }
  private async save(s: Match) {
    s.revision++;
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO match_state VALUES(1,?)", JSON.stringify(s));
    if (s.solo) return;
    if (s.due) await this.ctx.storage.setAlarm(s.due);
    const message = JSON.stringify(snapshot(s));
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(message);
      } catch {
        ws.close();
      }
    }
  }
  async alarm() {
    const s = this.read();
    if (!s?.due) return;
    if (tick(s, Date.now())) await this.save(s);
    else await this.ctx.storage.setAlarm(s.due);
  }
  webSocketMessage(socket: WebSocket) {
    socket.close(1008, "Read only");
  }
  async fetch(req: Request) {
    const solo = new URL(req.url).pathname === "/api/practice";
    const key = req.headers.get("x-player") ?? "";
    const post = req.method === "POST";
    const data = post ? await req.json<Record<string, unknown>>().catch(() => null) : null;
    if (post && (!data || typeof data !== "object" || (!solo && !/^[a-f0-9]{64}$/.test(key))))
      return new Response(null, { status: 400 });
    // Read only after parsing. There is no await between checking a turn and committing it.
    const prior = this.read();
    let rules = prior?.game.settings;
    if (solo) rules = settings(config);
    else if (!prior && data?.action === "join") rules = settings(data.settings);
    if (!rules) return new Response(null, { status: prior || post || solo ? 400 : 404 });
    let s = prior ?? newMatch(rules, solo);
    if (s.solo !== solo) return new Response(null, { status: 404 });
    if (!solo && req.headers.get("upgrade") === "websocket") {
      const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify(snapshot(s)));
      return new Response(null, { status: 101, webSocket: client });
    }
    let changed = !prior;
    if (solo && JSON.stringify(rules) !== JSON.stringify(s.game.settings)) {
      s = newMatch(rules, true);
      changed = true;
    }
    const now = Date.now();
    // Fern's local actor wakes on a preview request. Hosted rooms use durable alarms.
    if ((solo || s.game.phase === "go") && tick(s, now)) changed = true;
    let seat = solo ? 0 : s.seats.indexOf(key);
    let status = 200;
    if (data?.action === "join") {
      if (seat < 0 && s.seats.length < 2) {
        seat = s.seats.push(key) - 1;
        changed = true;
      }
    } else if (data) {
      if (seat !== 0 && seat !== 1) status = 403;
      else if (play(s, seat, data, now)) changed = true;
      else status = 409;
    }
    if (changed) await this.save(s);
    return Response.json({ seat, game: snapshot(s) }, { status, headers: { "cache-control": "no-store" } });
  }
}
