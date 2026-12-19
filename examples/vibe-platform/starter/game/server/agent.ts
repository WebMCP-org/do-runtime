import { Agent } from "agents";

const lines = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];
function start(revision: number) {
  return { cells: Array.from({ length: 9 }, (): number[] => []), player: 0, winner: -1, revision };
}

export class Match extends Agent<Cloudflare.Env, ReturnType<typeof start>> {
  initialState = start(0);

  // Remote spectators receive updates. Only the checked HTTP path makes moves.
  shouldConnectionBeReadonly() {
    return true;
  }

  async onRequest(request: Request) {
    if (new URL(request.url).pathname !== "/api/game") return new Response(null, { status: 404 });
    if (request.method === "GET") return Response.json(this.state);
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const move = await request
      .json<{ revision: number; cell?: number; restart?: boolean }>()
      .catch(() => null);
    const state = this.state;
    if (!move || move.revision !== state.revision) return Response.json(state, { status: 409 });
    const next = move.restart === true ? start(state.revision + 1) : structuredClone(state);
    if (move.restart !== true) {
      const cell = move.cell;
      if (
        cell === undefined ||
        !Number.isInteger(cell) ||
        !next.cells[cell] ||
        next.winner !== -1 ||
        next.cells[cell].length >= 2
      )
        return new Response(null, { status: 400 });
      next.cells[cell].push(state.player);
      const won = lines.some((line) => line.every((i) => next.cells[i]?.at(-1) === state.player));
      next.winner = won ? state.player : next.cells.every((stack) => stack.length === 2) ? 2 : -1;
      next.player = 1 - state.player;
      next.revision++;
    }
    this.setState(next);
    return Response.json(next);
  }
}
