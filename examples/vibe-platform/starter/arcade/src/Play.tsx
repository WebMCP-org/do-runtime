import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Course } from "./course";
import { race, startFrame } from "./race";

type Best = { score: number; path: string; layout: string };
type Props = { course: Course; endpoint?: string; children?: ReactNode };

export function Play({ course, endpoint, children }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const driver = useRef<ReturnType<typeof race> | null>(null);
  const [frame, setFrame] = useState(() => startFrame(course));
  const [sound, setSound] = useState(false);
  const [best, setBest] = useState<Best>();
  const [error, setError] = useState("");
  const [failed, setFailed] = useState(false);
  const shared = endpoint?.startsWith("/api/cup/");
  useEffect(() => {
    let socket: WebSocket | undefined,
      retry: number | undefined,
      closed = false;
    const layout = course.bpm + "/" + course.rows.join("");
    let retryMs = 1500;
    function record(data: Best) {
      if (closed || data.layout !== layout) return;
      setBest((prev) => (prev && prev.score > data.score ? prev : data));
    }
    async function sync(path?: string) {
      if (!endpoint) return;
      try {
        const response = await fetch(
          endpoint,
          path ? { method: "POST", body: JSON.stringify({ course, path }) } : {},
        );
        if (!response.ok) throw Error();
        record(await response.json());
        if (!closed) setError("");
      } catch {
        if (!closed) setError("Scoreboard unavailable. You can still play.");
      }
    }
    function connect() {
      socket = new WebSocket(endpoint!);
      socket.onopen = () => {
        retryMs = 1500;
      };
      socket.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === "cf_agent_state") record(msg.state);
      };
      socket.onclose = () => {
        if (closed) return;
        retry = window.setTimeout(connect, retryMs);
        retryMs = Math.min(30000, retryMs * 2);
      };
    }
    try {
      driver.current = race(canvas.current!, course, (next) => {
        setFrame(next);
        if (next.done && next.hearts) void sync(next.path);
      });
    } catch (e) {
      setFailed(true);
      console.warn(e);
      return;
    }
    void sync();
    if (shared) connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      socket?.close();
      driver.current?.close();
    };
  }, [course, endpoint, shared]);
  const play = () => {
    driver.current?.ghost(best?.path ?? "");
    driver.current?.play();
  };
  const menu = frame.status === "menu";
  return (
    <div className="race" data-world={course.world} data-phase={frame.status}>
      <canvas ref={canvas} tabIndex={-1} aria-label="3D race course" />
      {failed ? (
        <div className="results">
          <h2>3D is unavailable</h2>
          <p>Try a browser with WebGL 2 and graphics acceleration enabled.</p>
        </div>
      ) : (
        <>
          {menu && (
            <div className="intro">
              <small>
                {shared
                  ? "Friend challenge"
                  : course.world === "sea"
                    ? "Offshore sprint"
                    : course.world === "sky"
                      ? "Canyon rally"
                      : "Orbital run"}{" "}
                · {course.rows.length} gates
              </small>
              <h1 className={course.title.length > 14 ? "long" : ""}>{course.title}</h1>
              <p>{course.tip}</p>
              <div className="actions">
                <button className="go" onClick={play}>
                  ▶ &nbsp;Play
                </button>
                {children}
              </div>
              <div className="hint">Use ← → or tap the arrows. One lane per beat.</div>
            </div>
          )}
          {frame.status === "racing" && (
            <>
              <div className="hud">
                <strong key={frame.score}>★ {frame.score}</strong>
                <span>{"♥".repeat(frame.hearts)}</span>
                <button onClick={() => driver.current?.pause()} aria-label="Pause">
                  Ⅱ
                </button>
              </div>
              <progress value={frame.path.length} max={course.rows.length} aria-label="Course progress" />
              {frame.count > 0 && <output key={frame.count}>{frame.count}</output>}
              <div className="steer">
                <button aria-label="Steer left" onClick={() => driver.current?.steer(-1)}>
                  ‹
                </button>
                <button aria-label="Steer right" onClick={() => driver.current?.steer(1)}>
                  ›
                </button>
              </div>
              {frame.combo >= 3 && (
                <div className="combo" key={frame.path.length}>
                  {frame.combo} in a row!
                </div>
              )}
              <div className="lanes" aria-hidden="true">
                {[0, 1, 2, 3, 4].map((n) => (
                  <i key={n} aria-current={frame.target === n}>
                    {course.rows[frame.path.length]?.[n] === "*" ? "★" : ""}
                  </i>
                ))}
              </div>
            </>
          )}
          {frame.status === "paused" && (
            <div className="results">
              <h2>Paused</h2>
              <button className="go" onClick={() => driver.current?.pause()}>
                Resume
              </button>
              <button onClick={() => driver.current?.menu()}>Leave race</button>
            </div>
          )}
          {frame.done && (
            <div className="results" role="status">
              <small>{frame.hearts ? "Finish line" : "Out of hearts"}</small>
              <h2>{frame.score} pts</h2>
              <p>
                {frame.stars} of {course.rows.length} stars
              </p>
              <p>{error || (best && `Best · ${best.score} pts`)}</p>
              <button className="go" onClick={play}>
                Race again
              </button>
              <button onClick={() => driver.current?.menu()}>Back</button>
            </div>
          )}
          {!failed && (
            <button
              className="sound"
              aria-label="Sound"
              aria-pressed={sound}
              onClick={() => {
                driver.current?.audio(!sound);
                setSound(!sound);
              }}
            >
              Sound {sound ? "on" : "off"}
            </button>
          )}
          {menu && (
            <div className="record" aria-live="polite">
              {error ||
                (best
                  ? `${shared ? "Room" : "Course"} best · ${best.score} pts`
                  : shared
                    ? "Set the first score"
                    : "")}
            </div>
          )}
        </>
      )}
    </div>
  );
}
