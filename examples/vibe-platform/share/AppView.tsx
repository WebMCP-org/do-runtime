import { Icon } from "./icons";
import { answers, type App, type Reply, type Shift } from "./model";
import bloom from "./bloom.svg";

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
    features: ["Share a live weekly schedule", "Assign and edit shifts", "Approve updates before sharing"],
  },
  {
    name: "Event invitation",
    app: { kind: "invite", title: "Sunday lunch", when: "Sunday at 12 pm", where: "The garden" },
    features: ["Track replies as they come in", "Set the time and place", "Let guests change their RSVP"],
  },
];

export function iso(d: Date) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
function day(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + n);
  return d;
}
export function offset(date: string) {
  return Math.floor((Date.parse(date) - Date.parse(iso(day(0)))) / 604800000);
}
const human = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
const sampleShifts = (
  [
    ["Mia · Open", 0, "08:00"],
    ["Leo · Close", 0, "17:00"],
    ["Sam · Prep", 1, "10:00"],
    ["Nina · Lunch", 2, "11:30"],
    ["Jon · Prep", 3, "10:00"],
    ["Mia · Dinner", 4, "17:00"],
    ["Lee · Open", 5, "08:00"],
    ["Maya · Dinner", 5, "17:00"],
  ] as const
).map(([name, n, time]) => ({ name, date: iso(day(n)), time }));
const players = ["Nina Shah", "Sam Brooks", "Lee Kim", "Jon Rossi", "Maya Hill"].map((name) => ({ name }));

interface Props {
  app: App;
  samples?: boolean;
  replies?: Reply[];
  mine?: number;
  edit?: () => void;
  shift?: (date: string, shift?: Shift) => void;
  week?: number;
  move?: (week: number) => void;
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
  week = 0,
  move,
  respond,
  busy,
}: Props) {
  const lead = (
    <div className="lead">
      <div className="info">
        <h1>
          {edit ? (
            <button className="editTitle" onClick={edit}>
              {app.title}
              <Icon name="edit" />
            </button>
          ) : (
            app.title
          )}
        </h1>
        {app.kind !== "week" && (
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
        )}
      </div>
      {edit &&
        (app.kind === "week" ? (
          <button className="btn green" onClick={() => shift?.(iso(day(week * 7)))}>
            <Icon name="plus" />
            Add shift
          </button>
        ) : (
          <button className="btn light" onClick={edit}>
            <Icon name="edit" />
            Edit details
          </button>
        ))}
    </div>
  );

  if (app.kind === "week") {
    const days = Array.from({ length: 7 }, (_, i) => day(week * 7 + i));
    const shifts = samples ? sampleShifts : app.shifts;
    return (
      <section className="sheet calendar">
        {lead}
        <div className="month">
          <button className="btn light" onClick={() => move?.(0)}>
            Today
          </button>
          <button className="square" aria-label="Previous week" onClick={() => move?.(week - 1)}>
            <Icon name="left" />
          </button>
          <button className="square" aria-label="Next week" onClick={() => move?.(week + 1)}>
            <Icon name="right" />
          </button>
          <b>
            {human(days[0]!)} – {human(days[6]!)}, {days[6]!.getFullYear()}
          </b>
        </div>
        <div className="week">
          {days.map((d) => {
            const date = iso(d);
            const dow = d.toLocaleDateString("en-US", { weekday: "short" });
            return (
              <div key={date} className={"day" + (date === iso(new Date()) ? " today" : "")}>
                <div className="date">
                  {dow[0]}
                  <span>{dow.slice(1)}</span>
                  <b>{d.getDate()}</b>
                </div>
                {shifts
                  .filter((s) => s.date === date)
                  .sort((a, b) => a.time.localeCompare(b.time))
                  .map((s) => {
                    const [name, ...role] = s.name.split(" · ");
                    const index = shifts.indexOf(s);
                    const time = new Date(date + "T" + s.time).toLocaleTimeString("en-US", {
                      hour: "numeric",
                      minute: "2-digit",
                    });
                    return (
                      <button
                        key={index}
                        className={"slot c" + (index % 4)}
                        disabled={!shift}
                        onClick={() => shift?.(date, s)}
                      >
                        <b>
                          {name}
                          {role.length > 0 && <span className="role"> · {role.join(" · ")}</span>}
                        </b>
                        <span className="time">
                          <span className="full">{time}</span>
                          <span className="short">
                            {time.toLowerCase().replace(":00", "").replace(/\s|m/g, "")}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                {shift && (
                  <button className="add" aria-label={"Add shift on " + human(d)} onClick={() => shift(date)}>
                    <Icon name="plus" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>
    );
  }
  if (app.kind === "invite") {
    const answer = respond && replies[0]?.answer;
    return (
      <section className="sheet invite">
        <img className="bloom" src={bloom} alt="" />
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
      </section>
    );
  }

  const names = samples ? players : replies;
  const full = names.length >= app.max;
  const joined = mine >= 0;
  return (
    <section className="sheet roster">
      {lead}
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
            {!rows.length && <p>{list ? "Nobody on the waitlist." : "No players yet."}</p>}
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
