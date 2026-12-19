import { useEffect, useState } from "react";
import { config } from "../server/config";
import { Board } from "./Board";
import { Header, type Options } from "./Header";
import { Cargo, Turn } from "./Turn";
import { useRoom, lastTable } from "./room";
import { finalRound, readRules, cargo, colors, destinations, lobby, tally, tide } from "./rules";

function Invite() {
  const [label, setLabel] = useState("Copy invite link");
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(location.href);
          setLabel("Copied!");
        } catch {
          setLabel("Copy your browser address");
        }
      }}
    >
      {label}
    </button>
  );
}
function Panel({ endpoint, initial = config, ...options }: { endpoint: string } & Options) {
  const { view, send, pending, error, online } = useRoom(endpoint);
  const [picked, setPicked] = useState<{ id: number; revision: number }>();
  if (!view)
    return (
      <section>
        <h2>Opening the chart…</h2>
        {error && <button onClick={() => send()}>{error} Retry</button>}
      </section>
    );
  const { game, seat } = view;
  const rules = game.players.length ? game.rules : initial;
  const mine = game.players[seat];
  const started = game.round > 0;
  const choices =
    started && seat === game.active && !game.landed && game.winner === null ? destinations(game) : [];
  const selected = picked?.revision === game.revision ? picked.id : undefined;
  const shared = endpoint.startsWith("/api/bay/");
  return (
    <>
      <Header {...options} initial={rules} />
      <div className="ocean">
        <Board
          game={game}
          choices={choices}
          selected={selected}
          select={(id) => setPicked({ id, revision: game.revision })}
          showcase={!started}
        />
        {started && (
          <div className="tide">
            <b>{finalRound(game) ? "Final round" : `Round ${game.round}/${rules.rounds}`}</b>
            {game.round === 1 ? (
              " · Calm seas"
            ) : (
              <>
                <Cargo kind={tide(game)} />
                {cargo[tide(game)]} +1
              </>
            )}
            {game.round % 3 === 0 && <b>Spring tide</b>}
          </div>
        )}
      </div>
      <section>
        <fieldset disabled={pending}>
          {!online && <small>Reconnecting…</small>}
          {!started ? (
            <>
              <div className="eyebrow">Live table · 2–4 players</div>
              <h2>{mine ? "All aboard" : game.players.length ? "Join the crew" : "Host a table"}</h2>
              <small>
                {rules.target} beacons · Up to {rules.rounds} rounds
              </small>
              {!mine && game.players.length < 4 ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    send({
                      action: "join",
                      rules,
                      name: String(new FormData(e.currentTarget).get("name")),
                    });
                  }}
                >
                  <label>
                    Captain’s name
                    <input name="name" autoComplete="off" maxLength={16} required placeholder="Your name" />
                  </label>
                  <button className="primary">Take a seat</button>
                </form>
              ) : (
                <p>
                  {mine
                    ? "Invite friends with the link. Each browser gets one seat."
                    : "All seats are taken. You can watch when play starts."}
                </p>
              )}
              {mine && <Invite />}
              {seat === 0 && (
                <button
                  className="primary"
                  disabled={game.players.length < 2}
                  onClick={() => send({ action: "start" })}
                >
                  Start game
                </button>
              )}
            </>
          ) : (
            <Turn key={game.revision} game={game} seat={seat} send={send} selected={selected} />
          )}
          {error && <p role="alert">{error}</p>}
        </fieldset>
        {started && mine && (
          <div className="hold">
            {mine.goods.map((count, i) => (
              <div key={i}>
                <strong>
                  <Cargo kind={i} />
                  {count}
                </strong>
                {cargo[i]}
              </div>
            ))}
          </div>
        )}
        <div className="crew">
          {game.players.map((p, i) => (
            <div key={p.name} data-turn={started && game.active === i}>
              <i style={{ background: colors[i] }} />
              <b>
                {p.name}
                {seat === i ? " (you)" : ""}
              </b>
              {started ? (
                <>
                  <span className="stock" aria-label={p.goods.map((n, j) => n + " " + cargo[j]).join(", ")}>
                    {p.goods.map((count, j) => (
                      <span key={j}>
                        <Cargo kind={j} />
                        {count}
                      </span>
                    ))}
                  </span>
                  <strong title="Beacons">
                    {tally(game, i)}/{rules.target}
                  </strong>
                </>
              ) : (
                <small>{i ? "Ready" : "Host"}</small>
              )}
            </div>
          ))}
        </div>
        {game.history.length > 0 && (
          <details>
            <summary aria-live="polite">{game.history[0]}</summary>
            {game.history.slice(1).map((e, i) => (
              <p key={i}>{e}</p>
            ))}
          </details>
        )}
        {shared && started && <Invite />}
      </section>
    </>
  );
}

export function App({ home, remix }: Options = {}) {
  // A local preview can reach only its own Agent through /api/table.
  const hosted = !!home || document.body.hasAttribute("data-bay");
  const room = /^#[a-f0-9]{32}$/.test(location.hash) ? location.hash.slice(1) : null;
  const params = new URLSearchParams(location.search);
  const endpoint = !hosted
    ? "/api/table"
    : room
      ? "/api/bay/" + room
      : params.has("practice")
        ? "practice"
        : "home";
  const initial = room && remix ? readRules(params.get("rules")) : undefined;
  const options = { home: hosted ? "/?bay" : undefined, remix, initial };
  useEffect(() => {
    if (!hosted) return;
    const reload = () => location.reload();
    window.addEventListener("hashchange", reload);
    return () => window.removeEventListener("hashchange", reload);
  }, [hosted]);
  const resume = endpoint === "home" ? lastTable() : undefined;
  return (
    <main className="bay">
      {endpoint === "home" ? (
        <>
          <Header {...options} />
          <div className="ocean">
            <Board game={practiceMap} choices={[]} select={() => {}} showcase />
          </div>
          <section className="welcome">
            <div className="eyebrow">A game for 2–4 captains</div>
            <h1>
              {config.title === "Lantern Bay" ? (
                <>
                  Lantern
                  <br />
                  <em>Bay</em>
                </>
              ) : (
                config.title
              )}
            </h1>
            <p>
              Sail the islands. Trade cargo with friends. Light {config.target} beacons to close the round.
            </p>
            <button
              className="primary"
              onClick={() => location.assign("/?bay#" + crypto.randomUUID().replaceAll("-", ""))}
            >
              Play with friends <span>→</span>
            </button>
            <button onClick={() => location.assign("/?bay&practice")}>Practice with Pip</button>
            <small>No sign-in · About 10 minutes</small>
            {resume && <a href={resume}>Return to your table</a>}
          </section>
        </>
      ) : (
        <Panel endpoint={endpoint} {...options} />
      )}
    </main>
  );
}
const practiceMap = lobby(config);
practiceMap.players = [0, 4, 7, 9].map((at, i) => ({ name: String(i), at, goods: [] }));
