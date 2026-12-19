import { config } from "./config";
import { Agent } from "agents";
import { lobby, move, practice, pilot, type Game, type Move } from "../src/rules";

type Table = Game & { deadline: number };
export class Harbor extends Agent<Cloudflare.Env, Table> {
  initialState = { ...lobby(config), deadline: 0 };
  shouldConnectionBeReadonly() {
    return true;
  }
  async onRequest(request: Request) {
    const solo = new URL(request.url).pathname === "/api/table";
    const token = request.headers.get("x-captain") ?? "";
    // The SDK broadcasts state. Seat credentials must never be part of that state.
    this.sql`CREATE TABLE IF NOT EXISTS captains (token TEXT PRIMARY KEY, seat INTEGER UNIQUE)`;
    const readSeat = () =>
      solo
        ? 0
        : (this.sql<{ seat: number }>`SELECT seat FROM captains WHERE token = ${token}`[0]?.seat ?? -1);
    const reply = (status = 200) =>
      Response.json(
        { game: this.state, seat: readSeat() },
        { status, headers: { "cache-control": "no-store" } },
      );
    if (request.method === "GET") {
      if (solo) {
        if (!this.state.round) this.setState({ ...practice(config), deadline: 0 });
        else if (JSON.stringify(this.state.rules) !== JSON.stringify(config))
          this.setState({ ...this.state, rules: config, revision: this.state.revision + 1 });
      }
      return reply();
    }
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const data = await request.json<Move & { revision: number }>().catch(() => null);
    // No awaits between checking the current revision and committing the move.
    const before = this.state;
    if (!data || data.revision !== before.revision) return reply(409);
    if (!solo && !/^[a-f0-9]{64}$/.test(token)) return reply(403);
    if (data.action === "skip" && Date.now() < before.deadline) return reply(403);
    const seat = readSeat();
    let next = move(before, seat, data);
    if (!next) return reply(400);
    if (data.action === "join") {
      this.sql`INSERT INTO captains (token,seat) VALUES (${token},${before.players.length})`;
    }
    if (next.solo && next.active === 1 && next.winner === null) next = pilot(next);
    const reset = next.active !== before.active || next.round !== before.round || data.action === "again";
    this.setState({ ...next, deadline: reset ? Date.now() + 120000 : before.deadline });
    return reply();
  }
}
