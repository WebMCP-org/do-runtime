import { useRef, useState } from "react";
import type { Options } from "./Header";
import { sessionKey } from "./room";
import { cargo, chart, type Game } from "./rules";

type Note = { seat: number; message: string; snapshot: Game };
function Moment({ game }: { game: Game }) {
  const player = game.players[game.active]!;
  return (
    <>
      <div className="eyebrow">
        Round {game.round} · Move {game.revision}
      </div>
      <p>
        {player.name} at {chart[player.at]![0]} ·{" "}
        {game.offer
          ? `Offering ${cargo[game.offer.give]} for ${cargo[game.offer.want]}`
          : (game.history[0] ?? "Ready to sail")}
      </p>
    </>
  );
}
export function Notebook({
  game,
  endpoint,
  host,
  remix,
}: Pick<Options, "remix"> & { game: Game; endpoint: string; host: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pinned, pin] = useState(game);
  const [message, write] = useState("");
  const [notes, review] = useState<Note[]>();
  const [status, report] = useState("");
  const [busy, pending] = useState(false);
  async function send(action: "pin" | "note" | "review") {
    if (action === "pin") {
      pin(game);
      write("");
      review(undefined);
      dialog.current?.showModal();
    }
    pending(true);
    report("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "x-captain": sessionKey(endpoint) },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          action,
          revision: action === "pin" ? game.revision : pinned.revision,
          message: action === "note" ? message : undefined,
        }),
      });
      if (response.status === 409) {
        report("The table changed. Reopen your notes to pin this turn.");
        return;
      }
      if (response.status === 413) {
        report("Shorten this note and try again.");
        return;
      }
      if (!response.ok) throw Error();
      if (action === "pin") write((await response.json()).message ?? "");
      if (action === "review") review(await response.json());
      if (action === "note") report("Saved for the host.");
    } catch {
      report("Couldn’t reach the notebook. Try again.");
    } finally {
      pending(false);
    }
  }
  return (
    <>
      <button
        className="coin"
        title="Playtest notes"
        aria-label="Playtest notes"
        onClick={() => send("pin")}
        disabled={busy}
      >
        ✎
      </button>
      <dialog className="book" ref={dialog} aria-label="Playtest notes">
        <button className="close" aria-label="Close" onClick={() => dialog.current?.close()}>
          ×
        </button>
        <h2>{notes ? "Crew notes" : "Pin a note"}</h2>
        {notes ? (
          <>
            <p>
              {game.rules.title} · {game.rules.target} beacons · {game.rules.rounds} rounds
            </p>
            {notes.length === 0 ? (
              <p>No notes yet. Players can tap the pencil during any turn.</p>
            ) : (
              <>
                <a
                  download="playtest.json"
                  href={
                    "data:application/json;charset=utf-8," +
                    encodeURIComponent(JSON.stringify(notes, null, 2))
                  }
                >
                  Download notes and board states
                </a>
                {remix && (
                  <>
                    <button className="primary" onClick={() => remix(game.rules)}>
                      Start a new draft
                    </button>
                    <small>Copies these rules into Fern. Notes stay at this table.</small>
                  </>
                )}
                {notes.map(({ snapshot, message, seat }) => (
                  <article key={snapshot.revision + "-" + seat}>
                    <Moment game={snapshot} />
                    <strong>{snapshot.players[seat]!.name}</strong> · {message}
                    <details>
                      <summary>View turn</summary>
                      {snapshot.players.map((p, i) => (
                        <p key={p.name}>
                          {p.name} at {chart[p.at]![0]} ·{" "}
                          {p.goods.map((n, k) => n + " " + cargo[k]).join(", ")} ·{" "}
                          {snapshot.owners.filter((s) => s === i).length} lit
                        </p>
                      ))}
                    </details>
                  </article>
                ))}
              </>
            )}
          </>
        ) : (
          <>
            <Moment game={pinned} />
            <label>
              What would you change?
              <textarea
                maxLength={120}
                rows={3}
                disabled={busy}
                value={message}
                onChange={(e) => {
                  write(e.target.value);
                  report("");
                }}
                placeholder="I couldn’t tell who could accept my trade."
              />
            </label>
            <small>The host can download your note, nickname and this turn. The game keeps going.</small>
            <button className="primary" disabled={busy || !message.trim()} onClick={() => send("note")}>
              Save note
            </button>
            {host && (
              <button disabled={busy} onClick={() => send("review")}>
                Review crew notes
              </button>
            )}
          </>
        )}
        <p role="status">{status}</p>
      </dialog>
    </>
  );
}
