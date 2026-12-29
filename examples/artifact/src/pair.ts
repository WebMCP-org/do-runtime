import { z } from "zod";

// OPEN on /pair confirms admission. Each request gets a fresh tunnel using the
// same protocol. Closing the control socket revokes all of the tab's tunnels.
export const pairProtocol = (secret: string) => `artifact-pair.${secret}`;
export const openTunnel = z.strictObject({ type: z.literal("open"), id: z.uuid() });

export function parsePairCode(input: string) {
  const match = /^([1-9]\d{0,4})\.([A-Za-z0-9_-]{22})$/.exec(input.trim());
  if (!match?.[2] || Number(match[1]) > 65535) throw new Error("Invalid pairing code.");
  return { port: Number(match[1]), secret: match[2] };
}
