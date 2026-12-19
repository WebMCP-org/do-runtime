import { readRules } from "../starter/bay/src/rules";

export function tableLink(source?: string) {
  const rules = readRules(source?.match(/^\s*export const config\s*=\s*(\{[\s\S]*\});?\s*$/)?.[1]);
  if (!rules) return;
  const url = new URL("/?bay", location.origin);
  url.searchParams.set("rules", JSON.stringify(rules));
  url.hash = crypto.randomUUID().replaceAll("-", "");
  return url.href;
}
