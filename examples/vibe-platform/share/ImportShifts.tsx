import { useState } from "react";
import { maxShifts, shift, type Shift } from "./model";
import { advance, iso, monday, range } from "./schedule";

// Spreadsheet clipboard data is tab-delimited. A blank name is an opening.
function readRows(input: string) {
  const shifts: Shift[] = [];
  for (const [index, line] of input.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const [name, date, time, end, role, ...extra] = line.split("\t").map((c) => c.trim());
    if (!index && name?.toLowerCase() === "name" && date?.toLowerCase() === "date") continue;
    const row = shift.safeParse({
      ...(name ? { name } : { name: "Open", open: true }),
      date,
      time,
      ...(end && { end }),
      ...(role && { role }),
    });
    if (!row.success || extra.length)
      return {
        error:
          "Check row " +
          (index + 1) +
          ". Use the five columns below with a valid date and times on the same day.",
      };
    if (shifts.length === maxShifts) return { error: `A calendar holds up to ${maxShifts} shifts.` };
    shifts.push(row.data);
  }
  return { shifts };
}

export function ImportShifts({ remaining, add }: { remaining: number; add: (rows: Shift[]) => void }) {
  const [input, change] = useState("");
  const result = readRows(input);
  const rows = result.shifts ?? [];
  const message = result.error || (rows.length > remaining && "Space for " + remaining + " more shifts.");
  const day = advance(monday(iso(new Date())), 4);
  return (
    <>
      <p>Copy these columns from your spreadsheet in order. Leave the name blank to invite requests.</p>
      <div className="import-grid">
        <b>Name</b>
        <b>Date</b>
        <b>Start</b>
        <b>End</b>
        <b>Role</b>
        <span>Leo</span>
        <span>{day}</span>
        <span>17:00</span>
        <span>22:00</span>
        <span>Server</span>
      </div>
      <textarea
        rows={5}
        placeholder="Paste rows here"
        aria-label="Spreadsheet rows"
        value={input}
        onChange={(e) => change(e.target.value)}
      />
      {message ? (
        <p role="alert">{message}</p>
      ) : (
        <div className="import-review">
          {rows.map((s, i) => (
            <div key={i}>
              {s.name} · {s.date} · {range(s)} {s.role}
            </div>
          ))}
        </div>
      )}
      <button className="btn green" disabled={!!message || !rows.length} onClick={() => add(rows)}>
        Add {rows.length || ""} {rows.length === 1 ? "shift" : "shifts"} to draft
      </button>
    </>
  );
}
