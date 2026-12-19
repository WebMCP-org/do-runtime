import { Agent } from "agents";
import { board } from "./config";

type Item = { id: string; text: string; slot: number };

// An open board. Anyone with the public link can add or remove entries.
export class Board extends Agent {
  initialState = {
    items: board.sample.map((text, index) => ({
      id: String(index),
      text,
      slot: board.slots.length ? Math.floor(index / board.capacity) : 0,
    })),
  };

  async onRequest(request: Request) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/board") return new Response(null, { status: 404 });
    if (request.method === "POST") {
      const input = await request.json<Partial<Item>>().catch(() => null);
      const slot = input?.slot ?? 0;
      const text = typeof input?.text === "string" ? input.text.trim() : "";
      if (
        !text ||
        text.length > 80 ||
        !Number.isInteger(slot) ||
        slot < 0 ||
        slot >= (board.slots.length || 1)
      )
        return new Response("Check the entry and try again.", { status: 400 });
      const { items } = this.state;
      if (board.slots.length && items.filter((item) => item.slot === slot).length >= board.capacity)
        return new Response("Someone took the last spot. Pick another shift.", { status: 409 });
      if (items.length >= 100) return new Response("The board is full.", { status: 409 });
      this.setState({ items: [...items, { id: crypto.randomUUID(), text, slot }] });
    } else if (request.method === "DELETE") {
      this.setState({ items: this.state.items.filter((item) => item.id !== url.searchParams.get("id")) });
    } else if (request.method !== "GET") return new Response(null, { status: 405 });
    return Response.json(this.state.items);
  }
}
