import { Agent } from "agents";
import { config } from "./config";

type Week = { shifts: string[][]; approvals: string[]; revision: number };
const teams = [config.kitchen, config.service];
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const rotate = (names: string[], n: number) => names[n % names.length] ?? "";

function draft(week: number): Week {
  // When there's just one server, reserve them for the floor every day.
  const kitchen = config.kitchen.filter(
    (name) => config.service.length !== 1 || !same(name, config.service[0] ?? ""),
  );
  const shifts = config.days.map((_, day) => {
    const n = week * config.days.length + day;
    const cook = rotate(kitchen, n);
    const floor = rotate(config.service, n);
    return [cook, same(cook, floor) ? rotate(config.service, n + 1) : floor];
  });
  return { shifts, approvals: [], revision: 0 };
}

// Sign-off is a manager's checklist, not proof of anyone's identity.
export class Schedule extends Agent<Cloudflare.Env, { weeks: Record<number, Week> }> {
  initialState = { weeks: {} as Record<number, Week> };
  shouldConnectionBeReadonly() {
    return true;
  }

  async onRequest(request: Request) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/week") return new Response(null, { status: 404 });
    const week = Number(url.searchParams.get("week"));
    if (!Number.isInteger(week) || week < 0 || week > 51) return new Response(null, { status: 400 });
    if (!["GET", "POST"].includes(request.method)) return new Response(null, { status: 405 });
    const change =
      request.method === "POST"
        ? await request
            .json<{
              revision: number;
              day: number;
              role: number;
              name: string;
              reviewer?: string;
            }>()
            .catch(() => null)
        : null;
    // Read after the last await. An old tab must never sign off a newer rota.
    const current: Week = this.state.weeks[week] ?? draft(week);
    if (request.method === "GET") return Response.json(current);
    if (change?.revision !== current.revision) return Response.json(current, { status: 409 });
    const { day, role, name, reviewer } = change;
    const next = structuredClone(current);
    const invalid = () => new Response("Check the team and shift.", { status: 400 });
    if (reviewer !== undefined) {
      if (!config.reviewers.includes(reviewer) || next.shifts.flat().includes("")) return invalid();
      next.approvals = next.approvals.includes(reviewer)
        ? next.approvals.filter((person) => person !== reviewer)
        : [...next.approvals, reviewer];
    } else {
      if (!Number.isInteger(day) || !next.shifts[day] || ![0, 1].includes(role)) return invalid();
      if (name !== "" && (!teams[role]?.includes(name) || same(name, next.shifts[day][1 - role] ?? "")))
        return invalid();
      next.shifts[day][role] = name;
      next.approvals = [];
    }
    next.revision++;
    this.setState({ weeks: { ...this.state.weeks, [week]: next } });
    return Response.json(next);
  }
}
