import { useEffect, useState } from "react";
import { config } from "../server/config";
import { calendar } from "./calendar";

const roles = ["Kitchen", "Front of house"];
const teams = [config.kitchen, config.service];
type Week = { revision: number; shifts: string[][]; approvals: string[] };
const date = (week: number, day: number) =>
  new Date(Date.parse(config.monday) + (7 * week + day) * 86400000);
const format = (day: Date, options: Intl.DateTimeFormatOptions) =>
  day.toLocaleDateString("en-US", { ...options, timeZone: "UTC" });

export function App() {
  const [week, setWeek] = useState(0);
  const [plan, setPlan] = useState<Week>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function update(index: number, change?: object) {
    setPending(true);
    try {
      const response = await fetch(
        "/api/week?week=" + index,
        change
          ? {
              method: "POST",
              body: JSON.stringify({ ...change, revision: plan?.revision }),
            }
          : {},
      );
      if (!response.ok && response.status !== 409) throw new Error();
      setPlan(await response.json());
      setWeek(index);
      setError(response.ok ? "" : "The schedule changed. Check this version and try again.");
    } catch {
      setError("Couldn’t update this week. Refresh to try again.");
    } finally {
      setPending(false);
    }
  }
  useEffect(() => {
    void update(0);
  }, []);
  const open = plan?.shifts.flat().filter((name) => !name).length;
  const approved = plan && !open && config.reviewers.every((name) => plan.approvals.includes(name));
  const dates = config.days.map((day) => date(week, day));
  return (
    <main>
      <header>
        <div>
          <small>Service schedule</small>
          <h1>{config.title}</h1>
        </div>
        <button
          className="save"
          disabled={!approved || pending}
          onClick={() => plan && calendar(dates, roles, plan.shifts)}
        >
          Download calendar ↓
        </button>
      </header>
      {error && (
        <p role="alert">
          {error} <button onClick={() => update(week)}>Refresh</button>
        </p>
      )}
      {plan && (
        <fieldset disabled={pending}>
          <section>
            <nav>
              <button aria-label="Previous week" disabled={!week} onClick={() => update(week - 1)}>
                ←
              </button>
              <h2>Week of {format(date(week, 0), { month: "short", day: "numeric", year: "numeric" })}</h2>
              <button aria-label="Next week" disabled={week === 51} onClick={() => update(week + 1)}>
                →
              </button>
            </nav>
            <b data-open={Boolean(open)}>{open ? `${open} open` : "All shifts covered"}</b>
          </section>
          <div className="head">
            <span>
              Service · {config.start} – {config.end}
            </span>
            {roles.map((role) => (
              <span key={role}>{role}</span>
            ))}
          </div>
          {dates.map((day, i) => {
            const label = format(day, { weekday: "long" });
            return (
              <div key={i} className="day">
                <strong>
                  <em>{day.getUTCDate()}</em>
                  {label}
                </strong>
                {roles.map((role, j) => (
                  <label key={role}>
                    <span>{role}</span>
                    <select
                      aria-label={label + " " + role}
                      value={plan.shifts[i]?.[j] ?? ""}
                      data-role={j}
                      onChange={(event) => update(week, { day: i, role: j, name: event.target.value })}
                    >
                      <option value="">Open shift</option>
                      {teams[j]?.map((name) => (
                        <option
                          key={name}
                          disabled={name.toLowerCase() === plan.shifts[i]?.[1 - j]?.toLowerCase()}
                        >
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            );
          })}
          <footer>
            <div>
              <h2>{approved ? "Ready to share" : open ? "Fill the open shifts" : "Record sign-off"}</h2>
              <p>
                {approved
                  ? "Import the .ics file in your local time zone. Later changes need a new download."
                  : "Changes to this week clear its sign-offs."}
              </p>
            </div>
            {config.reviewers.map((name) => (
              <label key={name}>
                <input
                  type="checkbox"
                  disabled={!!open}
                  checked={plan.approvals.includes(name)}
                  onChange={() => update(week, { reviewer: name })}
                />
                {name}
              </label>
            ))}
          </footer>
        </fieldset>
      )}
    </main>
  );
}
