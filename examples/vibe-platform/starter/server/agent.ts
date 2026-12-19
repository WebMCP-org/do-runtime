import { Agent } from "agents";

export class MyAgent extends Agent {
  initialState = { visits: 0, recent: [] };

  async onRequest(request: Request) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/visits") {
      return new Response("not found", { status: 404 });
    }

    if (request.method === "POST") {
      const body = await request.json<{ note?: string }>();
      const note = typeof body === "object" && body !== null && typeof body.note === "string"
        ? body.note.slice(0, 80)
        : "a quiet hello";
      this.setState({
        visits: this.state.visits + 1,
        recent: [{ at: Date.now(), note }, ...this.state.recent].slice(0, 5),
      });
    } else if (request.method !== "GET") {
      return new Response("GET or POST only", { status: 405 });
    }

    return Response.json(this.state);
  }
}
