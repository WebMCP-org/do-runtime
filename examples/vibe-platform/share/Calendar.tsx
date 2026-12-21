import { useState, type CSSProperties, type ReactNode } from "react";
import { TeamGrid } from "./Team";
import { Icon } from "./icons";
import { maxShifts, type Shift } from "./model";
import {
  advance,
  details,
  displayTime,
  exampleWeek,
  hour,
  iso,
  localDay,
  gridEnd,
  minutes,
  monday,
  monthStart,
  place,
  range,
} from "./schedule";
import "./calendar.css";

type View = "Team" | "Week" | "Month" | "Agenda";
type Edit = (date: string, old?: Shift, time?: string) => void;
type Day = { date: string; shifts: Shift[] };
interface Props {
  title: ReactNode;
  shifts: Shift[];
  cursor: string;
  move: (date: string) => void;
  edit?: Edit | undefined;
  setShifts?: ((shifts: Shift[]) => void) | undefined;
  sample: boolean;
  paste?: (() => void) | undefined;
}
const format = (date: string, options: Intl.DateTimeFormatOptions) =>
  localDay(date).toLocaleDateString("en-US", options);
const weekday = (date: string) => format(date, { weekday: "short" });
const dayNumber = (date: string) => localDay(date).getDate();
const today = () => iso(new Date());
function hue(name: string) {
  return "tone" + (Array.from(name.toLowerCase()).reduce((n, c) => ((n * 31) % 113) + c.charCodeAt(0), 0) % 6);
}

function Slot({ s, edit, style }: { s: Shift; edit: Edit | undefined; style?: CSSProperties }) {
  const { name, role } = details(s);
  const label = [name, role, range(s)].filter(Boolean).join(" · ");
  return (
    <button
      className={"slot " + hue(name)}
      disabled={!edit}
      title={label}
      data-compact={style && gridEnd(s) - minutes(s.time) < 90}
      aria-label={label}
      style={style}
      onClick={() => edit?.(s.date, s)}
    >
      <b>{name}</b>
      <span>{range(s)}</span>
      {role && <small>{role}</small>}
    </button>
  );
}

function Week({ days, edit }: { days: Day[]; edit: Edit | undefined }) {
  const entries = days.flatMap((day) => day.shifts);
  const start = Math.min(8, ...entries.map((s) => Math.floor(minutes(s.time) / 60)));
  const end = Math.max(20, ...entries.map((s) => Math.ceil(gridEnd(s) / 60)));
  const hours = Array.from({ length: end - start }, (_, i) => i + start);
  return (
    <div className="hours-viewport">
      <div className="hours-grid">
        <div className="scale" aria-hidden>
          <div className="day-label" />
          {hours.map((h) => (
            <div key={h}>{h < 24 && displayTime(hour(h))}</div>
          ))}
        </div>
        {days.map(({ date, shifts }) => (
          <div className="date-column" key={date} data-today={date === today()}>
            <div className="day-label">
              {weekday(date)}
              <b>{dayNumber(date)}</b>
            </div>
            <div className="day-times" style={{ height: "calc(" + hours.length + " * var(--hour))" }}>
              {edit &&
                hours
                  .filter((h) => h < 24)
                  .map((h) => (
                    <button
                      key={h}
                      className="time-target"
                      aria-label={"Add shift on " + date + " at " + displayTime(hour(h))}
                      onClick={() => edit(date, undefined, hour(h))}
                    >
                      <Icon name="plus" />
                    </button>
                  ))}
              {place(shifts).map(({ shift, start: from, end: to, lane, columns }, i) => (
                <Slot
                  key={i}
                  s={shift}
                  edit={edit}
                  style={{
                    top: "calc(" + (from / 60 - start) + " * var(--hour) + 2px)",
                    height: "calc(" + (to - from) / 60 + " * var(--hour) - 4px)",
                    left: "calc(" + (100 * lane) / columns + "% + 2px)",
                    width: "calc(" + 100 / columns + "% - 4px)",
                  }}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Month({ days, cursor, select }: { days: Day[]; cursor: string; select: (date: string) => void }) {
  return (
    <div className="month-grid">
      {days.slice(0, 7).map(({ date }) => (
        <b key={date}>{weekday(date)}</b>
      ))}
      {days.map(({ date, shifts }) => (
        <button
          key={date}
          data-today={date === today()}
          data-outside={date.slice(0, 7) !== cursor.slice(0, 7)}
          aria-label={format(date, { dateStyle: "long" }) + ", " + shifts.length + " shifts"}
          onClick={() => select(date)}
        >
          <b>{dayNumber(date)}</b>
          {shifts.slice(0, 2).map((s, i) => (
            <span className={hue(details(s).name)} key={i}>
              {displayTime(s.time)} {details(s).name}
            </span>
          ))}
          {shifts.length > 2 && <small>+{shifts.length - 2}</small>}
        </button>
      ))}
    </div>
  );
}

function Agenda({ days, edit }: { days: Day[]; edit: Edit | undefined }) {
  return (
    <div className="agenda">
      {days.map(({ date, shifts }) => (
        <div className="agenda-day" key={date} data-today={date === today()}>
          <div className="day-label">
            {weekday(date)}
            <b>{dayNumber(date)}</b>
          </div>
          <div>
            {shifts.map((s, i) => (
              <Slot key={i} s={s} edit={edit} />
            ))}
            {!shifts.length && <p>No shifts</p>}
          </div>
          {edit && (
            <button className="square" aria-label={"Add shift on " + date} onClick={() => edit(date)}>
              <Icon name="plus" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function CopyWeek({ start, shifts, save }: { start: string; shifts: Shift[]; save: (next: Shift[]) => void }) {
  // Only offer undo while this is still the exact draft produced by the copy.
  const [copy, setCopy] = useState<{ before: Shift[]; after: Shift[] }>();
  if (copy && copy.after === shifts)
    return (
      <div className="sample-note">
        <span>Last week’s shifts copied</span>
        <button className="link" onClick={() => save(copy.before)}>
          Undo
        </button>
      </div>
    );
  const from = advance(start, -7);
  const previous = shifts.filter((s) => s.date >= from && s.date < start);
  if (!previous.length || previous.length + shifts.length > maxShifts) return null;
  const end = advance(start, 7);
  if (shifts.some((s) => s.date >= start && s.date < end)) return null;

  function duplicate() {
    const next = previous.map((s) => ({ ...s, date: advance(s.date, 7) }));
    const after = shifts.concat(next).sort((a, b) => a.date.localeCompare(b.date));
    setCopy({ before: shifts, after });
    save(after);
  }
  return (
    <div className="sample-note">
      <span>No shifts this week</span>
      <button className="link" onClick={duplicate}>
        Copy last week
      </button>
    </div>
  );
}

export function Calendar({ title, shifts, cursor, move, edit, setShifts, sample, paste }: Props) {
  const [view, setView] = useState<View>(() =>
    matchMedia("(max-width: 740px)").matches ? "Agenda" : shifts.length || sample ? "Team" : "Week",
  );
  const [filter, setFilter] = useState("");
  const all = sample ? exampleWeek(cursor) : shifts;
  const members = Array.from(new Set(all.filter((s) => !s.open).map((s) => details(s).name))).sort();
  const member = members.includes(filter) ? filter : "";
  const month = view === "Month";
  const start = monday(month ? monthStart(cursor) : cursor);
  const byDate = new Map<string, Shift[]>();
  for (const shift of all) {
    if (member && details(shift).name !== member) continue;
    const list = byDate.get(shift.date) ?? [];
    list.push(shift);
    byDate.set(shift.date, list);
  }
  const days: Day[] = [];
  for (let d = start; days.length < (month ? 42 : 7); d = advance(d, 1)) {
    if (month && days.length % 7 === 0 && d >= monthStart(cursor, 1)) break;
    days.push({ date: d, shifts: (byDate.get(d) ?? []).sort((a, b) => a.time.localeCompare(b.time)) });
  }
  const period = month
    ? format(cursor, { month: "long", year: "numeric" })
    : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).formatRange(
        localDay(start),
        localDay(days[6]!.date),
      );
  const go = (step: number) => move(month ? monthStart(cursor, step) : advance(cursor, 7 * step));
  const editSlot: Edit | undefined =
    edit &&
    ((date, old, time) => {
      setFilter("");
      edit(date, old, time);
    });
  const count = days.reduce(
    (sum, d) => sum + (month && d.date.slice(0, 7) !== cursor.slice(0, 7) ? 0 : d.shifts.length),
    0,
  );
  return (
    <section className="sheet calendar">
      <div className="cal-head">
        <span className="alba" aria-hidden="true">
          <i />
        </span>
        <div className="cal-name">
          <h1>{title}</h1>
          <p>
            {count} {count === 1 ? "shift" : "shifts"} ·{" "}
            {member || members.length + " " + (members.length === 1 ? "person" : "people")}
          </p>
        </div>
        {members.length > 0 && (
          <label className="team-picker">
            <span className="initials" aria-hidden>
              {(member ? [member] : members.slice(0, 3)).map((n) => (
                <b key={n} className={hue(n)}>
                  {n[0]}
                </b>
              ))}
            </span>
            <select
              aria-label="Filter by team member"
              value={member}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">All team</option>
              {members.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        )}
        {paste && (
          <button className="btn light paste-btn" onClick={paste}>
            Paste shifts
          </button>
        )}
        {edit && (
          <button className="btn green" onClick={() => editSlot?.(cursor)}>
            <Icon name="plus" />
            Add shift
          </button>
        )}
      </div>
      <div className="cal-nav">
        <button className="today-btn" onClick={() => move(today())}>
          Today
        </button>
        <button className="square" aria-label={"Previous " + (month ? "month" : "week")} onClick={() => go(-1)}>
          <Icon name="left" />
        </button>
        <button className="square" aria-label={"Next " + (month ? "month" : "week")} onClick={() => go(1)}>
          <Icon name="right" />
        </button>
        <b aria-live="polite">{period}</b>
        <div className="modes">
          {(["Team", "Week", "Month", "Agenda"] as const).map((mode) => (
            <button key={mode} aria-pressed={view === mode} onClick={() => setView(mode)}>
              {mode}
            </button>
          ))}
        </div>
      </div>
      {setShifts && !sample && !month && !member && (
        <CopyWeek key={start} start={start} shifts={shifts} save={setShifts} />
      )}
      {sample && setShifts && (
        <div className="sample-note">
          <span>Example week</span>
          <button
            className="link"
            onClick={() => {
              setShifts([]);
              setFilter("");
            }}
          >
            Start empty
          </button>
          <button
            className="link"
            onClick={() => {
              setShifts(all);
              setFilter("");
            }}
          >
            Use these shifts
          </button>
        </div>
      )}
      {view === "Team" ? (
        <TeamGrid
          dates={days.map((d) => d.date)}
          shifts={days.flatMap((d) => d.shifts)}
          edit={sample ? undefined : editSlot}
        />
      ) : view === "Week" ? (
        <Week days={days} edit={sample ? undefined : editSlot} />
      ) : month ? (
        <Month
          days={days}
          cursor={cursor}
          select={(d) => {
            move(d);
            setView("Agenda");
          }}
        />
      ) : (
        <Agenda days={days} edit={sample ? undefined : editSlot} />
      )}
    </section>
  );
}
