import { useEffect, useRef, useState } from "react";
import { renderSVG } from "uqr";
import { Icon, Racer, Sky } from "./Art";
import { roomId, lastRoom, useRoom, type Practice } from "./room";
import { complete, type Game, type Settings, type Seat } from "./rules";
import { config } from "../server/config";

function Score({ game, seat, name }: { game: Game; seat: Seat; name: string }) {
  const { scores, result, ready } = game;
  const winner =
    result &&
    result.reason !== "timeout" &&
    (result.reason === "hit" ? result.seat === seat : result.seat !== seat);
  return (
    <div className="team" data-won={!!winner}>
      <Racer seat={seat} losing={winner === false} />
      <b>{name}</b>
      <strong aria-label={scores[seat] + " points"}>{scores[seat]}</strong>
      <div className="lights" aria-hidden="true">
        {Array.from({ length: game.settings.goal }, (_, i) => (
          <i key={i} data-lit={scores[seat] > i} />
        ))}
      </div>
      {game.phase === "ready" && ready[seat] && <small>Ready</small>}
    </div>
  );
}

function Invite() {
  const [copied, setCopied] = useState(false);
  const url = location.origin + "/?flash#" + roomId;
  const image = "data:image/svg+xml," + encodeURIComponent(renderSVG(url, { border: 4, ecc: "M" }));
  return (
    <section className="invite">
      <img src={image} alt="Scan to join this game" />
      <button
        className="ink"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
          } catch {
            window.prompt("Copy the game link", url);
          }
        }}
      >
        <Icon name={copied ? "check" : "copy"} />
        {copied ? "Copied!" : "Copy link"}
      </button>
      <p>Anyone with the link can join. First two play.</p>
    </section>
  );
}

function message(game: Game, seat: number, names: string[]) {
  const { phase, result, ready } = game;
  if (phase === "wait") return "Wait for green…";
  if (phase === "purple") return "Don’t tap! −2 points";
  if (phase === "go") return "Go, go, go!";
  if (seat >= 0 && ready[seat]) return "Waiting for your friend…";
  if (!result)
    return (
      <>
        Tap when it turns <em>green</em>.
      </>
    );
  if (result.reason === "timeout") return "Time’s up. Try again!";
  const name = names[result.seat];
  if (complete(game)) {
    const best = game.scores[0] > game.scores[1] ? 0 : 1;
    return best === seat ? "You won the match!" : names[best] + " wins the match!";
  }
  if (result.reason === "purple") return name + " hit purple! −2";
  if (result.reason === "early")
    return result.seat === seat ? "Too soon! " + names[1 - seat] + " scores." : name + " tapped too soon!";
  return (seat === result.seat ? "You win" : name + " wins") + " · " + result.ms + " ms";
}

type Props = {
  local?: Practice;
  temporary?: boolean;
  invite?: (rules?: Settings) => void;
  remix?: (s: Settings) => void;
};
export function App({ local, invite, temporary, remix }: Props = {}) {
  const { view, online, error, send } = useRoom(local);
  const seat = view?.seat ?? -1,
    game = view?.game;
  const rules = game?.settings ?? config;
  const phase = game?.phase ?? "ready";
  const waiting = !!roomId && view?.game.players === 1;
  const observer = !!game && seat < 0;
  const joined = seat >= 0 && !!game?.ready[seat];
  const names = ["Bolt", roomId ? "Byte" : "Pip"];
  if (seat >= 0) names[seat] = "You";
  const dialog = useRef<HTMLDialogElement>(null);
  const [panel, setPanel] = useState<"remix" | "help" | null>(null);
  const [sound, setSound] = useState(true);
  const audio = useRef<AudioContext | null>(null);
  const [sending, setSending] = useState(false);
  const last = local && invite ? lastRoom() : null;
  const ready = phase === "ready";
  const over = game && complete(game);
  const [canStart, setCanStart] = useState(true);
  // A late tap aimed at green must not start the next round when the other player wins.
  useEffect(() => {
    if (!ready) return setCanStart(false);
    if (canStart) return;
    const timer = window.setTimeout(() => setCanStart(true), 500);
    return () => clearTimeout(timer);
  }, [ready, canStart]);
  const disabled = !game || !!error || observer || !online || sending || (ready && (joined || !canStart));
  function buttonLabel() {
    if (observer) return "Watching";
    if (!online) return "…";
    if (phase !== "ready") return { wait: "Wait", purple: "Stop!", go: "Tap!" }[phase];
    if (joined) return "Ready!";
    if (over) return "Rematch";
    if (roomId) return "Ready";
    return game?.result ? "Next" : "Start";
  }
  const label = buttonLabel();
  useEffect(() => {
    document.title = rules.title + (remix ? " · Fern" : "");
  }, [rules.title, remix]);

  useEffect(() => {
    if (!sound || phase !== "go" || !audio.current) return;
    const ctx = audio.current;
    const note = ctx.createOscillator(),
      volume = ctx.createGain();
    note.connect(volume);
    volume.connect(ctx.destination);
    note.frequency.value = 880;
    volume.gain.setValueAtTime(0.09, ctx.currentTime);
    volume.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
    note.start();
    note.stop(ctx.currentTime + 0.19);
  }, [phase]);

  function press() {
    if (disabled || !game || waiting || dialog.current?.open) return;
    if (ready && sound && window.AudioContext) {
      audio.current ??= new AudioContext();
      void audio.current.resume();
    }
    setSending(true);
    void send(
      ready
        ? { action: "ready", turn: game.turn }
        : { action: "tap", turn: game.turn, signal: game.signal },
    ).finally(() => setSending(false));
  }

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.code !== "Space" ||
        dialog.current?.open ||
        (e.target instanceof HTMLElement && e.target.closest("button:not(.buzzer),input,select,a"))
      )
        return;
      e.preventDefault();
      if (!e.repeat) press();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  function show(edit: boolean) {
    setPanel(edit ? "remix" : "help");
    dialog.current?.showModal();
  }
  return (
    <main className="blip" data-phase={phase} data-waiting={waiting}>
      <Sky />
      <nav>
        {remix || invite ? (
          <a href={roomId ? "/?flash" : "/?apps"} className="fern">
            <Icon name="back" />
            {roomId ? "Practice" : "Fern"}
          </a>
        ) : (
          <span />
        )}
        <div>
          <button
            className="round"
            aria-label={sound ? "Mute sound" : "Enable sound"}
            onClick={() => setSound(!sound)}
          >
            <Icon name={sound ? "sound" : "mute"} />
          </button>
          <button className="round" aria-label="How to play" disabled={!ready} onClick={() => show(false)}>
            <Icon name="help" />
          </button>
          {(remix || invite) && (
            <button disabled={!ready} onClick={() => show(true)}>
              <Icon name="wand" />
              Remix
            </button>
          )}
        </div>
      </nav>
      <header>
        <h1 className={rules.title.length > 7 ? "long" : ""} data-title={rules.title}>
          {rules.title}
        </h1>
        <h2 aria-live="polite">
          {error
            ? "Let’s reconnect"
            : waiting
              ? "Scan to play"
              : !game
                ? "Warming up…"
                : !online
                  ? "Reconnecting…"
                  : message(game, seat, names)}
        </h2>
        {!waiting && game && (
          <p>
            {observer ? "Watching · " : roomId ? "Two players · " : ""}First to {rules.goal}
            {rules.decoys ? " · Purple costs 2" : ""}
            {temporary && " · Scores won’t save"}
          </p>
        )}
      </header>
      {error ? (
        <section className="issue">
          <p>{error}</p>
          <button className="ink" onClick={() => location.reload()}>
            Retry
          </button>
        </section>
      ) : waiting ? (
        <Invite />
      ) : (
        <section className="arena">
          {game && <Score game={game} seat={0} name={names[0]!} />}
          <button
            className="buzzer"
            type="button"
            aria-disabled={disabled}
            data-wide={label.length > 6}
            onPointerDown={(e) => {
              if (e.isPrimary && e.button === 0) press();
            }}
            onClick={(e) => {
              if (e.detail === 0) press();
            }}
          >
            <span className="collar">
              <span className="rim">
                <span className="cap">
                  <span>{label}</span>
                </span>
              </span>
            </span>
          </button>
          {game && <Score game={game} seat={1} name={names[1]!} />}
        </section>
      )}
      <footer>
        {local && invite && (
          <button className="ink" disabled={!ready} onClick={() => invite()}>
            <Icon name="people" />
            Play a friend
          </button>
        )}
        {last && <a href={"/?flash#" + last}>Return to last game</a>}
        {roomId && !waiting && !error && (
          <button disabled={!ready} onClick={() => show(false)}>
            <Icon name="people" />
            Room &amp; rules
          </button>
        )}
        {!waiting && !error && !observer && !last && (
          <small className="keyboard">
            Tap the button or press <kbd>Space</kbd>
          </small>
        )}
      </footer>
      <dialog ref={dialog} onClose={() => setPanel(null)} aria-labelledby="blip-panel">
        <button className="close" aria-label="Close" onClick={() => dialog.current?.close()}>
          ×
        </button>
        {panel === "remix" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const button = (e.nativeEvent as SubmitEvent).submitter;
              const create = button?.getAttribute("value") === "studio" || !invite ? remix : invite;
              create?.({
                title: String(data.get("title")).trim() || rules.title,
                goal: Number(data.get("goal")),
                decoys: data.has("decoys"),
              });
            }}
          >
            <h2 id="blip-panel">Make it yours</h2>
            <label>
              Game name
              <input name="title" defaultValue={rules.title} maxLength={18} required />
            </label>
            <label>
              Points to win
              <input name="goal" type="number" min="1" max="9" defaultValue={rules.goal} required />
            </label>
            <label className="option">
              <input type="checkbox" name="decoys" defaultChecked={rules.decoys} />
              Purple traps
            </label>
            <p>Sometimes the buzzer flashes purple. Tap it and lose two points.</p>
            {invite && (
              <button className="ink" value="room">
                <Icon name="people" />
                Open room
              </button>
            )}
            {remix && (
              <button className={invite ? "studio" : "ink"} value="studio">
                <Icon name="wand" />
                Edit in Studio
              </button>
            )}
            {remix && <small>Studio saves a private copy you or your assistant can edit.</small>}
          </form>
        ) : (
          <>
            <h2 id="blip-panel">How to play</h2>
            <p>
              {roomId ? "Both players tap Ready." : "Press Start to race Pip."} Wait for green, then tap as
              fast as you can. Tap early and your opponent scores.
            </p>
            {rules.decoys && <p>Purple is a trap. Tap it and lose two points.</p>}
            <p>
              First to {rules.goal} wins.{" "}
              {roomId
                ? "The room counts the first tap it receives. Connection speed affects close races. Reopen this link in the same browser to return."
                : invite
                  ? "Practice runs in this browser. Choose Play a friend to start a shared game."
                  : "Practice runs in this browser. Download the project to host your own rooms."}
            </p>
            {roomId && panel === "help" && <Invite />}
            {!roomId && (
              <button className="ink" onClick={() => dialog.current?.close()}>
                Got it
              </button>
            )}
          </>
        )}
      </dialog>
    </main>
  );
}
