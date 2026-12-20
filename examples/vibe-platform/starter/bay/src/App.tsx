import { useEffect, useState } from "react";
import { config } from "../server/config";
import { Notebook } from "./Notebook";
import { Board } from "./Board";
import { Make, Menu, Portrait, Guide, Sail, type Options } from "./Header";
import { Cargo } from "./Trade";
import { Turn } from "./Turn";
import { useRoom, lastTable } from "./room";
import {
  practice,
  finalRound,
  readRules,
  cargo,
  colors,
  destinations,
  ferryPorts,
  tally,
  tide,
  turnOrder,
} from "./rules";

function Invite() {
  const [label, setLabel] = useState("Copy invite link");
  return (
    <button
      className="invite"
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
  const [picked, setPicked] = useState<{ id?: number; revision: number; ferry: boolean }>();
  if (!view)
    return (
      <section className="harbor loading">
        <h2>Opening the chart…</h2>
        {error && <button onClick={() => send()}>{error} Retry</button>}
      </section>
    );
  const { game, seat } = view;
  const rules = game.players.length ? game.rules : initial;
  const mine = game.players[seat];
  const started = game.round > 0;
  const planning = !!picked?.ferry && picked.revision === game.revision;
  const choices = planning
    ? ferryPorts(game)
    : started && seat === game.active && !game.landed && game.winner === null
      ? destinations(game)
      : [];
  const selected = picked?.revision === game.revision ? picked.id : undefined;
  const shared = endpoint.startsWith("/api/bay/");

  const status = (
    <>
      {!online && <small role="status">Reconnecting…</small>}
      {error && <p role="alert">{error}</p>}
    </>
  );
  const controls = (
    <nav>
      <Menu {...options} initial={rules} />
      <Guide rules={rules} ferries={!!game.ferries} beaconYield={!!game.beaconYield} />
      {started && shared && mine && (
        <Notebook remix={options.remix} game={game} endpoint={endpoint} host={seat === 0} />
      )}
    </nav>
  );
  if (!started)
    return (
      <div className="harbor lobby">
        {controls}
        <section className="canvas">
          <fieldset disabled={pending}>
            <div className="eyebrow">{rules.title}</div>
            <h2>{mine ? "All aboard" : game.players.length ? "Join the crew" : "Host a table"}</h2>
            <small>
              {rules.target} beacons · Up to {rules.rounds} rounds
            </small>
            <div className="seats">
              {colors.map((color, i) => {
                const captain = game.players[i];
                return (
                  <div key={color} className="slot" style={{ color: captain ? color : undefined }}>
                    <div className="pennant">
                      <Sail />
                    </div>
                    {captain ? <Portrait seat={i} /> : <div className="vacant">+</div>}
                    <b title={captain?.name}>{captain?.name ?? "Open"}</b>
                  </div>
                );
              })}
            </div>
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
            <div className="lobby-actions">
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
            </div>
            {status}
          </fieldset>
        </section>
      </div>
    );
  return (
    <section className="voyage">
      <div className="hud">
        {controls}
        <div className="tide" title={rules.title}>
          <b>{finalRound(game) ? "Final round" : `Round ${game.round}/${rules.rounds}`}</b>
          {game.round === 1 ? (
            "Calm seas"
          ) : (
            <span>
              <Cargo kind={tide(game)} />
              {cargo[tide(game)]} +1
            </span>
          )}
          {game.round % 3 === 0 && <b>Spring tide</b>}
          {!finalRound(game) && (
            <span className="forecast" aria-label={"Next round bonus " + cargo[tide(game, game.round + 1)]}>
              Next <Cargo kind={tide(game, game.round + 1)} />
            </span>
          )}
        </div>
        {mine && (
          <div className="hold">
            {mine.goods.map((count, i) => (
              <span title={cargo[i]} aria-label={count + " " + cargo[i]} key={i}>
                <Cargo kind={i} />
                {count}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="crew">
        {turnOrder(game).map((i) => {
          const player = game.players[i]!;
          return (
            <div key={player.name} data-turn={game.active === i} style={{ borderColor: colors[i] }}>
              <Portrait seat={i} />
              <div>
                <b title={player.name}>
                  {game.solo && seat === i ? "You" : player.name}
                  {seat === i && !game.solo ? " (you)" : ""}
                </b>
                <span
                  className="stock"
                  aria-label={player.goods.map((n, j) => n + " " + cargo[j]).join(", ")}
                >
                  {player.goods.map((n, j) => (
                    <span key={j}>
                      <Cargo kind={j} />
                      {n}
                    </span>
                  ))}
                </span>
              </div>
              <strong title="Beacons">
                {tally(game, i)}/{rules.target}
              </strong>
            </div>
          );
        })}
      </div>
      <div className="ocean">
        <Board
          game={game}
          choices={choices}
          selected={selected}
          select={(id) => setPicked({ id, revision: game.revision, ferry: planning })}
        />
      </div>
      <div className="journal">
        <details>
          <summary aria-live="polite">{game.history[0] ?? "Captain’s log"}</summary>
          {game.history.length === 0 && <p>Your voyage begins at Freeport.</p>}
          {game.history.slice(1).map((e, i) => (
            <p key={i}>{e}</p>
          ))}
          {shared && <Invite />}
        </details>
      </div>
      <fieldset className="commands" disabled={pending}>
        {status}
        <Turn
          key={game.round + "-" + game.active}
          planning={planning}
          plan={(ferry) => setPicked({ ferry, revision: game.revision })}
          game={game}
          seat={seat}
          send={send}
          selected={selected}
        />
      </fieldset>
    </section>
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
          <section className="harbor title">
            <Board game={practice(config)} choices={[]} select={() => {}} showcase />
            <Guide />
            <div className="sign">
              <h1 className={config.title === "Lantern Bay" ? "lettering" : ""}>{config.title}</h1>
              <div className="play">
                <button
                  className="primary"
                  onClick={() => location.assign("/?bay#" + crypto.randomUUID().replaceAll("-", ""))}
                >
                  <Sail />
                  Play with friends
                </button>
                <button onClick={() => location.assign("/?bay&practice")}>
                  <Portrait seat={1} />
                  Practice with Pip
                </button>
                <Make {...options} />
                {resume && (
                  <a className="home" href={resume}>
                    Return to your table
                  </a>
                )}
              </div>
            </div>
          </section>
        </>
      ) : (
        <Panel endpoint={endpoint} {...options} />
      )}
    </main>
  );
}
