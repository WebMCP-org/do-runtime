import type { Shift } from "./model";

// Dates and times belong to the venue. Never turn them into viewer-local instants.
export function iso(d: Date) {
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
}
const pad = (n: number) => String(n).padStart(2, "0");
export const localDay = (day: string) => new Date(day + "T12:00:00");
export function advance(day: string, days: number) {
  const d = localDay(day);
  d.setDate(d.getDate() + days);
  return iso(d);
}
export const monday = (day: string) => advance(day, -((localDay(day).getDay() + 6) % 7));
export function monthStart(day: string, delta = 0) {
  const d = localDay(day);
  d.setMonth(d.getMonth() + delta, 1);
  return iso(d);
}

// Open on this week when scheduled, otherwise the next scheduled week or the latest past one.
export function openingDate(shifts: Shift[], today = iso(new Date())) {
  const dates = shifts.map((s) => s.date).sort();
  const start = monday(today);
  const next = dates.find((date) => date >= start);
  if (next && next < advance(start, 7)) return today;
  return next ?? dates.at(-1) ?? today;
}

export function displayTime(value: string) {
  const h = Number(value.slice(0, 2));
  return (h % 12 || 12) + (value.endsWith(":00") ? "" : value.slice(2)) + (h < 12 ? "am" : "pm");
}
export const range = (s: Shift) => displayTime(s.time) + (s.end ? " – " + displayTime(s.end) : "");
export const hour = (h: number) => pad(h) + ":00";
export const defaultEnd = (start: string) =>
  start && start < "20:00" ? pad(Number(start.slice(0, 2)) + 4) + start.slice(2) : "";
export const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

// Previously published shifts used a single “Mia · Dinner” field.
export function details(s: Shift) {
  const [name, ...role] = s.name.split(" · ");
  return s.role ? { name: s.name, role: s.role } : { name: name!, role: role.join(" · ") };
}

export function exampleWeek(day: string): Shift[] {
  const start = monday(day);
  return (
    [
      [2, "Inez", "Lead", 16, 21],
      [2, "Leo", "Server", 17, 21],
      [2, "Noor", "Bar", 16, 22],
      [3, "Ari", "Server", 16, 22],
      [3, "Noor", "Bar", 16, 22],
      [4, "Inez", "Lead", 16, 23],
      [4, "Ari", "Server", 16, 21],
      [4, "Noor", "Bar", 16, 23],
      [4, "Open", "Server", 17, 22],
      [5, "Inez", "Lead", 16, 23],
      [5, "Leo", "Server", 17, 23],
      [5, "Noor", "Bar", 16, 23],
      [6, "Inez", "Lead", 16, 21],
      [6, "Ari", "Server", 17, 21],
    ] as const
  ).map(([day, name, role, startHour, endHour]) => ({
    date: advance(start, day),
    name,
    role,
    time: hour(startHour),
    end: hour(endHour),
    ...(name === "Open" && { open: true as const }),
  }));
}

// A start-only shift has no duration. Reserve room for its label in the week grid.
export const gridEnd = (s: Shift) =>
  s.end ? Math.max(minutes(s.time) + 30, minutes(s.end)) : minutes(s.time) + 60;

// Share a column only while shifts overlap. A later, independent shift gets its full width back.
export function place(shifts: Shift[]) {
  const groups: { ends: number[]; entries: { shift: Shift; start: number; end: number; lane: number }[] }[] =
    [];
  for (const shift of shifts) {
    const start = minutes(shift.time);
    const end = gridEnd(shift);
    let group = groups.at(-1);
    if (!group || group.ends.every((t) => t <= start)) {
      group = { ends: [], entries: [] };
      groups.push(group);
    }
    const free = group.ends.findIndex((t) => t <= start);
    const lane = free < 0 ? group.ends.length : free;
    group.ends[lane] = end;
    group.entries.push({ shift, start, end, lane });
  }
  return groups.flatMap(({ ends, entries }) => entries.map((e) => ({ ...e, columns: ends.length })));
}
