import { Agent } from "agents";
import { validCourse, replay } from "../src/course";

type Best = { score: number; path: string; layout: string };
export class Cup extends Agent<Cloudflare.Env, Best> {
  initialState = { score: 0, path: "", layout: "" };
  shouldConnectionBeReadonly() {
    return true;
  }

  async onRequest(request: Request) {
    if (request.method === "GET") return Response.json(this.state);
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const data = await request.json<{ course: unknown; path: unknown }>().catch(() => null);
    if (!data || !validCourse(data.course) || typeof data.path !== "string")
      return new Response(null, { status: 400 });
    const race = replay(data.course, data.path);
    if (!race?.done || !race.hearts) return new Response(null, { status: 400 });
    // A challenge has one course. Score only the submitted movement, never client points.
    const layout = data.course.bpm + "/" + data.course.rows.join("");
    if (
      new URL(request.url).pathname.startsWith("/api/cup/") &&
      this.state.layout &&
      this.state.layout !== layout
    )
      return new Response(null, { status: 409 });
    if (!this.state.path || this.state.layout !== layout || race.score > this.state.score)
      this.setState({ score: race.score, path: data.path, layout });
    return Response.json(this.state);
  }
}
