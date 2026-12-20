import { complete, fresh, type Game, type Result, type Seat, type Settings, type Snapshot } from "../src/rules";

// Only the referee sees seat credentials, the next signal time and the bot's delay.
export type Match = {
  game: Game;
  seats: string[];
  revision: number;
  due: number;
  lit: number;
  solo: boolean;
};

export function newMatch(rules: Settings, solo: boolean): Match {
  return { game: fresh(rules), seats: [], revision: 0, due: 0, lit: 0, solo };
}

function finish(s: Match, result: Result) {
  const g = s.game;
  if (result.reason === "hit") g.scores[result.seat]++;
  if (result.reason === "early") g.scores[result.seat === 0 ? 1 : 0]++;
  if (result.reason === "purple") g.scores[result.seat] -= 2;
  g.result = result;
  g.turn++;
  g.phase = "ready";
  g.signal = "";
  g.ready = [false, false];
  s.due = 0;
}

export function tick(s: Match, now: number) {
  if (!s.due || now < s.due) return false;
  const g = s.game;
  if (g.phase === "go") {
    finish(s, s.solo ? { reason: "hit", seat: 1, ms: s.due - s.lit } : { reason: "timeout" });
  } else if (g.phase === "wait" && g.settings.decoys && Math.random() < 0.5) {
    g.phase = "purple";
    g.signal = crypto.randomUUID();
    s.due = now + 650 + Math.floor(Math.random() * 850);
  } else {
    g.phase = "go";
    g.signal = crypto.randomUUID();
    s.lit = now;
    s.due = now + (s.solo ? 470 + Math.floor(Math.random() * 410) : 8000);
  }
  return true;
}

// Both players can ready on the same turn. A tap needs the live signal
// as well, so a retry from the last round can never win the next one.
export function play(s: Match, seat: Seat, data: Record<string, unknown>, now: number) {
  const g = s.game;
  if (data.turn !== g.turn || (!s.solo && s.seats.length !== 2)) return false;
  if (data.action === "ready" && g.phase === "ready" && !g.ready[seat]) {
    g.ready[seat] = true;
    if (s.solo) g.ready[1] = true;
    if (g.ready.every(Boolean)) {
      if (complete(g)) g.scores = [0, 0];
      g.result = null;
      g.phase = "wait";
      s.due = now + 1350 + Math.floor(Math.random() * 2450);
    }
    return true;
  }
  if (data.action !== "tap" || g.phase === "ready" || data.signal !== g.signal) return false;
  const reason = g.phase === "go" ? "hit" : g.phase === "purple" ? "purple" : "early";
  finish(s, { reason, seat, ms: reason === "hit" ? Math.max(0, now - s.lit) : 0 });
  return true;
}

export function snapshot(s: Match): Snapshot {
  return {
    ...s.game,
    revision: s.revision,
    players: s.solo ? 2 : s.seats.length,
    ...(s.solo && s.due ? { wake: Math.max(0, s.due - Date.now()) } : {}),
  };
}
