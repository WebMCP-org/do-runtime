import { useRef, useState } from "react";
import {
  cargo,
  chart,
  rate,
  price,
  canPay,
  exchanged,
  fundsBeacon,
  describe,
  reverse,
  type Deal,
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

type Actions = { game: Game; seat: number; send: (move: Move) => void };

export function Exchange({ game, seat, send }: Actions) {
  const me = game.players[seat]!;
  const dialog = useRef<HTMLDialogElement>(null);
  const offer = game.offer;
  const theirs = game.players[game.active]!;
  const spare = me.goods.indexOf(Math.max(...me.goods));
  const cost = rate(me.at);
  const [d, set] = useState<Deal>(() => {
    if (offer) {
      const back = reverse(offer);
      return { ...back, wantCount: back.wantCount === 1 && theirs.goods[back.want]! > 1 ? 2 : 1 };
    }
    const need = price(game, me.at).findIndex((n, i) => i !== spare && me.goods[i]! < n);
    return { give: spare, want: need < 0 ? (spare + 1) % 3 : need, giveCount: 1, wantCount: 1 };
  });
  const [market, setMarket] = useState(false);
  const deal = market ? { give: d.give, want: d.want, giveCount: cost, wantCount: 1 } : d;
  const valid = deal.give !== deal.want && canPay(me, deal);
  const possible = valid && (!offer || canPay(theirs, reverse(deal)));
  const after = possible ? exchanged(me.goods, deal) : me.goods;
  const build = !offer && fundsBeacon(game, me.at, after);
  const action = offer ? "counter" : market ? "bank" : "offer";
  const label = offer
    ? "Send counteroffer"
    : market
      ? "Swap now"
      : game.solo
        ? "Offer Pip"
        : "Offer players";
  const name = offer ? "Counteroffer" : "Trade";
  return (
    <>
      <button onClick={() => dialog.current?.showModal()}>{name}</button>
      <dialog className="market" ref={dialog} aria-labelledby="trading">
        <button className="close" aria-label="Close" onClick={() => dialog.current?.close()}>
          ×
        </button>
        <div className="eyebrow">{offer ? theirs.name : chart[me.at]![0]}</div>
        <h2 id="trading">{offer ? "Counteroffer" : "Trade cargo"}</h2>
        {offer && (
          <p>
            {theirs.name} offers {describe(offer)}.
          </p>
        )}
        <form method="dialog" className="exchange" onSubmit={() => send({ ...deal, action })}>
          {!offer && (
            <div className="row">
              <button
                type="button"
                className="unit"
                aria-pressed={!market}
                onClick={() => setMarket(false)}
              >
                {game.solo ? "Pip" : "Players"}
              </button>
              <button type="button" className="unit" aria-pressed={market} onClick={() => setMarket(true)}>
                Market · {cost} for 1
              </button>
            </div>
          )}
          <div className="row">
            {(["give", "want"] as const).map((side) => {
              const count = side === "give" ? "giveCount" : "wantCount";
              const label = side === "give" ? "You give" : "You receive";
              return (
                <div key={side}>
                  <label>
                    {label}
                    <select
                      aria-label={label}
                      value={d[side]}
                      onChange={(e) => set({ ...d, [side]: +e.target.value })}
                    >
                      {cargo.map((v, i) => (
                        <option value={i} key={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!market && (
                    <div className="ratio">
                      {[1, 2].map((n) => (
                        <button
                          key={n}
                          type="button"
                          className="unit"
                          aria-label={label + " " + n + " " + cargo[d[side]]}
                          aria-pressed={n === d[count]}
                          onClick={() => set({ ...d, [count]: n })}
                        >
                          {n} <Cargo kind={d[side]} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="manifest" aria-live="polite">
            <strong>
              {deal.give === deal.want
                ? "Choose two different goods"
                : !valid
                  ? "You need " + deal.giveCount + " " + cargo[deal.give]
                  : !possible
                    ? "They don’t have that cargo"
                    : build
                      ? "After trade · Beacon ready"
                      : "Your cargo after trade"}
            </strong>
            <div className="inventory">
              {after.map((n, i) => (
                <span key={i}>
                  <Cargo kind={i} />
                  {cargo[i]} <b>{n}</b>
                </span>
              ))}
            </div>
          </div>
          <button type="submit" className="primary" disabled={!possible}>
            {label} · {deal.giveCount} for {deal.wantCount}
          </button>
        </form>
      </dialog>
    </>
  );
}

export function Offer({ game, seat, send }: Actions) {
  const offer = game.offer!;
  const active = game.players[game.active]!;
  const me = game.players[seat];
  const mine = game.active === seat;
  const counters = offer.counters ?? [];
  const back = counters.find((c) => c.seat === seat);
  return (
    <div className="summary offer">
      <strong role="status">
        {active.name} offers {describe(offer)}
      </strong>
      {mine ? (
        <>
          {counters.map((c) => {
            const d = reverse(c);
            return (
              <div className="counter" key={c.seat}>
                <span>
                  {game.players[c.seat]!.name} offers {describe(c)}
                  {fundsBeacon(game, active.at, exchanged(active.goods, d)) ? " · Beacon ready" : ""}
                </span>
                <button
                  className="primary"
                  aria-label={"Accept " + game.players[c.seat]!.name + "’s counteroffer"}
                  onClick={() => send({ action: "take", partner: c.seat })}
                >
                  Accept
                </button>
              </div>
            );
          })}
          {!counters.length && (
            <small>{offer.passed.length ? offer.passed.length + " passed" : "Waiting for replies…"}</small>
          )}
          <button onClick={() => send({ action: "cancel" })}>Withdraw offer</button>
        </>
      ) : (
        me &&
        (offer.passed.includes(seat) ? (
          <span>You passed.</span>
        ) : (
          <>
            <span>
              {back ? "Your counteroffer · " + describe(back) : "You give " + describe(reverse(offer))}
            </span>
            <div className="row">
              <button
                className="primary"
                aria-label="Accept trade"
                disabled={!canPay(me, reverse(offer))}
                onClick={() => send({ action: "accept" })}
              >
                {back ? "Take original" : "Accept"}
              </button>
              {!back && <Exchange game={game} seat={seat} send={send} />}
              <button onClick={() => send({ action: "decline" })}>Pass</button>
            </div>
          </>
        ))
      )}
    </div>
  );
}
