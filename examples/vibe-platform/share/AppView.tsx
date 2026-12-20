import { Icon } from "./icons";
import { answers, type App, type Reply, type Shift } from "./model";
import { Calendar } from "./Calendar";
import { iso } from "./schedule";

export const descriptions = {
  signup: "Anyone with the link can see the roster and join the game or waitlist.",
  week: "Anyone with the link can see every shift. Only you can edit the schedule.",
  invite: "Anyone with the link can RSVP. Only you can see the full guest list.",
};
export const blueprints: { name: string; app: App; features: string[] }[] = [
  {
    name: "Group signup",
    app: {
      kind: "signup",
      title: "Bellevue soccer",
      when: "Wednesdays at 6 pm",
      where: "Downtown Park",
      max: 4,
    },
    features: ["See who’s playing in real time", "Set a player limit", "Auto-fill cancelled spots"],
  },
  {
    name: "Team calendar",
    app: { kind: "week", title: "Team shifts", shifts: [] },
    features: [
      "Week, month and agenda views",
      "Filter shifts by team member",
      "Approve updates before sharing",
    ],
  },
  {
    name: "Event invitation",
    app: { kind: "invite", title: "Sunday lunch", when: "Sunday at 12 pm", where: "The garden" },
    features: ["Track replies as they come in", "Set the time and place", "Let guests change their RSVP"],
  },
];

const players = ["Nina Shah", "Sam Brooks", "Lee Kim", "Jon Rossi", "Maya Hill"].map((name) => ({ name }));

interface Props {
  app: App;
  samples?: boolean;
  replies?: Reply[];
  mine?: number;
  edit?: () => void;
  shift?: (date: string, shift?: Shift, time?: string) => void;
  setShifts?: (shifts: Shift[]) => void;
  cursor?: string;
  move?: (date: string) => void;
  respond?: (answer?: Reply["answer"]) => void;
  busy?: boolean;
}

export function AppView({
  app,
  samples,
  replies = [],
  mine = -1,
  edit,
  shift,
  cursor = iso(new Date()),
  move = () => {},
  setShifts,
  respond,
  busy,
}: Props) {
  const title = edit ? (
    <button className="editTitle" onClick={edit}>
      {app.title}
      <Icon name="edit" />
    </button>
  ) : (
    app.title
  );
  if (app.kind === "week")
    return (
      <Calendar
        title={title}
        shifts={app.shifts}
        cursor={cursor}
        move={move}
        edit={shift}
        setShifts={setShifts}
        sample={!!samples}
      />
    );
  const lead = (
    <div className="lead">
      <div className="info">
        {app.kind === "invite" && <span className="invited">You’re invited</span>}
        <h1>{title}</h1>
        <div className="meta">
          <span>
            <Icon name="calendar" />
            {app.when}
          </span>
          <span>
            <Icon name="pin" />
            {app.where}
          </span>
        </div>
        {edit && (
          <button className="btn light" onClick={edit}>
            <Icon name="edit" />
            Edit details
          </button>
        )}
      </div>
    </div>
  );
  if (app.kind === "invite") {
    const answer = respond && replies[0]?.answer;
    return (
      <section className="sheet invite" data-cover={app.cover}>
        <div className="postcard" aria-hidden="true" />
        <div className="invitation-copy">
          {lead}
          <h2>Can you make it?</h2>
          <div className="flex wrap">
            {answers.map((option, i) => (
              <button
                key={option}
                className={"btn " + (answer === option ? "green" : "light")}
                disabled={!respond || busy}
                aria-pressed={answer === option}
                onClick={() => respond?.(option)}
              >
                {["I’m in", "Maybe", "Can’t go"][i]}
              </button>
            ))}
          </div>
          <p>
            {edit
              ? "Guests can reply once you share the link."
              : answer
                ? "Your RSVP · " + answer
                : "Choose a reply to RSVP."}
          </p>
        </div>
      </section>
    );
  }

  const names = samples ? players : replies;
  const full = names.length >= app.max;
  const joined = mine >= 0;
  return (
    <section className="sheet roster" data-cover={app.cover}>
      {lead}
      <div className="capacity">
        <b>
          {full
            ? "Game full"
            : app.max - names.length + " " + (app.max - names.length === 1 ? "spot" : "spots") + " left"}
        </b>
        <progress aria-label="Spots filled" value={Math.min(names.length, app.max)} max={app.max} />
        <span>
          {Math.min(names.length, app.max)} / {app.max}
        </span>
      </div>
      <div className="inner lists">
        {[names.slice(0, app.max), names.slice(app.max)].map((rows, list) => (
          <div key={list}>
            <div className="row heading">
              <h2>{list ? "Waitlist" : "Playing"}</h2>
              <b>
                {rows.length}
                {!list && " of " + app.max}
              </b>
            </div>
            {rows.map(({ name }, i) => (
              <div key={i} className="person flex">
                <span className="face">
                  {name
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((s) => s[0])
                    .join("")}
                </span>
                {name}
                {mine === i + (list ? app.max : 0) && " (you)"}
                <span>{list ? (i ? "#" + (i + 1) : "Next up") : "Playing"}</span>
              </div>
            ))}
            {!rows.length && (
              <p className="empty-roster">
                {list
                  ? "Nobody on the waitlist."
                  : edit
                    ? "Share your game to start filling spots."
                    : "Be the first to join."}
              </p>
            )}
            {!!list && (
              <div className="rule">
                <Icon name="live" />
                If someone cancels, the next person gets their spot.
              </div>
            )}
          </div>
        ))}
      </div>
      {!edit && (
        <div className="row foot">
          <p>
            {joined
              ? mine >= app.max
                ? "You’re on the waitlist."
                : "You’re on the team."
              : full
                ? "This game is full."
                : "Spots available"}
          </p>
          <button className="btn green" disabled={!respond || busy} onClick={() => respond?.()}>
            {joined ? "Leave game" : full ? "Join waitlist" : "Join game"}
          </button>
        </div>
      )}
    </section>
  );
}
