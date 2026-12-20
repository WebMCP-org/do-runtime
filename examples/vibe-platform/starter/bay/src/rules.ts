export type Settings = { title: string; target: number; rounds: number };

// Copy just the fields a table understands. Never execute or distribute project code.
export function settings(value: unknown): Settings | undefined {
  if (!value || typeof value !== "object") return;
  const { title, target, rounds } = value as Partial<Settings>;
  if (typeof title !== "string" || !title.trim() || title.length > 32 || /[\u0000-\u001f]/.test(title))
    return;
  if (target !== 2 && target !== 3) return;
  if (typeof rounds !== "number" || !Number.isInteger(rounds) || rounds < 6 || rounds > 15) return;
  return { title: title.trim(), target, rounds };
}

export const cargo = ["Timber", "Brass", "Glass"] as const;
export const colors = ["#df4c2b", "#166abb", "#13836c", "#8d4cb1"];
// Clockwise outer chain, inner docks, then the free port. Numbers are stable save IDs.
export const chart = [
  ["Pinewatch", -5.1, -2.944, 0],
  ["Bell Rock", 0.0, -2.944, 1],
  ["Pearl Key", 5.1, -2.944, 2],
  ["Cedar Isle", 5.1, 0.0, 0],
  ["Forge Cove", 5.1, 2.944, 1],
  ["Blue Shoal", 0.0, 2.944, 2],
  ["Foxwood", -5.1, 2.944, 0],
  ["Copper Cape", -5.1, 0.0, 1],
  ["Seafoam", -2.55, -1.472, 2],
  ["Juniper", 2.55, -1.472, 0],
  ["Kettle", 2.55, 1.472, 1],
  ["Moon Pool", -2.55, 1.472, 2],
  ["Freeport", 0.0, 0.0, -1],
] as const;
export const lanes = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 0],
  [0, 8],
  [1, 8],
  [1, 9],
  [2, 9],
  [3, 9],
  [3, 10],
  [4, 10],
  [5, 10],
  [5, 11],
  [6, 11],
  [7, 11],
  [7, 8],
  [8, 12],
  [9, 12],
  [10, 12],
  [11, 12],
] as const;

type Player = { name: string; goods: number[]; at: number };
type Deal = { give: number; want: number };
export type Game = {
  rules: Settings;
  revision: number;
  players: Player[];
  owners: number[];
  active: number;
  round: number;
  landed: boolean;
  traded: boolean;
  offer: (Deal & { passed: number[] }) | null;
  history: string[];
  winner: number | null;
  solo: boolean;
};
export type Move =
  | { action: "join"; name: string; rules?: Settings }
  | { action: "start" | "build" | "end" | "accept" | "decline" | "cancel" | "again" | "skip" }
  | { action: "sail"; island: number }
  | ({ action: "bank" | "offer" } & Deal);

export function lobby(rules: Settings): Game {
  return {
    rules,
    revision: 0,
    players: [],
    owners: chart.map(() => -1),
    active: 0,
    round: 0,
    landed: false,
    traded: false,
    offer: null,
    history: [],
    winner: null,
    solo: false,
  };
}
const sailor = (name: string): Player => ({ name, at: 12, goods: [1, 1, 1] });
export const tally = (state: Game, id: number) => state.owners.filter((owner) => owner === id).length;
export const tide = (state: Game) => (state.round === 1 ? -1 : (state.round - 1) % 3);
export const price = (at: number) => cargo.map((_, i) => (chart[at]![3] === i ? 2 : 1));
export const rate = (at: number) => (at === 12 ? 1 : 3);
export function destinations(state: Game) {
  const at = state.players[state.active]!.at;
  const found = new Set([at]);
  // Every third round the wind lets all ships cross two channels.
  for (let step = 0; step < (state.round % 3 === 0 ? 2 : 1); step++) {
    const frontier = new Set(found);
    for (const [from, to] of lanes) {
      if (frontier.has(from)) found.add(to);
      if (frontier.has(to)) found.add(from);
    }
  }
  found.delete(at);
  return [...found];
}
function goodsTotal(p: Player) {
  return p.goods.reduce((a, b) => a + b, 0);
}
export function canBuild(s: Game) {
  const p = s.players[s.active]!;
  return s.landed && p.at !== 12 && s.owners[p.at] === -1 && price(p.at).every((v, i) => p.goods[i]! >= v);
}
function award(player: Player, kind: number, count = 1) {
  player.goods[kind] = player.goods[kind]! + count;
  return `${count} ${cargo[kind]}`;
}
function note(s: Game, text: string) {
  s.history = [text, ...s.history].slice(0, 8);
}
export function finalRound(s: Game) {
  return s.round >= s.rules.rounds || s.players.some((_, i) => tally(s, i) >= s.rules.target);
}
export function leaders(s: Game) {
  const maxBeacons = Math.max(...s.players.map((_, i) => tally(s, i)));
  const tied = s.players.map((_, i) => i).filter((i) => tally(s, i) === maxBeacons);
  const high = Math.max(...tied.map((i) => goodsTotal(s.players[i]!)));
  return tied.filter((i) => goodsTotal(s.players[i]!) === high);
}
function advance(s: Game) {
  s.landed = s.traded = false;
  s.offer = null;
  if (s.active + 1 < s.players.length) s.active++;
  else if (!finalRound(s)) {
    s.active = 0;
    s.round++;
  } else {
    // Finish the round so every seat gets the same number of turns.
    const winners = leaders(s);
    s.winner = winners.length > 1 ? -1 : winners[0]!;
  }
}
const validKind = (n: number) => Number.isInteger(n) && n >= 0 && n < cargo.length;

// Only the server supplies the seat. A rejected move leaves the previous snapshot untouched.
export function move(state: Game, seat: number, m: Move): Game | undefined {
  if (!m || typeof m !== "object") return;
  const s = structuredClone(state);
  s.revision++;
  if (!s.round) {
    if (m.action === "join" && seat === -1 && s.players.length < 4 && typeof m.name === "string") {
      const name = m.name.trim();
      if (!name || name.length > 16 || s.players.some((p) => p.name.toLowerCase() === name.toLowerCase()))
        return;
      if (!s.players.length && m.rules !== undefined) {
        const rules = settings(m.rules);
        if (!rules) return;
        s.rules = rules;
      }
      s.players.push(sailor(name));
      return s;
    }
    if (m.action !== "start" || seat !== 0 || s.players.length < 2) return;
    s.round = 1;
    return s;
  }
  if (!s.players[seat]) return;
  if (s.winner !== null) {
    if (seat !== 0 || m.action !== "again") return;
    return {
      ...lobby(s.rules),
      players: s.players.map((p) => sailor(p.name)),
      round: 1,
      revision: s.revision,
      solo: s.solo,
    };
  }
  const p = s.players[s.active]!;
  if (m.action === "skip") {
    if (seat === s.active || s.solo) return;
    note(s, `${p.name} missed the tide.`);
    advance(s);
    return s;
  }
  if (m.action === "accept" || m.action === "decline") {
    if (!s.offer || seat === s.active || s.offer.passed.includes(seat)) return;
    if (m.action === "decline") {
      s.offer.passed.push(seat);
      if (s.offer.passed.length === s.players.length - 1) {
        s.offer = null;
        note(s, "Everyone passed on the trade.");
      }
      return s;
    }
    const other = s.players[seat]!;
    if (!other.goods[s.offer.want]) return;
    const { give, want } = s.offer;
    other.goods[want]!--;
    p.goods[give]!--;
    other.goods[give]!++;
    p.goods[want]!++;
    note(s, `${other.name} traded ${cargo[want]} for ${p.name}’s ${cargo[give]}.`);
    s.traded = true;
    s.offer = null;
    return s;
  }
  if (seat !== s.active) return;
  if (m.action === "cancel" && s.offer) {
    s.offer = null;
    return s;
  }
  if (!s.landed) {
    if (m.action !== "sail" || !destinations(s).includes(m.island)) return;
    p.at = m.island;
    s.landed = true;
    const [name, , , kind] = chart[p.at]!;
    const good = kind === -1 ? p.goods.indexOf(Math.min(...p.goods)) : kind;
    const got = award(p, good, kind === -1 ? 1 : kind === tide(s) ? 3 : 2);
    const owner = s.owners[p.at]!;
    const toll =
      owner >= 0 && owner !== seat
        ? ` ${s.players[owner]!.name} earned ${award(s.players[owner]!, good)}.`
        : "";
    note(s, `${p.name} gained ${got} at ${name}.${toll}`);
    return s;
  }
  switch (m.action) {
    case "offer":
    case "bank": {
      const { give, want } = m;
      if (s.traded || s.offer || give === want || !validKind(give) || !validKind(want)) return;
      if (m.action === "offer") {
        if (s.solo || !p.goods[give]) return;
        s.offer = { give, want, passed: [] };
      } else {
        const cost = rate(p.at);
        if (p.goods[give]! < cost) return;
        p.goods[give]! -= cost;
        p.goods[want]!++;
        s.traded = true;
        note(s, `${p.name} swapped ${cost} ${cargo[give]} for 1 ${cargo[want]}.`);
      }
      return s;
    }
    case "build":
      if (!canBuild(s)) return;
      price(p.at).forEach((count, i) => (p.goods[i]! -= count));
      s.owners[p.at] = seat;
      note(s, `${p.name} lit a beacon at ${chart[p.at]![0]}.`);
      advance(s);
      return s;
    case "end":
      advance(s);
      return s;
    default:
      return;
  }
}

export function practice(rules: Settings) {
  return { ...lobby(rules), players: [sailor("Skipper"), sailor("Pip")], round: 1, solo: true };
}
export function pilot(s: Game) {
  // The practice player evaluates legal landings using the exact same rules.
  const options = destinations(s).map((island) => move(s, s.active, { action: "sail", island })!);
  // Use the market for a missing ingredient when it lets us build now.
  for (const next of [...options]) {
    const { at, goods } = next.players[next.active]!;
    if (at === 12 || next.owners[at] !== -1 || canBuild(next)) continue;
    const costs = price(at);
    const give = goods.findIndex((n, i) => n >= costs[i]! + rate(at));
    const want = goods.findIndex((n, i) => n < costs[i]!);
    if (give < 0 || want < 0) continue;
    const swap = move(next, next.active, { action: "bank", give, want })!;
    if (canBuild(swap)) options.push(swap);
  }
  const rank = (next: Game) => {
    const player = next.players[next.active]!;
    return Number(canBuild(next)) * 100 + Math.min(...player.goods) * 5 + goodsTotal(player);
  };
  const best = options.sort((a, b) => rank(b) - rank(a))[0]!;
  return move(best, best.active, { action: canBuild(best) ? "build" : "end" })!;
}

export function readRules(text: string | null | undefined) {
  if (!text || text.length > 512) return;
  try {
    return settings(JSON.parse(text));
  } catch {
    return;
  }
}
