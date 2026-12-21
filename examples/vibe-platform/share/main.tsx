import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Home } from "./Gallery";
import { Inbox, StaffWeek } from "./Team";
import { ImportShifts } from "./ImportShifts";
import { AppView, descriptions } from "./AppView";
import { Details, Dialog, Field, field, Share, ShiftForm, type Appointment } from "./Dialogs";
import { iso, openingDate, localDay, range } from "./schedule";
import { Brand, Icon } from "./icons";
import { load, prefix, save, storageError, useLive, type Draft } from "./live";
import { maxShifts, type App, type Reply, type Shift } from "./model";
import { DraftTools } from "./WebMCP/DraftTools";

function Message({ title, note }: { title: string; note: string }) {
  return (
    <div className="manage message">
      <Brand />
      <h1>{title}</h1>
      <p>{note}</p>
    </div>
  );
}

function Guest({ id, access }: { id: string; access: string }) {
  const live = useLive(id, access, true, true);
  const { view, busy } = live;
  const [choice, setChoice] = useState<
    Reply["answer"] | "join" | { slot: number; shift: Shift; edition: number }
  >();
  const [staffName, setStaffName] = useState(() => {
    try {
      return localStorage.getItem("fern.name." + id) ?? "";
    } catch {
      return "";
    }
  });
  const [cursor, move] = useState<string>();
  useEffect(() => {
    document.title = !live.closed && view ? view.app.title + " · Fern" : "Fern";
  }, [view, live.closed]);
  if (live.closed)
    return (
      <Message title="This link is no longer available" note="Ask the person who shared it for a new link." />
    );
  if (!view) return <Message title="Opening app…" note="Check your connection if this takes a while." />;
  const { app, replies, edition } = view;
  const date = cursor ?? (app.kind === "week" ? openingDate(app.shifts) : iso(new Date()));
  const close = () => {
    setChoice(undefined);
    live.clear();
  };
  const mine = view.mine ?? -1;
  function respond(answer?: Reply["answer"]) {
    if (mine >= 0) void live.change({ action: "leave", edition });
    else if (answer && replies[0]) void live.change({ action: "rsvp", name: replies[0].name, answer, edition });
    else setChoice(answer ?? "join");
  }
  return (
    <>
      <header className="top row">
        <Brand />
        <span className="badge">
          <Icon name="live" />
          {live.online ? "Live" : "Reconnecting…"}
        </span>
      </header>
      <div className={"manage " + app.kind + "-page"}>
        {app.kind === "week" && (
          <StaffWeek
            title={app.title}
            date={date}
            name={staffName}
            shifts={app.shifts}
            requests={view.requests ?? []}
            busy={busy}
            request={(slot) => setChoice({ slot, edition, shift: app.shifts[slot]! })}
            withdraw={(id) => void live.change({ action: "withdraw", id, edition })}
          />
        )}
        <AppView
          app={app}
          replies={replies}
          mine={mine}
          cursor={date}
          move={move}
          respond={respond}
          busy={busy}
        />
        {!choice && live.error && <p role="alert">{live.error}</p>}
      </div>
      {choice && (
        <Dialog
          title={
            typeof choice === "object"
              ? "Request a shift"
              : choice === "join"
                ? "Join the roster"
                : "Your RSVP · " + choice
          }
          close={close}
        >
          <p>
            {typeof choice === "object" ? (
              <>
                <strong>
                  {localDay(choice.shift.date).toLocaleDateString("en-US", { dateStyle: "medium" })} ·{" "}
                  {range(choice.shift)}
                </strong>
                <br />
                Only the organizer sees your request. Once approved, your name appears on the team schedule.
              </>
            ) : choice === "join" ? (
              "Everyone with the link can see your name."
            ) : (
              "Only the host will see your reply."
            )}{" "}
            Use this browser to change it later.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const name = field(new FormData(e.currentTarget), "name");
              const result = await live.change(
                typeof choice === "object"
                  ? { action: "request", slot: choice.slot, name, edition: choice.edition }
                  : choice === "join"
                    ? { action: "join", name, edition }
                    : { action: "rsvp", name, answer: choice, edition },
              );
              if (result) {
                if (typeof choice === "object") {
                  setStaffName(name);
                  try {
                    localStorage.setItem("fern.name." + id, name);
                  } catch {
                    /* The request is already saved. */
                  }
                }
                close();
              }
            }}
          >
            <Field name="name" label="Your name" max={32} value={typeof choice === "object" ? staffName : ""} />
            <button className="btn green" disabled={busy}>
              {typeof choice === "object" ? "Send request" : choice === "join" ? "Join" : "Send RSVP"}
            </button>
          </form>
          {live.error && <p role="alert">{live.error}</p>}
        </Dialog>
      )}
    </>
  );
}

function Editor({ id, initial }: { id: string; initial: Draft }) {
  const [draft, setDraft] = useState(initial);
  const [cursor, move] = useState(() =>
    initial.app.kind === "week" ? openingDate(initial.app.shifts) : iso(new Date()),
  );
  const [review, setReview] = useState<number>();
  const [panel, setPanel] = useState<"share" | "assistant" | "edit" | "import" | Appointment>();
  const [error, setError] = useState("");
  const live = useLive(id, draft.owner, false, !!draft.started);
  const { view, busy } = live;
  // A second creator tab must not overwrite a newer draft or forget that it went live.
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== prefix + id || !event.newValue) return;
      const latest = load(id);
      if (latest) {
        setDraft(latest);
        setPanel(undefined);
        setReview(undefined);
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [id]);
  // A live assignment can outlast the tab that approved it. Until a private
  // edit starts, use the published schedule as the source of truth.
  const app = draft.synced && view?.app.kind === "week" ? view.app : draft.app;
  const editing = review === undefined;
  const close = () => {
    setPanel(undefined);
    setError("");
    live.clear();
  };
  const update = useCallback(
    (value: App) => {
      // Renaming a calendar keeps the example visible until the first schedule change.
      const next = { ...draft, synced: false, app: value, example: panel === "edit" && !!draft.example };
      if (value.kind === "week" && panel === "assistant") move(openingDate(value.shifts));
      try {
        save(id, next);
        setDraft(next);
        setError("");
        if (panel !== "assistant") setPanel(undefined);
      } catch {
        setError(storageError);
        if (panel === "assistant") throw new Error(storageError);
      }
    },
    [draft, id, panel],
  );
  useEffect(() => {
    document.title = app.title + " · Fern";
  }, [app.title]);

  if (draft.synced && draft.app.kind === "week" && !view && !live.closed)
    return <Message title="Opening schedule…" note="Connecting to your latest published week." />;
  async function approve() {
    if (review === undefined) return;
    // Keep the key recoverable across reloads even if the response is lost.
    const next = { ...draft, started: true };
    try {
      save(id, next);
    } catch {
      return setError(storageError);
    }
    const result = await live.change({ action: "publish", app, edition: review });
    if (result) {
      const published = { ...next, app: result.app, synced: true };
      setDraft(published);
      try {
        save(id, published);
      } catch {
        setError(storageError);
      }
      setReview(undefined);
      setPanel("share");
    }
  }
  const empty = app.kind === "week" && !app.shifts.length;
  const warning = error || live.error;
  const reviewLabel = view?.link ? "Review changes" : "Review & publish";
  function guidance() {
    if (!editing)
      return (
        <>
          <b>What guests will see</b> · {descriptions[app.kind]}
        </>
      );
    if (draft.started && !live.online && !live.closed) return "Connecting to the published app…";
    if (view?.requests?.length && draft.synced)
      return "Approving a request immediately updates the shared schedule.";
    if (view?.link) return "Your changes stay private until you approve an update.";
    if (empty)
      return draft.example
        ? "Use the example or add your own shifts. You’ll review them before sharing."
        : "Add a shift to start your schedule.";
    return "Make this yours. Edit the details here or use your own assistant.";
  }
  return (
    <>
      <header className="top row">
        <div className="flex">
          <Brand />
          <span className="sep" />
          <span className="badge">
            <Icon name={editing ? "lock" : "people"} />
            {editing ? "Private draft" : "Guest preview"}
          </span>
        </div>
        <div className="flex">
          {editing ? (
            <>
              {view && (
                <button className="btn light" onClick={() => setPanel("share")}>
                  <Icon name="link" />
                  {view.link ? "Share" : "Sharing off"}
                </button>
              )}
              <button className="btn light" onClick={() => setPanel("assistant")}>
                Use my assistant
              </button>
              <button
                className="btn green"
                disabled={empty || (draft.started && !view && !live.closed)}
                onClick={() => {
                  if (app.kind === "week") move(openingDate(app.shifts));
                  setReview(view?.edition ?? 0);
                  live.clear();
                }}
              >
                {reviewLabel} <Icon name="right" />
              </button>
            </>
          ) : (
            <>
              <button
                className="btn light"
                disabled={busy}
                onClick={() => {
                  setReview(undefined);
                  live.clear();
                }}
              >
                <Icon name="left" />
                Edit draft
              </button>
              <button className="btn green" disabled={busy} onClick={approve}>
                <Icon name="check" />
                {busy ? "Publishing…" : view?.link ? "Approve update" : "Approve & publish"}
              </button>
            </>
          )}
        </div>
      </header>
      <div className={"manage " + app.kind + "-page"}>
        <p className="welcome flex">
          <Icon name={editing ? "check" : "info"} />
          <span>{guidance()}</span>
        </p>
        {!panel && warning && <p role="alert">{warning}</p>}
        {editing &&
          view?.app.kind === "week" &&
          !!view.requests?.length &&
          (draft.synced ? (
            <Inbox
              shifts={view.app.shifts}
              requests={view.requests}
              busy={busy}
              decide={(action, id) => void live.change({ action, id, edition: view.edition })}
            />
          ) : (
            <p className="pending-note">
              You have pending requests. Publish your schedule changes to review them. Changing an open shift
              clears its requests.
            </p>
          ))}
        {!editing && app.kind === "week" && (
          <StaffWeek title={app.title} date={cursor} shifts={app.shifts} name="" requests={[]} />
        )}
        <AppView
          key={editing ? "editor" : "review"}
          app={app}
          cursor={cursor}
          move={move}
          replies={app.kind === "signup" ? (view?.replies ?? []) : []}
          {...(editing &&
            !busy && {
              edit: () => setPanel("edit"),
              shift: (date: string, old?: Appointment["old"], time?: string) => setPanel({ date, old, time }),
            })}
          samples={editing && empty && !!draft.example}
          {...(editing &&
            !busy &&
            app.kind === "week" && {
              setShifts: (shifts: Shift[]) => update({ ...app, shifts }),
              paste: () => setPanel("import"),
            })}
        />
        {editing && view && app.kind === "invite" && (
          <section className="responses">
            <div className="row">
              <h2>Replies · {view.replies.length}</h2>
              <span className="badge">
                <Icon name="lock" />
                Only you
              </span>
            </div>
            {view.replies.map(({ name, answer }, i) => (
              <div className="person flex" key={i}>
                {name}
                <span>{answer}</span>
              </div>
            ))}
          </section>
        )}
        <p className="helper">
          <Icon name={editing ? "lock" : "info"} />
          {editing
            ? "Draft saved in this browser"
            : "Anyone can forward the link. Leave out sensitive details."}
        </p>
      </div>
      {panel && (
        <Dialog
          title={
            panel === "share"
              ? "Share your app"
              : panel === "assistant"
                ? "Use your own assistant"
                : panel === "import"
                  ? "Paste shifts"
                  : panel === "edit"
                    ? "Edit details"
                    : panel.old
                      ? "Edit shift"
                      : "Add a shift"
          }
          close={close}
        >
          {panel === "share" && view && (
            <Share
              key={view.edition}
              view={view}
              id={id}
              busy={busy}
              change={async (action) => !!(await live.change({ action, edition: view.edition }))}
            />
          )}
          {panel === "assistant" && <DraftTools app={app} save={update} />}
          {panel === "import" && app.kind === "week" && (
            <ImportShifts
              remaining={maxShifts - app.shifts.length}
              add={(rows) => {
                move(openingDate(rows));
                update({
                  ...app,
                  shifts: app.shifts.concat(rows).sort((a, b) => a.date.localeCompare(b.date)),
                });
              }}
            />
          )}
          {panel === "edit" && <Details app={app} update={update} />}
          {typeof panel === "object" && app.kind === "week" && (
            <ShiftForm
              slot={panel}
              update={(value) => {
                if (panel.old && !app.shifts.includes(panel.old))
                  return setError("The schedule changed. Close this window and try again.");
                const shifts = app.shifts.filter((s) => s !== panel.old);
                if (value) {
                  if (shifts.length >= maxShifts)
                    return setError(`A calendar holds up to ${maxShifts} shifts.`);
                  shifts.push(value);
                  move(value.date);
                }
                update({ ...app, shifts: shifts.sort((a, b) => a.date.localeCompare(b.date)) });
              }}
            />
          )}
          {warning && <p role="alert">{warning}</p>}
        </Dialog>
      )}
    </>
  );
}

const root = createRoot(document.getElementById("root")!);
function route() {
  document.title = "Fern · Make a live app for your group";
  const guest = /^#s\/([a-f0-9]{32})\/([a-f0-9]{32})$/.exec(location.hash);
  const id = /^#draft\/([a-f0-9]{32})$/.exec(location.hash)?.[1];
  if (guest) root.render(<Guest key={location.hash} id={guest[1]!} access={guest[2]!} />);
  else if (id) {
    let draft;
    try {
      draft = load(id);
    } catch {
      /* Storage may be unavailable. */
    }
    root.render(
      draft ? (
        <Editor key={id} initial={draft} id={id} />
      ) : (
        <Message title="Draft unavailable" note="Open this draft in the browser where you created it." />
      ),
    );
  } else root.render(<Home />);
  if (location.hash !== "#apps") window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
route();
