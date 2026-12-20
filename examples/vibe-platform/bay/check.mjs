import assert from "node:assert/strict";
import { config } from "../starter/bay/server/config.ts";
import {
  lobby,
  move,
  destinations,
  pilot,
  readRules,
  tide,
  tally,
  practice,
  practiceSteps,
  arrival,
  price,
  passages,
  ferryPorts,
} from "../starter/bay/src/rules.ts";

function opening() {
  const start = { ...practice(config), solo: false };
  const harbor = move(start, 0, { action: "sail", island: 9 });
  for (let i = 0; i < start.forecast.length; i += 3)
    assert.deepEqual(start.forecast.slice(i, i + 3).sort(), [0, 1, 2]);
  assert.deepEqual(ferryPorts(harbor), [1, 2, 3]);
  const ferry = { action: "ferry", island: 1 };
  assert.equal(move(start, 0, ferry), undefined);
  assert.equal(move(harbor, 1, ferry), undefined);
  assert.equal(move(harbor, 0, { ...ferry, island: 12 }), undefined);
  const route = move(harbor, 0, ferry);
  const guest = move(route, 1, { action: "sail", island: 9 });
  assert.deepEqual(guest.players[0].goods, [2, 1, 1]); // No payouts in the opening round.
  assert.equal(move(guest, 1, ferry), undefined);
  // The same turn pays once on the matching tide. A saved table keeps
  // the economy it started with until the host starts a rematch.
  const timber = { ...guest, forecast: [0, 1, 2] };
  const next = move(timber, 1, { action: "build" });
  assert.deepEqual(next.players[1].goods, [2, 0, 0]);
  for (const state of [
    { ...timber, beaconYield: undefined },
    { ...guest, forecast: [1, 2, 0] },
  ])
    assert.deepEqual(move(state, 1, { action: "build" }).players[1].goods, [1, 0, 0]);
  assert.equal(next.active, 0);
  assert.equal(passages(next).get(0), 1);
  assert.equal(passages(next).get(1), null);
  assert.deepEqual(arrival(next, 1).at(-1), { seat: 0, kind: 0, count: 1 });
  const bell = move(next, 0, { action: "sail", island: 1 });
  assert.equal(bell.players[0].goods[0], 3);
  assert.equal(move(bell, 0, { ...ferry, island: 9 }), undefined);
  assert.deepEqual(price(bell, 1), [1, 2, 1]);
  assert.deepEqual(price({ ...bell, active: 1 }, 1), [1, 3, 1]);
  const old = {
    ...next,
    ferries: undefined,
    beaconYield: undefined,
    order: undefined,
    forecast: undefined,
    active: 1,
  };
  assert.equal(passages({ ...old, active: 0 }).has(0), false);
  assert.deepEqual(price(old, 1), [1, 2, 1]);
  assert.deepEqual(ferryPorts({ ...old, landed: true }), []);

  const deal = { action: "offer", give: 0, want: 1 };
  const offered = move(harbor, 0, deal);
  const response = { action: "counter", give: 1, want: 0, wantCount: 2 };
  for (const n of [0, 3, -1, 0.5, "2", null]) {
    assert.equal(move(harbor, 0, { ...deal, wantCount: n }), undefined);
    assert.equal(move(offered, 1, { ...response, giveCount: n }), undefined);
  }
  assert.equal(move(offered, 1, { ...response, giveCount: 2 }), undefined);
  assert.equal(move(offered, 1, { ...response, want: 2 }), undefined);
  const countered = move(offered, 1, { ...response, seat: 0 });
  const accept = { action: "take", partner: 1 };
  assert.equal(move(countered, 1, accept), undefined);
  assert.equal(move(countered, 0, { ...accept, partner: 0 }), undefined);
  assert.equal(move(countered, 1, { action: "decline" }).offer, null);
  const done = move(countered, 0, accept);
  assert.deepEqual(
    done.players.map((p) => p.goods),
    [
      [1, 2, 1],
      [3, 0, 1],
    ],
  );
  assert.equal(move(done, 0, accept), undefined);
  assert.equal(move(done, 0, deal), undefined);
  assert.deepEqual(move({ ...harbor, solo: true }, 0, deal).offer, countered.offer);
  const humanBuilt = move({ ...harbor, solo: true, forecast: [1, 2, 0] }, 0, { action: "build" });
  // Keep Pip behind the builder in round one so it sails twice in a row.
  humanBuilt.players[1].goods = [0, 0, 0];
  const steps = practiceSteps(humanBuilt);
  assert.equal(steps.length, 5);
  assert.equal(steps.at(-1).active, 0);

  const barter = { ...practice(config), round: 2, order: [1, 0], active: 1 };
  barter.players[0].goods = [0, 6, 6];
  barter.players[1].goods = [2, 0, 0];
  const pause = practiceSteps(barter).at(-1);
  assert.equal(pause.offer.give, 0);
  for (const action of ["accept", "decline", "counter"]) {
    const reply = move(pause, 0, { action, give: pause.offer.want, want: 0, wantCount: 2 });
    const resumed = practiceSteps(reply).at(-1);
    assert.equal(resumed.active, 0);
    assert.equal(resumed.offer, null);
  }
}

export function checkTables() {
  opening();
  assert.equal(readRules('{"target":3,"rounds":0,"title":"Oops"}'), undefined);
  assert.equal(readRules('{"target":3,"rounds":7,"title":"Bay","code":"ignored"}').code, undefined);
  for (const count of [2, 3, 4]) {
    for (const target of [2, 3]) {
      let s = lobby({ ...config, target });
      for (let i = 0; i < count; i++) s = move(s, -1, { action: "join", name: "Captain " + i });
      assert.equal(move(s, 1, { action: "start" }), undefined);
      s = move(s, 0, { action: "start" });
      assert.equal(tide(s), -1);
      assert.equal(destinations(s).length, 4);
      assert.equal(destinations({ ...s, round: 3 }).length, 12);
      const landed = move(s, 0, { action: "sail", island: 8 });
      const offered = move(landed, 0, { action: "offer", give: 2, want: 1 });
      let declined = offered;
      for (let i = 1; i < count; i++) {
        declined = move(declined, i, { action: "decline" });
        assert.equal(move(declined, i, { action: "accept" }), undefined);
      }
      assert.equal(declined.offer, null);
      assert.deepEqual(declined.players, landed.players);
      const traded = move(offered, 1, { action: "accept" });
      assert.equal(move(traded, 0, { action: "bank", give: 2, want: 1 }), undefined);
      assert.deepEqual(s.players[0].goods, [1, 1, 1]);

      // Every seat must get a final turn even when the first player hits the target.
      const turns = Array(count).fill(0);
      while (s.winner === null) {
        assert.equal(++turns[s.active], s.round);
        s = pilot(s);
        assert(s.players.every((p) => p.goods.every((n) => Number.isInteger(n) && n >= 0)));
      }
      assert.deepEqual(turns, Array(count).fill(s.round));
      assert(s.round === s.rules.rounds || s.players.some((_, i) => tally(s, i) >= target));
      const again = move(s, 0, { action: "again" });
      assert.deepEqual(again.rules, s.rules);
      assert.equal(again.round, 1);
      assert.equal(again.winner, null);
    }
  }
}
