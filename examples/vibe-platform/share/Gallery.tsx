import { useState } from "react";
import { AppView } from "./AppView";
import { Brand, Icon } from "./icons";
import { Staff, TeamGrid, Inbox } from "./Team";
import { coverage, type CoverageAction, type Pending } from "./coverage";
import { randomKey, type App, type Reply, type Schedule } from "./model";
import { advance, exampleWeek, iso, localDay, monday } from "./schedule";
import { Dialog } from "./Dialogs";
import { drafts, load, save, storageError } from "./live";

import "./gallery.css";

const templates = [
  {
    name: "Staff schedule",
    icon: "calendar",
    note: "Try requesting a shift as Leo, then approve it as the manager.",
    app: { kind: "week", title: "Bar Alba", shifts: [] },
  },
  {
    name: "Pickup game",
    icon: "people",
    note: "Join the waitlist, then see what happens when a player cancels.",
    app: {
      kind: "signup",
      title: "Bellevue soccer",
      when: "Wednesdays at 6 pm",
      where: "Downtown Park",
      max: 4,
      cover: "field",
    },
  },
  {
    name: "Event invitation",
    icon: "mail",
    note: "Invite guests with a link and keep their replies private.",
    app: {
      kind: "invite",
      title: "Supper club",
      when: "Friday at 7 pm",
      where: "The courtyard",
      cover: "night",
    },
  },
] as const;

function ScheduleExample({ title }: { title: string }) {
  const [manager, showManager] = useState(false);
  const [start] = useState(() => monday(iso(new Date())));
  const [week, setWeek] = useState<{ app: Schedule; requests: Pending[] }>(() => ({
    app: { kind: "week", title, shifts: exampleWeek(start) },
    requests: [],
  }));
  const { app, requests } = week;
  const { shifts } = app;
  const dates = Array.from({ length: 5 }, (_, i) => advance(start, i + 2));
  const period = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).formatRange(
    localDay(dates[0]!),
    localDay(dates[4]!),
  );
  function act(cmd: CoverageAction) {
    const next = coverage(app, requests, cmd, "leo");
    if (typeof next !== "string") {
      setWeek(next);
      showManager(cmd.action === "request");
    }
  }
  const open = shifts.some((s) => s.open);
  const brand = (
    <div className="alba">
      <i aria-hidden="true" />
      {title}
    </div>
  );
  return (
    <div className="duet" data-role={manager ? "manager" : "staff"}>
      <div className="role-switch" role="group" aria-label="Try each role">
        <button aria-pressed={!manager} onClick={() => showManager(false)}>
          <Icon name="phone" /> Staff · Leo
        </button>
        <button aria-pressed={manager} onClick={() => showManager(true)}>
          <Icon name="monitor" /> Manager{requests.length ? " (1)" : ""}
        </button>
      </div>
      <div className="scene manager-scene">
        <div className="audience">
          <Icon name="monitor" />
          Manager
        </div>
        <section className="paper">
          <div className="row mast">
            {brand}
            <b>{period}</b>
          </div>
          <div className="service">
            <h2>Dinner service</h2>
            <TeamGrid shifts={shifts} dates={dates} />
            {requests.length ? (
              <Inbox
                shifts={shifts}
                requests={requests}
                decide={(action, id) => act({ action, id, edition: 1 })}
              />
            ) : (
              <div className={"offer row " + (open ? "" : "covered")} role="status">
                <div>
                  <strong>{open ? "Friday needs a server" : "Friday covered by Leo"}</strong>
                  <small>{open ? "5–10 pm · Open for requests" : "5–10 pm · Added to Leo’s week"}</small>
                </div>
                {!open && <Icon name="check" />}
              </div>
            )}
          </div>
        </section>
      </div>
      <div className="scene">
        <div className="audience">
          <Icon name="phone" />
          Staff · Leo
        </div>
        <section className="paper">
          <div className="row mast">{brand}</div>
          <Staff
            shifts={shifts}
            name="Leo"
            requests={requests}
            request={(slot) => act({ action: "request", slot, name: "Leo", edition: 1 })}
            withdraw={(id) => act({ action: "withdraw", id, edition: 1 })}
          />
        </section>
      </div>
    </div>
  );
}

function GuestExample({ app }: { app: Exclude<App, Schedule> }) {
  const [players, setPlayers] = useState(["Inez", "Leo", "Noor", "Ari"]);
  const [reply, answer] = useState<Reply["answer"]>();
  const mine = players.indexOf("You");
  return (
    <>
      <AppView
        app={app}
        replies={
          app.kind === "signup"
            ? players.map((name) => ({ name }))
            : reply
              ? [{ name: "You", answer: reply }]
              : []
        }
        mine={mine}
        respond={(choice) => {
          if (choice) answer(choice);
          else setPlayers(mine === -1 ? [...players, "You"] : players.filter((n) => n !== "You"));
        }}
      />
      {app.kind === "signup" && players.includes("Inez") && (
        <button className="btn light simulate" onClick={() => setPlayers(players.filter((p) => p !== "Inez"))}>
          Simulate Inez cancelling
        </button>
      )}
      {app.kind === "invite" && (
        <p className="demo-reply" role="status">
          Host’s guest list · {reply ? "You — " + reply : "No replies yet"}
        </p>
      )}
    </>
  );
}

export function Home() {
  const [selected, select] = useState(0);
  const [round, restart] = useState(0);
  const [error, setError] = useState("");
  const [library, showLibrary] = useState(location.hash === "#apps");
  const { name, note, app } = templates[selected]!;
  const [saved] = useState(() => {
    try {
      return drafts().flatMap((id) => {
        const d = load(id);
        return d ? [{ id, title: d.app.title }] : [];
      });
    } catch {
      return [];
    }
  });
  function create() {
    const id = randomKey();
    try {
      save(id, {
        owner: randomKey(),
        app: app.kind === "week" ? { ...app, shifts: [] } : app,
        example: app.kind === "week",
      });
      location.hash = "draft/" + id;
    } catch {
      setError(storageError);
    }
  }
  return (
    <div className="gallery">
      <header className="gallery-top">
        <Brand />
        <nav aria-label="Blueprints">
          {templates.map((t, i) => (
            <button key={t.name} aria-pressed={i === selected} onClick={() => select(i)}>
              <Icon name={t.icon} />
              {t.name}
            </button>
          ))}
        </nav>
        <button className="library flex" onClick={() => showLibrary(true)}>
          <Icon name="grid" />
          My apps{saved.length ? " · " + saved.length : ""}
        </button>
      </header>
      <div className="showcase">
        <div className="show-head row wrap">
          <div>
            <h1>{name}</h1>
            <p>{note}</p>
          </div>
          <button className="btn green" onClick={create}>
            Make my own <Icon name="right" />
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className={"demo " + app.kind + "-demo"} key={round + "-" + app.kind}>
          {app.kind === "week" ? <ScheduleExample title={app.title} /> : <GuestExample app={app} />}
        </div>
        <div className="sandbox-note flex">
          <span>Try it here. Nothing is shared.</span>
          <button className="flex" onClick={() => restart(round + 1)}>
            <Icon name="reset" />
            Reset example
          </button>
        </div>
      </div>
      {library && (
        <Dialog
          title="My apps"
          close={() => {
            showLibrary(false);
            if (location.hash === "#apps") history.replaceState(null, "", location.pathname);
          }}
        >
          <p>
            {saved.length
              ? "Your drafts and shared apps on this browser."
              : "Choose an example and select Make my own to save your first app here."}
          </p>
          {saved.map((d) => (
            <a className="library-item row" key={d.id} href={"#draft/" + d.id}>
              {d.title}
              <Icon name="right" />
            </a>
          ))}
        </Dialog>
      )}
    </div>
  );
}
