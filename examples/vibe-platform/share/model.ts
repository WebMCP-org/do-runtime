import { z } from "zod";

const text = z.string().trim().min(1).max(55);
const details = { title: text, when: text, where: text };
const shift = z.strictObject({ name: text, date: z.iso.date(), time: z.iso.time({ precision: -1 }) });

// Only these fields can leave a draft. The service never runs uploaded code.
export const blueprint = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("signup"), ...details, max: z.int().min(1).max(200) }),
  z.strictObject({ kind: z.literal("invite"), ...details }),
  z.strictObject({ kind: z.literal("week"), title: text, shifts: z.array(shift).min(1).max(150) }),
]);

export type App = z.infer<typeof blueprint>;
export type Shift = z.infer<typeof shift>;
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
]);

export type Command = z.infer<typeof command>;
export type Reply = { name: string; answer?: z.infer<typeof answer> };
export interface View {
  app: App;
  edition: number;
  sequence: number;
  // Guests only see public rosters, and their own private RSVP.
  replies: Reply[];
  mine?: number;
  // Only an owner's view includes the link control.
  link?: string | null;
}
