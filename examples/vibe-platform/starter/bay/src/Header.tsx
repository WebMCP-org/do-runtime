import { useRef } from "react";
import { config } from "../server/config";
import type { Settings } from "./rules";

function Emblem() {
  return (
    <svg viewBox="0 0 48 48" width="42" height="42" aria-hidden="true">
      <circle cx="24" cy="24" r="21" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path fill="currentColor" d="M27 3 17 9h14zM18 11h12v3H18zM20 15h8l3 19H17zM14 34h20v3H14z" />
      <path stroke="currentColor" strokeWidth="2" d="M6 18l10-3M32 15l10 3M8 25l8-5M32 20l8 5" />
      <path fill="#ef743f" d="M19 21h10l.8 5H18.2z" />
    </svg>
  );
}

function Guide({ rules }: { rules: Settings }) {
  const modal = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button className="plain" onClick={() => modal.current?.showModal()}>
        How to play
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
        </p>
        <h3>1 &nbsp; Sail</h3>
        <p>
          Start at Freeport. Pick a highlighted island and sail one channel. Every third round, the spring
          tide lets you cross up to two.
        </p>
        <p>
          Each visit earns two cargo. From round two, the bonus resource earns three. At Freeport, get one
          of your scarcest cargo instead. Visiting a rival beacon also gives its owner one cargo.
        </p>
        <h3>2 &nbsp; Trade if you like</h3>
        <p>
          Make one exchange after sailing. Offer one cargo to the table for one in return, or swap three for
          one at the market. Freeport offers one for one.
        </p>
        <h3>3 &nbsp; Build or end your turn</h3>
        <p>
          Light an unclaimed island with one of each cargo and one extra of its own kind. Building ends your
          turn. Otherwise keep your cargo for later.
        </p>
        <p>Friends can skip a turn after two minutes. Keep this browser’s site data to rejoin your seat.</p>
        <button className="primary" onClick={() => modal.current?.close()}>
          Got it
        </button>
      </dialog>
    </>
  );
}

export type Options = { home?: string; remix?: (rules: Settings) => void; initial?: Settings };
export function Header({ home, remix, initial = config }: Options) {
  const modal = useRef<HTMLDialogElement>(null);
  return (
    <header>
      <a href={home} className="brand">
        <Emblem />
        <span>{initial.title}</span>
      </a>
      <div>
        {remix && (
          <button className="plain" onClick={() => modal.current?.showModal()}>
            Make your own
          </button>
        )}
        <Guide rules={initial} />
      </div>
      {remix && (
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
                <input
                  type="number"
                  min={6}
                  max={15}
                  name="rounds"
                  defaultValue={initial.rounds}
                  required
                />
              </label>
            </div>
            <button className="primary">Create my game</button>
            <small>
              Your project is saved in this browser. <a href="/?apps#apps">Open my projects</a>
            </small>
          </form>
        </dialog>
      )}
    </header>
  );
}
