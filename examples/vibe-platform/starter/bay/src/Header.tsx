import { useRef } from "react";
import { config } from "../server/config";
import type { Settings } from "./rules";

export function Portrait({ seat }: { seat: number }) {
  return (
    <span
      aria-hidden="true"
      className="portrait"
      style={{ backgroundPosition: `${(seat % 2) * 100}% ${Math.floor(seat / 2) * 100}%` }}
    />
  );
}

export function Sail() {
  return (
    <svg className="sail" viewBox="0 0 48 48" aria-hidden="true" fill="currentColor">
      <path d="M24 2Q19 22 3 32Q11 30 24 32ZM27 6V31Q39 27 44 31Q41 19 27 6ZM1 34Q18 39 47 32L38 42Q23 46 8 42Z" />
    </svg>
  );
}

export function Guide({
  rules = config,
  ferries = true,
  beaconYield = true,
}: {
  rules?: Settings;
  ferries?: boolean;
  beaconYield?: boolean;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        className="coin help"
        title="How to play"
        aria-label="How to play"
        onClick={() => modal.current?.showModal()}
      >
        ?
      </button>
      <dialog ref={modal} aria-labelledby="guide">
        <button className="close" onClick={() => modal.current?.close()} aria-label="Close">
          ×
        </button>
        <div className="eyebrow">Captain’s handbook</div>
        <h2 id="guide">Light the bay</h2>
        <p>
          Light {rules.target} beacons. Everyone finishes that round, with a limit of {rules.rounds} rounds.
          Most beacons wins. Cargo breaks ties, then captains share the win.
          {ferries &&
            " At each new round the fewest beacons go first, then the least cargo. Tied players reverse their order."}
        </p>
        <p>
          Drag the table to rotate and tilt. Scroll or pinch to zoom. Select a port and press + for a closer
          look. The cube shows the whole board.
        </p>
        <h3>1 &nbsp; Sail</h3>
        <p>
          Start at Freeport. Pick a glowing port and sail one route. Every third round, the spring tide lets
          you cross up to two.
        </p>
        <p>
          Each visit earns two cargo. From round two, the bonus resource earns three. At Freeport, get one
          of your scarcest cargo instead. Visiting a rival beacon also gives its owner one cargo.
          {beaconYield &&
            " Once turn order is set, each beacon matching the new bonus pays its owner one crate. Check Next before you build."}
        </p>
        <h3>2 &nbsp; Trade if you like</h3>
        <p>
          Make one exchange after sailing. Offer one or two crates for one or two in return. Other captains
          can accept, pass or counter. The first accepted deal closes the offer. The market trades three for
          one. Freeport trades one for one.
        </p>
        <h3>3 &nbsp; Build or end your turn</h3>
        <p>
          Light a beacon at an unclaimed port to score and end your turn. Pay one of each other cargo and
          two of the local kind.
          {ferries && " Each beacon you own adds one to the local cost."}
        </p>
        {ferries && (
          <>
            <p>
              Or open a ferry for one local cargo. Pick a neighboring port outside Freeport. You can run two
              ferries, one per route. Either build ends your turn.
            </p>
            <p>
              From round two, whenever anyone docks at one end, you get one cargo from the other. When you
              sail from either end, the ferry gives you a free first crossing. You collect only at your
              final stop.
            </p>
          </>
        )}
        <p>Friends can skip a turn after two minutes. Keep this browser’s site data to rejoin your seat.</p>
        <button className="primary" onClick={() => modal.current?.close()}>
          Got it
        </button>
      </dialog>
    </>
  );
}

export type Options = { home?: string; remix?: (rules: Settings) => void; initial?: Settings };
export function Make({ remix, initial = config }: Options) {
  const modal = useRef<HTMLDialogElement>(null);
  if (!remix) return null;
  return (
    <>
      <button className="make" onClick={() => modal.current?.showModal()}>
        <svg className="sail" viewBox="0 0 40 40" fill="currentColor" aria-hidden="true">
          <path d="M7 1 1 7l4 4 2-2 5 5 18 22q3 3 6 0t0-6L14 12 9 7l2-2zM27 4q6-3 10-1l-6 6 1 3 3 1 5-5q2 12-10 13l-7-7q0-7 4-10ZM4 30l11-10 5 5L10 36q-3 3-6 0t0-6Z" />
        </svg>
        Make your own
      </button>
      <dialog ref={modal} aria-labelledby="design">
        <button className="close" onClick={() => modal.current?.close()} aria-label="Close">
          ×
        </button>
        <div className="eyebrow">Make your own</div>
        <h2 id="design">Chart a new bay</h2>
        <p>Try your rules against Pip. Share your table with friends when you’re ready.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            remix({
              title: String(fields.get("title")).trim(),
              target: Number(fields.get("target")),
              rounds: Number(fields.get("rounds")),
            });
          }}
        >
          <label>
            Game name
            <input name="title" defaultValue={initial.title} maxLength={32} required pattern=".*\S.*" />
          </label>
          <div className="row">
            <label>
              Beacons to win
              <select name="target" defaultValue={initial.target}>
                <option>2</option>
                <option>3</option>
              </select>
            </label>
            <label>
              Round limit
              <input type="number" min={6} max={15} name="rounds" defaultValue={initial.rounds} required />
            </label>
          </div>
          <button className="primary">Create my game</button>
          <small>
            Your project is saved in this browser. <a href="/?apps#apps">Open my projects</a>
          </small>
        </form>
      </dialog>
    </>
  );
}

export function Menu({ home, initial = config, remix }: Options) {
  const menu = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        className="coin menu"
        aria-label="Game menu"
        title="Game menu"
        onClick={() => menu.current?.showModal()}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="2.5"
          aria-hidden="true"
        >
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>
      <dialog ref={menu} aria-label="Game menu">
        <button className="close" onClick={() => menu.current?.close()} aria-label="Close">
          ×
        </button>
        <h2>{initial.title}</h2>
        <p>
          Light {initial.target} beacons in up to {initial.rounds} rounds.
        </p>
        <button className="primary" onClick={() => menu.current?.close()}>
          Back to game
        </button>
        <Make initial={initial} remix={remix} />
        {home && (
          <a className="home" href={home}>
            Title screen
          </a>
        )}
      </dialog>
    </>
  );
}
