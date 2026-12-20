import { readSettings, type Settings } from "../starter/flash/src/rules";

// Sharing settings never evaluates the author's TypeScript.
export function roomLink(source?: string) {
  const rules = readSettings(source?.match(/^\s*export\s+const\s+config\s*=\s*(\{.*\})\s*;?\s*$/s)?.[1]);
  if (!rules) return;
  return newRoom(rules);
}

export function newRoom(rules?: Settings) {
  const url = new URL("/?flash", location.origin);
  if (rules) url.searchParams.set("rules", JSON.stringify(rules));
  url.hash = crypto.randomUUID().replaceAll("-", "");
  return url.href;
}
