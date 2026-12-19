import "@fontsource-variable/dm-sans/index.css";
import "../starter/arcade/src/style.css";
import "./menu.css";
import { createRoot } from "react-dom/client";
import { useRef, useState } from "react";
import { config } from "../starter/arcade/server/config";
import { Play } from "../starter/arcade/src/Play";
import { validCourse, type Course } from "../starter/arcade/src/course";
import { projects, rename, titleFor } from "../src/projects";
import { fromLink, linkFor } from "./course-link";

if (!validCourse(config)) throw Error("Invalid course");
const tracks: Course[] = [
  config,
  {
    title: "Sunset Loop",
    world: "sky",
    paint: "#ffbd12",
    bpm: 102,
    tip: "Thread the canyon. Sweep left, then trace the same curve to the right.",
    rows: [
      "..*..",
      ".*...",
      "*.X..",
      "*..X.",
      ".*.X.",
      "X.*..",
      ".X.*.",
      "..*.X",
      ".*..+",
      "..*.X",
      "X..*.",
      "..X.*",
      "..X.*",
      "...*X",
      ".X*..",
      "X*...",
      "..*X.",
      "+..*.",
      "..*..",
      ".*X..",
      "*.X..",
      "X*...",
      "..*.X",
      "...*.",
      "..*..",
      ".*..X",
      "..*..",
      "..*..",
    ],
  },
  {
    title: "Nova Rush",
    world: "space",
    paint: "#77ffcb",
    bpm: 118,
    tip: "Dodge the red mines. Catch a green cross to repair your shuttle.",
    rows: [
      "..*..",
      "...*.",
      "X...*",
      "..X*.",
      "..*.X",
      ".*X..",
      "*.XX.",
      ".*X..",
      "..*.X",
      "X..*.",
      "..X.*",
      "X..*.",
      ".X*.X",
      "+*.X.",
      "*.X..",
      ".*..X",
      "..*X.",
      "X*...",
      "*.X..",
      ".*X.X",
      "..*.X",
      "X..*.",
      "X...*",
      "X..*.",
      "..*X+",
      ".*.X.",
      "*.X..",
      ".*X..",
      "..*.X",
      "X..*.",
      "..X.*",
      "X..*.",
      "..*..",
      ".*X..",
      "..*..",
      "..*..",
    ],
  },
];
const link = fromLink(location.hash);
const worldName = { sea: "Speedboat", sky: "Biplane", space: "Shuttle" };
const swatches = ["#ff4326", "#ffbd12", "#77ffcb", "#45bcff", "#fa65ce", "#ffffff"];

function Arcade() {
  const [course, setCourse] = useState(link?.course ?? tracks[0]!);
  const [library, setLibrary] = useState<string[]>([]);
  const [message, setMessage] = useState(
    location.hash && !link ? "Incomplete link. Try a course below." : "",
  );
  const modal = useRef<HTMLDialogElement>(null);
  const [panel, setPanel] = useState<"Garage" | "Challenge a friend" | "Make your own">("Garage");
  const [invite, setInvite] = useState("");
  const [copied, setCopied] = useState(false);
  const endpoint =
    import.meta.env.VITE_ARCADE === "1" && link?.course === course ? link.endpoint : undefined;
  function open(next: typeof panel) {
    setMessage("");
    setPanel(next);
    if (next === "Garage")
      void projects()
        .then((list) => setLibrary(list.filter((id) => id.startsWith("arcade-"))))
        .catch(() => setMessage("Browser storage unavailable."));
    if (next === "Challenge a friend") {
      setCopied(false);
      setInvite(endpoint ? location.href : linkFor(course, true));
    }
    modal.current?.showModal();
  }
  function select(next: Course) {
    history.replaceState(null, "", "/?arcade");
    setCourse(next);
    setMessage("");
  }
  return (
    <>
      <Play key={JSON.stringify([course, endpoint])} course={course} endpoint={endpoint}>
        <button onClick={() => open("Make your own")}>Make your own</button>
        {import.meta.env.VITE_ARCADE === "1" && (
          <button
            className="invite"
            onClick={() => open("Challenge a friend")}
            aria-label="Challenge a friend"
            title="Challenge a friend"
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="5" cy="12" r="3" />
              <circle cx="18" cy="5" r="3" />
              <circle cx="18" cy="19" r="3" />
              <path d="m8 11 7-4M8 13l7 4" />
            </svg>
          </button>
        )}
      </Play>
      <header>
        <a href="/?arcade">
          <i />
          Fern <em>Arcade</em>
        </a>
        <button onClick={() => open("Garage")}>My garage</button>
      </header>
      <nav aria-label="Courses">
        {tracks.map((track, i) => (
          <button key={track.world} aria-pressed={course === track} onClick={() => select(track)}>
            <b>0{i + 1}</b>
            <span>
              {worldName[track.world]}
              <strong>{track.title}</strong>
            </span>
          </button>
        ))}
      </nav>
      {message && !modal.current?.open && <aside>{message}</aside>}
      <dialog ref={modal} aria-labelledby="panel" onClose={() => setMessage("")}>
        <button className="close" aria-label="Close" onClick={() => modal.current?.close()}>
          ×
        </button>
        <h2 id="panel">{panel}</h2>
        {panel === "Make your own" && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const next = {
                ...course,
                title: String(data.get("title")).trim(),
                paint: String(data.get("paint")),
                bpm: Number(data.get("bpm")),
              };
              if (!validCourse(next)) return setMessage("Choose a name with at least two characters.");
              const id = "arcade-" + crypto.randomUUID().replaceAll("-", "").slice(0, 12);
              try {
                sessionStorage.setItem("fern:setup:" + id, JSON.stringify(next));
                rename(id, next.title);
                location.assign("/?project=" + id);
              } catch {
                setMessage("Allow browser storage to save a game.");
              }
            }}
          >
            <label>
              Game name
              <input name="title" minLength={2} maxLength={26} defaultValue={course.title} required />
            </label>
            <fieldset>
              <legend>Paint</legend>
              {Array.from(new Set([...swatches, course.paint])).map((color) => (
                <input
                  key={color}
                  type="radio"
                  name="paint"
                  aria-label={color}
                  value={color}
                  defaultChecked={color === course.paint}
                  style={{ background: color }}
                />
              ))}
            </fieldset>
            <label>
              Pace
              <select name="bpm" defaultValue={course.bpm}>
                {[...new Set([76, course.bpm, 96, 120])]
                  .sort((a, b) => a - b)
                  .map((n) => (
                    <option key={n} value={n}>
                      {n < 90 ? "Cruise" : n < 110 ? "Race" : "Blitz"} · {n} beats/min
                    </option>
                  ))}
              </select>
            </label>
            <p>
              Save a playable copy in this browser. Use Customize to change the track with your assistant.
            </p>
            <button className="go">Build my game</button>
          </form>
        )}
        {panel === "Garage" &&
          (library.length ? (
            library.map((id) => (
              <a key={id} href={"/?project=" + id}>
                {titleFor(id)} ↗
              </a>
            ))
          ) : (
            <>
              <p>Your games live in this browser. Start with {course.title}.</p>
              <button className="go" onClick={() => open("Make your own")}>
                Make your own
              </button>
            </>
          ))}
        {panel === "Challenge a friend" && (
          <>
            <p>
              Anyone with this link can play. Finish a run to share the best score and a replay of your
              moves. Race the ghost on your next run.
            </p>
            <input value={invite} readOnly aria-label="Challenge link" onFocus={(e) => e.target.select()} />
            <button
              className="go"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(invite);
                  setCopied(true);
                } catch {
                  setMessage("Select and copy the link above.");
                }
              }}
            >
              {copied ? "Copied" : "Copy link"}
            </button>
            {!endpoint && <button onClick={() => location.assign(invite)}>Join challenge</button>}
          </>
        )}
        {message && <p role="alert">{message}</p>}
      </dialog>
    </>
  );
}
document.title = "Fern Arcade";
const root = document.createElement("main");
document.body.replaceChildren(root);
window.addEventListener("hashchange", () => location.reload());
createRoot(root).render(<Arcade />);
