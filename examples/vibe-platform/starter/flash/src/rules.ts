export type Settings = { title: string; goal: number; decoys: boolean };
export function settings(value: unknown): Settings | undefined {
  if (!value || typeof value !== "object") return;
  const { title, goal, decoys } = value as Partial<Settings>;
  if (typeof title !== "string" || !title.trim() || title.length > 18 || /[\u0000-\u001f]/.test(title))
    return;
  if (
    typeof goal !== "number" ||
    !Number.isInteger(goal) ||
    goal < 1 ||
    goal > 9 ||
    typeof decoys !== "boolean"
  )
    return;
  return { title: title.trim(), goal, decoys };
}

export function readSettings(json?: string | null) {
  if (!json || json.length > 512) return;
  try {
    return settings(JSON.parse(json));
  } catch {
    return;
  }
}

export type Seat = 0 | 1;
export type Signal = "ready" | "wait" | "purple" | "go";
export type Move = { action: "ready"; turn: number } | { action: "tap"; turn: number; signal: string };
export type Result = { seat: Seat; reason: "hit" | "early" | "purple"; ms: number } | { reason: "timeout" };
export type Game = {
  settings: Settings;
  scores: [number, number];
  ready: [boolean, boolean];
  turn: number;
  phase: Signal;
  signal: string;
  result: Result | null;
};
export type Snapshot = Game & { revision: number; players: number; wake?: number };
export type View = { seat: number; game: Snapshot };
export function fresh(settings: Settings): Game {
  return {
    settings,
    scores: [0, 0],
    ready: [false, false],
    turn: 1,
    phase: "ready",
    signal: "",
    result: null,
  };
}
export const complete = (s: Game) => Math.max(...s.scores) >= s.settings.goal;
