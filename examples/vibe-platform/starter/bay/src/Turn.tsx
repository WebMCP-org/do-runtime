import { useEffect, useRef, useState } from "react";
import type { Table } from "./room";
import {
  leaders,
  cargo,
  chart,
  canBuild,
  destinations,
  price,
  rate,
  tide,
  type Game,
  type Move,
} from "./rules";

export function Cargo({ kind }: { kind: number }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      {kind === 0 ? (
        <>
          <path fill="#1e744d" d="M12 1 5 11h3l-5 8h18l-5-8h3z" />
          <path fill="#774629" d="M10 18h4v5h-4z" />
        </>
      ) : kind === 1 ? (
        <>
          <path fill="#b7611c" d="M2 12 6 5h12l4 7-4 7H6z" />
          <path fill="#ffbd43" d="m6 5 3 7h13l-4-7z" />
          <path fill="#d99327" d="M2 12h7L6 5z" />
        </>
      ) : (
        <>
          <path fill="#27859c" d="m12 2 8 6-3 11-5 4-6-5-2-10z" />
          <path fill="#6fdddf" d="m12 2 8 6-7 1-9-1z" />
          <path fill="#4bb6ce" d="m4 8 9 1-1 14-6-5z" />
        </>
      )}
    </svg>
  );
}

function Choice({ game, selected }: { game: Game; selected: number }) {
  const [name, , , kind] = chart[selected]!;
  const owner = game.owners[selected]!;
  return (
    <div className="summary">
      <strong>{name}</strong>
      <span>
        {kind === -1
          ? "Gain 1 scarce cargo · 1 for 1 market"
          : `Gain ${kind === tide(game) ? 3 : 2} ${cargo.at(kind)}`}
      </span>
      {owner >= 0 ? (
        <span>{game.players[owner]!.name}’s beacon</span>
      ) : (
        kind !== -1 && (
          <small>
            Beacon costs{" "}
            {price(selected).map((n, i) => (
              <span key={i} aria-label={n + " " + cargo[i]}>
                {n}
                <Cargo kind={i} />
              </span>
            ))}
          </small>
        )
      )}
    </div>
  );
}
function Exchange({ game, send }: { game: Game; send: (m: Move) => void }) {
  const p = game.players[game.active]!;
  const dialog = useRef<HTMLDialogElement>(null);
  const [give, setGive] = useState(p.goods.indexOf(Math.max(...p.goods)));
  const [want, setWant] = useState((give + 1) % 3);
  const cost = rate(p.at);
  const enough = p.goods[give]! > 0 && give !== want;
  const options = cargo.map((v, i) => (
    <option value={i} key={v}>
      {v}
    </option>
  ));
  return (
    <>
      <button onClick={() => dialog.current?.showModal()}>{game.solo ? "Market" : "Trade"}</button>
      <dialog ref={dialog} className="market" aria-labelledby="trading">
        <button className="close" aria-label="Close" onClick={() => dialog.current?.close()}>
          ×
        </button>
        <div className="eyebrow">{chart[p.at]![0]}</div>
        <h2 id="trading">{game.solo ? "Visit the market" : "Trade cargo"}</h2>
        <p>
          {game.solo
            ? "Exchange cargo once per turn."
            : "Ask your crew for a trade or buy from the market."}
        </p>
        <div className="inventory">
          {p.goods.map((n, i) => (
            <span key={i}>
              <Cargo kind={i} />
              {cargo[i]} <b>{n}</b>
            </span>
          ))}
        </div>
        <form method="dialog" className="exchange">
          <div className="row">
            <label>
              Give
              <select value={give} onChange={(e) => setGive(+e.target.value)}>
                {options}
              </select>
            </label>
            <span>→</span>
            <label>
              Receive
              <select value={want} onChange={(e) => setWant(+e.target.value)}>
                {options}
              </select>
            </label>
          </div>
          {!game.solo && (
            <button
              className="primary"
              disabled={!enough}
              onClick={() => send({ action: "offer", give, want })}
            >
              Offer players 1 for 1
            </button>
          )}
          <button
            disabled={!enough || p.goods[give]! < cost}
            onClick={() => send({ action: "bank", give, want })}
          >
            Market · {cost} for 1
          </button>
        </form>
      </dialog>
    </>
  );
}
export function Turn({
  game,
  seat,
  send,
  selected,
}: {
  game: Table;
  seat: number;
  send: (m: Move) => void;
  selected?: number;
}) {
  const [now, setNow] = useState(Date.now);
  const me = game.players[seat],
    p = game.players[game.active]!;
  const mine = game.active === seat;
  const location = chart[p.at]!;
  const offer = game.offer;
  const eligible = selected !== undefined && destinations(game).includes(selected);
  useEffect(() => {
    if (mine || !game.deadline || game.solo) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [mine, game.deadline, game.solo]);
  if (game.winner !== null)
    return (
      <div className="result">
        <div className="eyebrow">Voyage complete</div>
        <h2>{game.winner === -1 ? "Shared victory" : game.players[game.winner]!.name + " wins!"}</h2>
        {game.winner === -1 && (
          <p>
            {leaders(game)
              .map((i) => game.players[i]!.name)
              .join(" & ")}
          </p>
        )}
        {seat === 0 ? (
          <button className="primary" onClick={() => send({ action: "again" })}>
            Play again
          </button>
        ) : (
          <p>The host can start a rematch.</p>
        )}
      </div>
    );
  return (
    <>
      <h2>{mine ? (game.landed ? "At " + location[0] : "Set sail") : p.name + "’s turn"}</h2>
      {offer ? (
        <div className="summary offer">
          <strong role="status">
            {p.name} offers 1 {cargo[offer.give]}
          </strong>
          <span>In exchange for 1 {cargo[offer.want]}</span>
          {mine ? (
            <button onClick={() => send({ action: "cancel" })}>Withdraw offer</button>
          ) : (
            me &&
            (offer.passed.includes(seat) ? (
              <span>You passed.</span>
            ) : (
              <div className="row">
                <button
                  className="primary"
                  disabled={!me.goods[offer.want]}
                  onClick={() => send({ action: "accept" })}
                >
                  Accept trade
                </button>
                <button onClick={() => send({ action: "decline" })}>Pass</button>
              </div>
            ))
          )}
        </div>
      ) : mine ? (
        !game.landed ? (
          <>
            {selected !== undefined ? (
              <Choice game={game} selected={selected} />
            ) : (
              <p>
                {game.round % 3 === 0
                  ? "Spring tide! Sail up to two channels this turn."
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
                <span>Beacon cost</span>
                {price(p.at).map((n, i) => (
                  <strong key={i} className={p.goods[i]! < n ? "missing" : ""} title={cargo[i]}>
                    {n}
                    <Cargo kind={i} />
                  </strong>
                ))}
              </div>
            )}
            {p.at !== 12 && game.owners[p.at] === -1 && (
              <button
                className="primary"
                disabled={!canBuild(game)}
                onClick={() => send({ action: "build" })}
              >
                Light beacon
              </button>
            )}
            <div className="row">
              {!game.traded && <Exchange game={game} send={send} />}
              <button onClick={() => send({ action: "end" })}>End turn</button>
            </div>
          </>
        )
      ) : (
        <p className="watching">
          {p.name} is {game.landed ? "docked at " : "sailing from "}
          {location[0]}. {me ? "Watch for a trade offer." : "You’re watching this table."}
        </p>
      )}
      {selected !== undefined && (!mine || game.landed) && <Choice game={game} selected={selected} />}
      {!mine && me && !!game.deadline && now >= game.deadline && (
        <button onClick={() => send({ action: "skip" })}>Skip idle turn</button>
      )}
    </>
  );
}
