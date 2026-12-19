One local SQLite-backed Agent per project. Example server/agent.ts:

    import { Agent } from "agents";
    export class MyAgent extends Agent {
      initialState = { count: 0 };
      async onRequest(request: Request) {
        if (new URL(request.url).pathname !== "/api/count")
          return new Response(null, { status: 404 });
        if (request.method === "POST")
          this.setState({ count: this.state.count + 1 });
        else if (request.method !== "GET")
          return new Response(null, { status: 405 });
        return Response.json(this.state);
      }
    }

Use fetch("/api/count", {method:"POST"}) in React. Check response.ok. Validate request data before reading and updating state. Keep read-modify-write synchronous. For rows use this.sql with bound parameters. initialState only seeds new state. Handle existing rows when changing shape.
