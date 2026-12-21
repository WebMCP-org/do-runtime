import { randomKey, type Claim, type Command, type Schedule, type Shift } from "./model";

export type CoverageAction = Extract<Command, { action: "request" | "assign" | "withdraw" | "decline" }>;
export type Pending = Claim & { participant: string };

// Slot numbers refer to one published edition. On republish, carry requests
// only to equivalent openings, consuming each match once for duplicate shifts.
export function retainRequests(before: Shift[], after: Shift[], pending: Pending[]) {
  const available = after.map((_, i) => i);
  const slots = new Map<number, number>();
  before.forEach((s, slot) => {
    if (!s.open) return;
    const index = available.findIndex((i) => {
      const t = after[i]!;
      return t.open && t.date === s.date && t.time === s.time && t.end === s.end && t.role === s.role;
    });
    if (index >= 0) slots.set(slot, available.splice(index, 1)[0]!);
  });
  return pending.flatMap((r) => {
    const slot = slots.get(r.slot);
    return slot === undefined ? [] : [{ ...r, slot }];
  });
}

// The disposable example and the Worker apply exactly the same decisions.
// The caller checks the edition and owner/participant authority first.
export function coverage(app: Schedule, pending: Pending[], cmd: CoverageAction, participant: string) {
  if (cmd.action === "request") {
    if (!app.shifts[cmd.slot]?.open) return "This shift isn’t open.";
    if (pending.some((r) => r.slot === cmd.slot && r.participant === participant))
      return "You already requested this shift.";
    if (pending.length >= 300) return "The request list is full.";
    const entry = { id: randomKey(), name: cmd.name, slot: cmd.slot, participant };
    return { app, requests: [...pending, entry] };
  }
  const entry = pending.find((r) => r.id === cmd.id);
  if (!entry || (cmd.action === "withdraw" && entry.participant !== participant))
    return "This request is no longer available.";
  if (cmd.action !== "assign") return { app, requests: pending.filter((r) => r !== entry) };
  const shift = app.shifts[entry.slot];
  if (!shift?.open) return "This shift isn’t open.";
  const shifts = app.shifts.slice();
  const { open: _, ...rest } = shift;
  shifts[entry.slot] = { ...rest, name: entry.name };
  return { app: { ...app, shifts }, requests: pending.filter((r) => r.slot !== entry.slot) };
}
