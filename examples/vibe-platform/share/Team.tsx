import { type Claim, type Shift } from "./model";
import { advance, details, localDay, minutes, monday, range } from "./schedule";

const dayName = (date: string) => localDay(date).toLocaleDateString("en-US", { weekday: "short" });
const dateLabel = (s: Shift) =>
  localDay(s.date).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

export function TeamGrid({
  dates,
  shifts,
  edit,
}: {
  dates: string[];
  shifts: Shift[];
  edit?: ((date: string, old: Shift) => void) | undefined;
}) {
  const members = [...new Set(shifts.filter((s) => !s.open).map((s) => details(s).name))];
  const afternoons = shifts.every((s) => s.time >= "12:00");
  const hours = (s: Shift) => (afternoons ? range(s).replaceAll("pm", "").replace(" – ", "–") : range(s));
  return (
    <div className="team-scroll">
      <table className="team-grid" aria-label="Shifts by person">
        <thead>
          <tr>
            <th scope="col">{afternoons ? "Times in PM" : "Team"}</th>
            {dates.map((date) => (
              <th key={date} scope="col">
                {dayName(date)}
                <span>{localDay(date).getDate()}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...members, ...(shifts.some((s) => s.open) ? [null] : [])].map((name) => {
            const list = shifts.filter((s) => (name === null ? s.open : !s.open && details(s).name === name));
            const roles = new Set(list.map((s) => details(s).role));
            return (
              <tr key={name === null ? "open" : "name-" + name} className={name === null ? "opening" : ""}>
                <th scope="row">
                  {name ?? "Open"}
                  <small>{roles.size === 1 ? [...roles][0] : ""}</small>
                </th>
                {dates.map((date) => {
                  const day = list.filter((s) => s.date === date);
                  return (
                    <td key={date}>
                      {day.length
                        ? day.map((s, i) => {
                            const label = [name ?? "Open", details(s).role, dateLabel(s), range(s)]
                              .filter(Boolean)
                              .join(" · ");
                            return (
                              <button
                                key={i}
                                type="button"
                                disabled={!edit}
                                className="duty"
                                onClick={() => edit?.(s.date, s)}
                                aria-label={label}
                                title={label}
                              >
                                {hours(s)}
                                {roles.size > 1 && <small>{details(s).role}</small>}
                              </button>
                            );
                          })
                        : "–"}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!shifts.length && <p className="empty-grid">No shifts this week</p>}
    </div>
  );
}

type Requests = { shifts: Shift[]; requests: Claim[]; busy?: boolean };
export function Inbox({
  shifts,
  requests,
  busy,
  decide,
}: Requests & {
  decide: (action: "assign" | "decline", id: string) => void;
}) {
  return (
    <div className="inbox" aria-live="polite">
      {requests.map((r) => {
        const shift = shifts[r.slot]!;
        return (
          <div key={r.id} className="offer row wrap">
            <div>
              <strong>
                {r.name} requested {dateLabel(shift)}
              </strong>
              <small>{[shift.role, range(shift)].filter(Boolean).join(" · ")}</small>
            </div>
            <div className="flex">
              <button className="btn light" disabled={busy} onClick={() => decide("decline", r.id)}>
                Decline
              </button>
              <button className="btn green" disabled={busy} onClick={() => decide("assign", r.id)}>
                Approve {r.name}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function StaffWeek({
  title,
  date,
  ...props
}: React.ComponentProps<typeof Staff> & { title: string; date: string }) {
  const week = monday(date);
  const end = advance(week, 7);
  if (!props.name && !props.shifts.some((s) => s.open && s.date >= week && s.date < end)) return null;
  return (
    <div className="live-staff sheet">
      <div className="row mast">
        <div className="alba">
          <i aria-hidden="true" />
          {title}
        </div>
      </div>
      <Staff {...props} week={week} />
    </div>
  );
}

export function Staff({
  shifts,
  name,
  week,
  requests,
  request,
  withdraw,
  busy,
}: Requests & {
  name: string;
  week?: string;
  request?: (slot: number) => void;
  withdraw?: (id: string) => void;
}) {
  const until = week && advance(week, 7);
  const sorted = shifts
    .map((s, slot) => ({ s, slot }))
    .filter(({ s }) => !week || !until || (s.date >= week && s.date < until))
    .sort((a, b) => a.s.date.localeCompare(b.s.date) || a.s.time.localeCompare(b.s.time));
  const mine = sorted.filter(({ s }) => !s.open && details(s).name === name);
  const total = mine.reduce((sum, { s }) => sum + (s.end ? minutes(s.end) - minutes(s.time) : 0), 0);
  return (
    <section className="staff" aria-live="polite">
      {name && (
        <>
          <div className="row wrap">
            <h2>My shifts</h2>
            {mine.length > 0 && mine.every(({ s }) => s.end) && <b>{+(total / 60).toFixed(2)} hrs</b>}
          </div>
          <p className="as-name">
            {name} · {week ? "Selected week" : "This week"}
          </p>
          {mine.map(({ s, slot }) => (
            <div className="staff-time flex" key={slot}>
              <div>
                <small>{dayName(s.date)}</small>
                {localDay(s.date).getDate()}
              </div>
              <div>
                <strong>{range(s)}</strong>
                <small>
                  {[s.role, localDay(s.date).toLocaleDateString("en-US", { month: "long", day: "numeric" })]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </div>
            </div>
          ))}
          {!mine.length && <p className="empty-grid">No shifts assigned yet</p>}
        </>
      )}
      {sorted
        .filter(({ s }) => s.open)
        .map(({ s, slot }) => {
          const pending = requests.find((r) => r.slot === slot);
          return (
            <div className="offer" key={slot}>
              <b>{pending ? "Awaiting approval" : "Open shift"}</b>
              <strong>
                {dateLabel(s)} · {range(s)}
              </strong>
              {s.role && <small>{s.role}</small>}
              <button
                disabled={busy || !(pending ? withdraw : request)}
                className={"btn " + (pending ? "light" : "green")}
                onClick={() => (pending ? withdraw?.(pending.id) : request?.(slot))}
              >
                {pending ? "Withdraw request" : "Request shift"}
              </button>
            </div>
          );
        })}
    </section>
  );
}
