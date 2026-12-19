import { Agent } from "agents";

export class MyAgent extends Agent {
  initialState = { items: [] as string[] };

  async onRequest(request: Request) {
    if (new URL(request.url).pathname === "/api/items") return Response.json(this.state);
    return new Response(null, { status: 404 });
  }
}
