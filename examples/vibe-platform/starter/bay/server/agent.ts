import { config } from "./config";
import { Agent } from "agents";
import { lobby, move, practice, pilot, type Game, type Move } from "../src/rules";

type Feedback = { action: "pin" } | { action: "review" } | { action: "note"; message?: string };
type Table = Game & { deadline: number };
export class Harbor extends Agent<Cloudflare.Env, Table> {
  initialState = { ...lobby(config), deadline: 0 };
  shouldConnectionBeReadonly() {
    return true;
  }
  // One pending pin per seat. A trade can settle while its recipient is typing.
  // Keep the captured turn private and independent of the game's revision.
  private feedback(
    seat: number,
    { action, revision, message }: Feedback & { revision: number; message?: string },
  ) {
    const fail = (status: number) => new Response(null, { status });
    if (seat < 0 || !this.state.round || (action === "review" && seat !== 0)) return fail(403);
    this.sql`CREATE TABLE IF NOT EXISTS notes (
       seat INTEGER, revision INTEGER, snapshot TEXT NOT NULL, message TEXT,
       PRIMARY KEY(seat,revision))`;
    if (action === "review") {
      const rows = this.sql<{
        seat: number;
        message: string;
        snapshot: string;
      }>`SELECT seat,message,snapshot FROM notes WHERE message IS NOT NULL ORDER BY revision DESC,seat`;
      return Response.json(
        rows.map((row) => ({ ...row, snapshot: JSON.parse(row.snapshot) })),
        { headers: { "cache-control": "no-store" } },
      );
    }
    if (!Number.isSafeInteger(revision)) return fail(400);
    if (action === "pin") {
      if (this.state.revision !== revision) return fail(409);
      this.sql`DELETE FROM notes WHERE seat=${seat} AND message IS NULL`;
      this
        .sql`INSERT OR IGNORE INTO notes(seat,revision,snapshot) VALUES(${seat},${revision},${JSON.stringify(this.state)})`;
      const [pin] = this.sql<{
        message: string | null;
      }>`SELECT message FROM notes WHERE seat=${seat} AND revision=${revision}`;
      return Response.json(pin);
    }
    if (typeof message !== "string" || !message.trim() || message.length > 120) return fail(400);
    const [saved] = this.sql<{
      revision: number;
    }>`UPDATE notes SET message=${message.trim()} WHERE seat=${seat} AND revision=${revision} RETURNING revision`;
    if (!saved) return fail(409);
    this
      .sql`DELETE FROM notes WHERE rowid IN (SELECT rowid FROM notes WHERE message IS NOT NULL ORDER BY revision DESC,seat LIMIT -1 OFFSET 100)`;
    return new Response(null, { status: 204 });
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
    const data = await request.json<(Move | Feedback) & { revision: number }>().catch(() => null);
    // No awaits between checking the current revision and committing the move.
    const before = this.state;
    if (!data) return reply(400);
    if (data.action === "pin" || data.action === "review" || data.action === "note") {
      if (solo) return reply(403);
      return this.feedback(readSeat(), data);
    }
    if (data.revision !== before.revision) return reply(409);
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
