import { useEffect, useState } from "react";
import { Cargo, Offer, Exchange } from "./Trade";
import type { Table } from "./room";
import {
  leaders,
  cargo,
  chart,
  canBuild,
  goodsTotal,
  paysNext,
  destinations,
  price,
  turnOrder,
  fundsBeacon,
  ferryPorts,
  passages,
  lanes,
  arrival,
  tally,
  type Game,
  type Move,
} from "./rules";

function Choice({ game, selected, sailing = false }: { game: Game; selected: number; sailing?: boolean }) {
  const [name, , , kind] = chart[selected]!;
  const owner = game.owners[selected]!;
  const via = sailing ? passages(game).get(selected) : undefined;
  const stock = game.players[game.active]!.goods.slice();
  const gains = arrival(game, selected);
  if (sailing) for (const g of gains) if (g.seat === game.active) stock[g.kind]! += g.count;
  const ferries = (game.ferries ?? []).filter((f) => lanes[f.lane]!.some((id) => id === selected));
  return (
    <div className="summary">
      <strong>
        {name}
        {via != null ? " via " + chart[via]![0] : ""}
      </strong>
      {sailing ? (
        <span className="gains">
          {gains
            .map(
              (g) =>
                (g.seat === game.active ? "You" : game.players[g.seat]!.name) +
                " +" +
                g.count +
                " " +
                cargo[g.kind],
            )
            .join(" · ")}
        </span>
      ) : (
        ferries.map((f) => (
          <span key={f.lane}>
            {game.players[f.owner]!.name}’s ferry to{" "}
            {chart[lanes[f.lane]!.find((id) => id !== selected)!]![0]}
          </span>
        ))
      )}
      {owner >= 0 ? (
        <span>{game.players[owner]!.name}’s beacon</span>
      ) : kind === -1 ? (
        <span>Market · 1 for 1</span>
      ) : (
        <>
          {sailing && paysNext(game, selected) && <span>Beacon earns +1 {cargo[kind]} next round</span>}
          <small>
            {sailing && fundsBeacon(game, selected, stock) ? "Can build" : "Beacon costs"}
            {price(game, selected).map((n, i) => (
              <span
                key={i}
                className={sailing && stock[i]! < n ? "missing" : ""}
                aria-label={n + " " + cargo[i]}
              >
                {n}
                <Cargo kind={i} />
              </span>
            ))}
          </small>
        </>
      )}
    </div>
  );
}

export function Turn({
  game,
  seat,
  send,
  selected,
  planning,
  plan,
}: {
  planning: boolean;
  plan: (on: boolean) => void;
  game: Table;
  seat: number;
  send: (m: Move) => void;
  selected?: number;
}) {
  const [boardOnly, showBoard] = useState(false);
  const [now, setNow] = useState(Date.now);
  const me = game.players[seat],
    p = game.players[game.active]!;
  const mine = game.active === seat;
  const location = chart[p.at]!;
  const offer = game.offer;
  const eligible = selected !== undefined && destinations(game).includes(selected);
  useEffect(() => {
    if (mine || !game.deadline || game.solo || game.winner !== null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [mine, game.deadline, game.solo, game.winner]);
  if (game.winner !== null) {
    if (boardOnly) return <button onClick={() => showBoard(false)}>Show results</button>;
    const winners = leaders(game);
    const scores = game.players.map((_, i) => tally(game, i));
    const tied = scores.filter((score) => score === Math.max(...scores)).length > 1;
    return (
      <div className="result">
        <button className="close" aria-label="View final board" onClick={() => showBoard(true)}>
          ×
        </button>
        <div className="eyebrow">Voyage complete</div>
        <h2>{game.winner === -1 ? "Shared victory" : game.players[game.winner]!.name + " wins!"}</h2>
        {game.winner === -1 && <p>{winners.map((i) => game.players[i]!.name).join(" & ")}</p>}
        {tied && game.winner >= 0 && <p>More cargo broke the tie.</p>}
        <div className="totals">
          {game.players.map((q, i) => (
            <div key={i} data-victor={winners.includes(i)}>
              <b>{q.name}</b>
              <span>
                {scores[i]} lit · {goodsTotal(q.goods)} cargo
              </span>
            </div>
          ))}
        </div>
        {seat === 0 ? (
          <button className="primary" onClick={() => send({ action: "again" })}>
            Play again
          </button>
        ) : (
          <p>The host can start a rematch.</p>
        )}
      </div>
    );
  }
  const cost = price(game, p.at);
  const short = cost.some((n, i) => p.goods[i]! < n);
  const ports = ferryPorts(game);
  const target = selected !== undefined && ports.includes(selected) ? selected : undefined;
  if (planning)
    return (
      <>
        <h2>Open a ferry</h2>
        <div className="summary">
          <strong>
            {location[0]} → {target === undefined ? "Pick a glowing port" : chart[target]![0]}
          </strong>
          <span>Pay 1 {cargo.at(location[3])} · Ends turn</span>
          <small>
            {target === undefined
              ? "Free first crossing. Earn when anyone docks."
              : (game.round === 1 ? "From round 2 · " : "") +
                location[0] +
                " pays " +
                cargo.at(chart[target]![3]) +
                " · " +
                chart[target]![0] +
                " pays " +
                cargo.at(location[3])}
          </small>
        </div>
        <div className="row">
          {target !== undefined && (
            <button className="primary" onClick={() => send({ action: "ferry", island: target })}>
              Open route
            </button>
          )}
          <button onClick={() => plan(false)}>Back</button>
        </div>
      </>
    );
  const order = turnOrder(game);
  const next = game.players[order[order.indexOf(game.active) + 1] ?? -1];
  return (
    <>
      <h2>{mine ? (game.landed ? "At " + location[0] : "Set sail") : p.name + "’s turn"}</h2>
      {offer ? (
        <Offer game={game} seat={seat} send={send} />
      ) : mine ? (
        !game.landed ? (
          <>
            {selected !== undefined ? (
              <Choice game={game} selected={selected} sailing={eligible} />
            ) : (
              <p>
                {game.round % 3 === 0
                  ? "Spring tide! Sail up to two channels this turn."
                  : game.round === 1
                    ? "Pick a glowing port. Light " + game.rules.target + " beacons to win."
                    : "Pick a glowing port to collect cargo."}
              </p>
            )}
            {selected !== undefined && (
              <button
                className="primary"
                disabled={!eligible}
                onClick={() => send({ action: "sail", island: selected })}
              >
                {eligible ? "Sail to " + chart[selected]![0] : "Outside sailing range"}
              </button>
            )}
          </>
        ) : (
          <>
            {game.owners[p.at] !== -1 ? (
              <p>This port already has a beacon.</p>
            ) : p.at === 12 ? (
              <p>Freeport swaps cargo one for one.</p>
            ) : (
              <div className="build">
                {short ? (
                  "Need"
                ) : (
                  <span>{paysNext(game, p.at) ? "Cost · earns +1 next" : "Beacon cost"}</span>
                )}
                {cost.map((n, i) => {
                  const count = short ? n - p.goods[i]! : n;
                  if (count <= 0) return null;
                  return (
                    <strong
                      key={i}
                      className={short ? "missing" : ""}
                      title={cargo[i]}
                      aria-label={count + " " + cargo[i]}
                    >
                      {count}
                      <Cargo kind={i} />
                    </strong>
                  );
                })}
              </div>
            )}
            <div className="dock-actions">
              {p.at !== 12 && game.owners[p.at] === -1 && (
                <button
                  className="primary"
                  disabled={!canBuild(game)}
                  onClick={() => send({ action: "build" })}
                >
                  Light beacon
                </button>
              )}
              {ports.length > 0 && <button onClick={() => plan(true)}>Ferry</button>}
              {!game.traded && <Exchange game={game} send={send} seat={seat} />}
              <button onClick={() => send({ action: "end" })}>End turn</button>
            </div>
          </>
        )
      ) : (
        <p className="watching">
          {p.name} is {game.landed ? "docked at " : "sailing from "}
          {location[0]}.{" "}
          {me
            ? next === me
              ? "You’re next."
              : next
                ? "Next up · " + next.name
                : "Last turn this round."
            : "You’re watching this table."}
        </p>
      )}
      {!offer && selected !== undefined && !mine && <Choice game={game} selected={selected} />}
      {!mine && me && !!game.deadline && now >= game.deadline && (
        <button onClick={() => send({ action: "skip" })}>Skip idle turn</button>
      )}
    </>
  );
}
