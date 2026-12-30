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

For user files add `export const useR2 = true;` in server/agent.ts. Use this.env.BUCKET with put(key, bytes), get(key), head(key), delete(key) and list({ prefix, limit, cursor }). Local files stay in the browser. Use Export for R2 apps.

Check access and size on the server. Upload under a fresh UUID, recheck the revision, save the key in this.ctx.storage.kv, then setState with only the shared revision. Hosted clients need an Agent subscription to see live changes. Reject direct client state writes in validateStateChange. Preview uses HTTP.
