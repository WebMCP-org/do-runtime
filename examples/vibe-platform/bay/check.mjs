import assert from "node:assert/strict";
import { config } from "../starter/bay/server/config.ts";
import { lobby, move, destinations, pilot, readRules, tide, tally } from "../starter/bay/src/rules.ts";

export function checkTables() {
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
      let turns = 0;
      while (s.winner === null) {
        s = pilot(s);
        assert(++turns <= s.rules.rounds * count);
        assert(s.players.every((p) => p.goods.every((n) => Number.isInteger(n) && n >= 0)));
      }
      assert.equal(turns, s.round * count);
      assert(s.round === s.rules.rounds || s.players.some((_, i) => tally(s, i) >= target));
      const again = move(s, 0, { action: "again" });
      assert.deepEqual(again.rules, s.rules);
      assert.equal(again.round, 1);
      assert.equal(again.winner, null);
    }
  }
}
