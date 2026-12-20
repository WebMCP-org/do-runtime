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
export type Deal = { give: number; want: number; giveCount?: number; wantCount?: number };
type Counter = Deal & { seat: number };
export type Game = {
  rules: Settings;
  revision: number;
  players: Player[];
  owners: number[];
  // Tables saved before ferries keep their original rules until the rematch.
  ferries?: { lane: number; owner: number }[];
  forecast?: number[];
  beaconYield?: boolean;
  active: number;
  order?: number[];
  round: number;
  landed: boolean;
  traded: boolean;
  offer: (Deal & { passed: number[]; counters?: Counter[] }) | null;
  history: string[];
  winner: number | null;
  solo: boolean;
};
export type Move =
  | { action: "join"; name: string; rules?: Settings }
  | { action: "start" | "build" | "end" | "accept" | "decline" | "cancel" | "again" | "skip" }
  | { action: "sail" | "ferry"; island: number }
  | { action: "take"; partner: number }
  | ({ action: "bank" | "offer" | "counter" } & Deal);

// Deal a balanced forecast once per game. All seats see the same next tide.
function forecast() {
  return Array.from({ length: 5 }, () => {
    const first = Math.floor(Math.random() * 3);
    const second = (first + 1 + Math.floor(Math.random() * 2)) % 3;
    return [first, second, 3 - first - second];
  }).flat();
}

export function lobby(rules: Settings): Game {
  return {
    rules,
    revision: 0,
    ferries: [],
    forecast: forecast(),
    beaconYield: true,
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
export const tide = (state: Game, round = state.round) =>
  round <= 1 ? -1 : (state.forecast?.[round - 2] ?? (round - 1) % 3);
export function paysNext(s: Game, at: number) {
  return (
    s.beaconYield &&
    !finalRound(s) &&
    tally(s, s.active) + 1 < s.rules.target &&
    chart[at]![3] === tide(s, s.round + 1)
  );
}
export function price(s: Game, at: number) {
  const local = 2 + (s.ferries ? tally(s, s.active) : 0);
  return cargo.map((_, i) => (chart[at]![3] === i ? local : 1));
}
export const rate = (at: number) => (at === 12 ? 1 : 3);
function across(lane: number, at: number) {
  const [a, b] = lanes[lane]!;
  return a === at ? b : b === at ? a : undefined;
}

function neighbors(at: number) {
  return lanes.flatMap((_, i) => across(i, at) ?? []);
}

// A ferry gives its owner a free first crossing. Spring tide does the same
// for every lane. A direct sailing always takes precedence over a detour.
export function passages(s: Game, from = s.players[s.active]!.at) {
  const next = neighbors(from);
  const routes = new Map<number, number | null>(next.map((port) => [port, null]));
  const free =
    s.round % 3 === 0
      ? next
      : (s.ferries ?? []).flatMap((f) => (f.owner === s.active ? (across(f.lane, from) ?? []) : []));
  for (const via of free)
    for (const port of neighbors(via)) if (port !== from && !routes.has(port)) routes.set(port, via);
  return routes;
}
export const destinations = (s: Game) => [...passages(s).keys()];
export const ferryLimit = 2;

export function ferryPorts(s: Game): number[] {
  const p = s.players[s.active]!;
  if (
    !s.ferries ||
    !s.landed ||
    s.offer ||
    s.winner !== null ||
    p.at === 12 ||
    !p.goods[chart[p.at]![3]] ||
    s.ferries.filter((f) => f.owner === s.active).length >= ferryLimit
  )
    return [];
  return lanes.flatMap((_, i) => {
    const port = across(i, p.at);
    return port === undefined || port === 12 || s.ferries!.some((f) => f.lane === i) ? [] : [port];
  });
}

// One ledger powers previews and settlement. A ferry sends cargo from its
// opposite port even when a rival made the trip. No one pays out of pocket.
export function arrival(s: Game, at: number) {
  const p = s.players[s.active]!;
  const kind = chart[at]![3];
  const good = kind === -1 ? p.goods.indexOf(Math.min(...p.goods)) : kind;
  const gains = [{ seat: s.active, kind: good, count: kind === -1 ? 1 : kind === tide(s) ? 3 : 2 }];
  const owner = s.owners[at]!;
  if (owner >= 0 && owner !== s.active) gains.push({ seat: owner, kind: good, count: 1 });
  for (const ferry of s.round === 1 ? [] : (s.ferries ?? [])) {
    const other = across(ferry.lane, at);
    if (other !== undefined) gains.push({ seat: ferry.owner, kind: chart[other]![3], count: 1 });
  }
  return gains;
}
export function goodsTotal(goods: number[]) {
  return goods.reduce((a, b) => a + b, 0);
}
export function fundsBeacon(s: Game, at: number, stock: number[]) {
  return at !== 12 && s.owners[at] === -1 && price(s, at).every((cost, i) => stock[i]! >= cost);
}
export function canBuild(s: Game) {
  const p = s.players[s.active]!;
  return s.landed && !s.offer && s.winner === null && fundsBeacon(s, p.at, p.goods);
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
  const high = Math.max(...tied.map((i) => goodsTotal(s.players[i]!.goods)));
  return tied.filter((i) => goodsTotal(s.players[i]!.goods) === high);
}
export const turnOrder = (s: Game) => s.order ?? s.players.map((_, id) => id);
// The forecast applies after turn order locks. All matching beacons
// produce once, even on a round where the same captain sails again.
function beaconIncome(s: Game, seat: number, kind: number) {
  if (!s.beaconYield || kind < 0) return 0;
  return s.owners.filter((owner, i) => owner === seat && chart[i]![3] === kind).length;
}

function advance(s: Game) {
  s.landed = s.traded = false;
  s.offer = null;
  const order = turnOrder(s);
  const next = order[order.indexOf(s.active) + 1];
  if (next !== undefined) s.active = next;
  else if (!finalRound(s)) {
    if (s.ferries)
      s.order = order
        .reverse()
        .sort(
          (a, b) =>
            tally(s, a) - tally(s, b) || goodsTotal(s.players[a]!.goods) - goodsTotal(s.players[b]!.goods),
        );
    s.active = s.order?.[0] ?? 0;
    s.round++;
    const kind = tide(s);
    const payouts = s.players.flatMap((player, i) => {
      const count = beaconIncome(s, i, kind);
      return count ? [player.name + " +" + award(player, kind, count)] : [];
    });
    if (payouts.length) note(s, "Beacon income · " + payouts.join(" · "));
  } else {
    // Finish the round so every seat gets the same number of turns.
    const winners = leaders(s);
    s.winner = winners.length > 1 ? -1 : winners[0]!;
  }
}
const validKind = (n: number) => Number.isInteger(n) && n >= 0 && n < cargo.length;

// A quote is always expressed from its author's side, including a counter.
// Old offers omitted the quantities. Never forward arbitrary command fields.
function quote({ give, want, giveCount = 1, wantCount = 1 }: Deal): Deal | undefined {
  if (
    !validKind(give) ||
    !validKind(want) ||
    give === want ||
    ![1, 2].includes(giveCount) ||
    ![1, 2].includes(wantCount)
  )
    return;
  return { give, want, giveCount, wantCount };
}
export function reverse(d: Deal): Deal {
  return { give: d.want, want: d.give, giveCount: d.wantCount ?? 1, wantCount: d.giveCount ?? 1 };
}
export function exchanged(goods: number[], d: Deal) {
  const result = goods.slice();
  result[d.give]! -= d.giveCount ?? 1;
  result[d.want]! += d.wantCount ?? 1;
  return result;
}
export function canPay(p: Player, d: Deal) {
  return p.goods[d.give]! >= (d.giveCount ?? 1);
}
export function describe(d: Deal) {
  return `${d.giveCount ?? 1} ${cargo[d.give]} for ${d.wantCount ?? 1} ${cargo[d.want]}`;
}

function settle(s: Game, from: number, to: number, d: Deal) {
  const author = s.players[from]!,
    other = s.players[to]!;
  const back = reverse(d);
  if (!canPay(author, d) || !canPay(other, back)) return;
  author.goods = exchanged(author.goods, d);
  other.goods = exchanged(other.goods, back);
  note(s, `${author.name} traded ${describe(d)} with ${other.name}.`);
  s.offer = null;
  s.traded = true;
  return s;
}

function answer(s: Game, seat: number, m: Move) {
  const offer = s.offer!;
  if (seat === s.active) {
    if (m.action === "cancel") {
      s.offer = null;
      return s;
    }
    if (m.action !== "take") return;
    const counter = offer.counters?.find((c) => c.seat === m.partner);
    return counter && settle(s, counter.seat, seat, counter);
  }
  if (offer.passed.includes(seat)) return;
  if (m.action === "accept") return settle(s, s.active, seat, offer);
  if (m.action !== "decline" && m.action !== "counter") return;
  const others = offer.counters?.filter((c) => c.seat !== seat) ?? [];
  if (m.action === "counter") {
    const deal = quote(m);
    if (!deal || !canPay(s.players[seat]!, deal) || !canPay(s.players[s.active]!, reverse(deal))) return;
    offer.counters = [...others, { ...deal, seat }];
  } else {
    offer.counters = others;
    offer.passed.push(seat);
    if (offer.passed.length === s.players.length - 1) {
      s.offer = null;
      note(s, "Everyone passed on the trade.");
    }
  }
  return s;
}

// Pip accepts useful exchanges and asks for a second crate to break a set.
function bargain(s: Game) {
  const pip = s.players[1]!,
    deal = reverse(s.offer!);
  if (canPay(pip, deal)) {
    const after = exchanged(pip.goods, deal);
    if (
      Math.min(...after) >= Math.min(...pip.goods) &&
      (deal.wantCount! > deal.giveCount! ||
        (deal.wantCount === deal.giveCount && pip.goods[deal.give]! > pip.goods[deal.want]!))
    )
      return settle(s, s.active, 1, s.offer!);
    if (deal.wantCount === 1 && s.players[0]!.goods[deal.want]! >= 2) {
      return answer(s, 1, { ...deal, action: "counter", giveCount: 1, wantCount: 2 });
    }
  }
  return answer(s, 1, { action: "decline" });
}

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
  if (s.offer) return answer(s, seat, m);
  if (seat !== s.active) return;
  if (!s.landed) {
    if (m.action !== "sail" || !destinations(s).includes(m.island)) return;
    p.at = m.island;
    s.landed = true;
    const gains = arrival(s, p.at).map(({ seat: id, kind, count }) => {
      const recipient = s.players[id]!;
      return recipient.name + " +" + award(recipient, kind, count);
    });
    note(s, `${chart[p.at]![0]} · ${gains.join(" · ")}`);
    return s;
  }
  switch (m.action) {
    case "ferry": {
      if (!ferryPorts(s).includes(m.island)) return;
      const lane = lanes.findIndex((_, i) => across(i, p.at) === m.island);
      const [name, , , kind] = chart[p.at]!;
      p.goods[kind]! -= 1;
      s.ferries!.push({ lane, owner: seat });
      note(s, `${p.name} opened a ferry from ${name} to ${chart[m.island]![0]}.`);
      advance(s);
      return s;
    }
    case "offer": {
      const deal = quote(m);
      if (s.traded || !deal || !canPay(p, deal)) return;
      s.offer = { ...deal, passed: [] };
      return s.solo && seat === 0 ? bargain(s) : s;
    }
    case "bank": {
      const { give, want } = m;
      const cost = rate(p.at);
      const deal = quote({ give, want });
      if (s.traded || !deal || p.goods[give]! < cost) return;
      p.goods = exchanged(p.goods, { ...deal, giveCount: cost });
      s.traded = true;
      note(s, `${p.name} swapped ${cost} ${cargo[give]} for 1 ${cargo[want]}.`);
      return s;
    }
    case "build":
      if (!canBuild(s)) return;
      price(s, p.at).forEach((count, i) => (p.goods[i]! -= count));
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
function plan(s: Game, random: () => number) {
  // The practice player evaluates legal landings using the exact same rules.
  const options = destinations(s).map((island) => move(s, s.active, { action: "sail", island })!);
  // Use the market for a missing ingredient when it lets us build now.
  for (const next of [...options]) {
    const { at, goods } = next.players[next.active]!;
    if (at === 12 || next.owners[at] !== -1 || canBuild(next)) continue;
    const costs = price(next, at);
    const give = goods.findIndex((n, i) => n >= costs[i]! + rate(at));
    const want = goods.findIndex((n, i) => n < costs[i]!);
    if (give < 0 || want < 0) continue;
    const swap = move(next, next.active, { action: "bank", give, want })!;
    if (canBuild(swap)) options.push(swap);
  }
  const turns = options.flatMap((next) => {
    const finish = (action: Move) => ({ landing: next, game: move(next, s.active, action)! });
    if (canBuild(next) && (s.round > 1 || s.rules.target === 2 || finalRound(s)))
      return [finish({ action: "build" })];
    const hold = finish({ action: "end" });
    if (finalRound(s)) return [hold];
    return [
      canBuild(next) ? finish({ action: "build" }) : hold,
      ...ferryPorts(next).map((island) => finish({ action: "ferry", island })),
    ];
  });
  // Prefer scoring now, then count next-turn building sites. Assume rivals
  // hold their cargo rather than relying on a trade or a ferry payment.
  const rank = ({ game: result, landing }: (typeof turns)[number]) => {
    const player = result.players[s.active]!;
    const score = tally(result, s.active) * (s.round === 1 ? 24 : 100);
    if (finalRound(s)) return score + goodsTotal(player.goods);
    const next = { ...result, round: s.round + 1, active: s.active };
    // The last captain's simulated move has already opened the new round.
    const goods = player.goods.slice();
    const kind = tide(next);
    if (result.round === s.round) goods[kind]! += beaconIncome(result, s.active, kind);
    const sites = destinations(next).filter((at) => {
      if (at === 12 || next.owners[at] !== -1) return false;
      const stock = goods.slice();
      for (const { seat, kind, count } of arrival(next, at)) if (seat === s.active) stock[kind]! += count;
      return fundsBeacon(next, at, stock);
    });
    const paid = landing.players.reduce(
      (n, p, i) => (i === s.active ? n : n + goodsTotal(p.goods) - goodsTotal(s.players[i]!.goods)),
      0,
    );
    return (
      score +
      Math.min(3, sites.length) * 6 +
      Math.min(...goods) * 3 +
      goodsTotal(goods) +
      2 * (result.ferries?.length ?? 0) -
      paid
    );
  };
  const ranked = turns.map((turn) => ({ ...turn, value: rank(turn) }));
  const best = Math.max(...ranked.map((t) => t.value));
  const pool = ranked.filter((t) => t.value >= best - (s.round === 1 && s.rules.target > 2 ? 5 : 0));
  return pool[Math.floor(random() * pool.length)]!;
}

export function pilot(s: Game, random = Math.random) {
  return plan(s, random).game;
}

// When both holds have opposite shortages, offer a swap before passing.
// Do not interrupt an opening, a build, or the last chance to score.
function suggest(s: Game) {
  if (s.round === 1 || canBuild(s) || s.traded || finalRound(s)) return;
  const mine = s.players[1]!.goods;
  const theirs = s.players[0]!.goods;
  const give = mine.findIndex((n, i) => n >= 2 && n > theirs[i]! && theirs[i] === Math.min(...theirs));
  const want = theirs.findIndex((n, i) => n >= 2 && n > mine[i]! && mine[i] === Math.min(...mine));
  if (give >= 0 && want >= 0) return move(s, 1, { action: "offer", give, want });
}

// A change in turn order can give Pip two consecutive turns. Pause only
// for a real decision. The embedded Agent stores this same stopping point.
export function practiceSteps(s: Game) {
  const steps = [s];
  while (s.solo && s.active === 1 && s.winner === null) {
    if (s.offer) {
      const counter = s.offer.counters?.[0];
      if (!counter) break;
      const { at, goods } = s.players[1]!;
      const after = exchanged(goods, reverse(counter));
      const accept = fundsBeacon(s, at, after) || Math.min(...after) > Math.min(...goods);
      s = move(s, 1, accept ? { action: "take", partner: 0 } : { action: "cancel" })!;
      if (!accept) note(s, "Pip passed on your counteroffer.");
    } else if (s.landed) {
      s = move(s, 1, { action: canBuild(s) ? "build" : "end" })!;
    } else {
      const { landing, game } = plan(s, Math.random);
      steps.push(landing);
      s = suggest(landing) ?? game;
    }
    steps.push(s);
  }
  return steps;
}

export function readRules(text: string | null | undefined) {
  if (!text || text.length > 512) return;
  try {
    return settings(JSON.parse(text));
  } catch {
    return;
  }
}
