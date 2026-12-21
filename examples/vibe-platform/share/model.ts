import { z } from "zod";

const text = z.string().trim().min(1).max(55);
const details = { title: text, when: text, where: text };
export const maxShifts = 150;
const time = z.iso.time({ precision: -1 });
export const shift = z
  .strictObject({
    name: text,
    open: z.literal(true).optional(),
    role: text.optional(),
    date: z.iso.date(),
    time,
    end: time.optional(),
  })
  .refine((s) => !s.open || s.name === "Open", { message: "An open shift must be named Open." })
  .refine((s) => !s.end || s.end > s.time, {
    path: ["end"],
    message: "Choose an end time later on the same day.",
  });

// Only these fields can leave a draft. The service never runs uploaded code.
export const blueprint = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("signup"),
    ...details,
    cover: z.enum(["pitch", "stripes", "field"]).optional(),
    max: z.int().min(1).max(200),
  }),
  z.strictObject({
    kind: z.literal("invite"),
    ...details,
    cover: z.enum(["lunch", "flowers", "night"]).optional(),
  }),
  z.strictObject({ kind: z.literal("week"), title: text, shifts: z.array(shift).min(1).max(maxShifts) }),
]);

export type App = z.infer<typeof blueprint>;
export type Shift = z.infer<typeof shift>;
export type Schedule = Extract<App, { kind: "week" }>;
export const token = z.string().regex(/^[a-f0-9]{32}$/);
export const randomKey = () => crypto.randomUUID().replaceAll("-", "");
const edition = z.int().nonnegative();
export const answers = ["Going", "Maybe", "Can’t go"] as const;
const answer = z.enum(answers);
const name = text.max(32);
export const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("read") }),
  z.strictObject({ action: z.literal("publish"), app: blueprint, edition }),
  z.strictObject({ action: z.literal("disable"), edition }),
  z.strictObject({ action: z.literal("reset"), edition }),
  z.strictObject({ action: z.literal("join"), name, edition }),
  z.strictObject({ action: z.literal("leave"), edition }),
  z.strictObject({ action: z.literal("rsvp"), name, answer, edition }),
  z.strictObject({ action: z.literal("request"), slot: z.int().min(0).lt(maxShifts), name, edition }),
  z.strictObject({ action: z.literal("withdraw"), id: token, edition }),
  z.strictObject({ action: z.literal("decline"), id: token, edition }),
  z.strictObject({ action: z.literal("assign"), id: token, edition }),
]);

export type Command = z.infer<typeof command>;
export type Reply = { name: string; answer?: z.infer<typeof answer> };
export type Claim = { id: string; slot: number; name: string };
export interface View {
  app: App;
  edition: number;
  sequence: number;
  // Guests only see public rosters, and their own private RSVP.
  replies: Reply[];
  requests?: Claim[];
  mine?: number;
  // Only an owner's view includes the link control.
  link?: string | null;
}
