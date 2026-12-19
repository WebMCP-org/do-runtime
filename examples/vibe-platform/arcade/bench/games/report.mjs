import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { three } from "./engine.mjs";
import { render } from "../review.mjs";

const [directory, ...models] = process.argv.slice(2);
if (models.length !== 2) throw Error("Pass the run directory and two models");
const read = (file) => readFileSync(file, "utf8");
const json = (...path) => JSON.parse(read(join(directory, ...path)));
const briefs = JSON.parse(read(new URL("briefs.json", import.meta.url)));
const results = [];
function assess(result) {
  if (result.error) return "error";
  if (result.drift !== 0) return "unstable start";
  if (!result.motion) return "static";
  if (!result.changed) return "no visible response";
  return "pass";
}
const deck = briefs.map(([brief], i) => {
  const n = i + 1;
  const pair = models.map((model) => {
    const item = { n, model };
    const probes = {};
    for (const stage of ["first", "edit"]) {
      const base = join("probes", model, n + "-" + stage);
      const raw = json(model, n + "-" + stage + ".json");
      const sample = json(base + ".json");
      probes[stage] = sample;
      item[stage] = assess(sample.desktop);
      item[stage + "Phone"] = assess(sample.phone);
      if (!sample.desktop.error || !sample.phone.error)
        item[stage === "first" ? "original" : "changed"] = raw.text;
      item[stage + "Ms"] = raw.ms;
      const image = join(directory, base + "-desktop.jpg");
      if (stage === "first" && !sample.desktop.error && existsSync(image))
        item.cover = readFileSync(image).toString("base64");
    }
    item.preserved = ["desktop", "phone"].every((device) => {
      const first = probes.first[device],
        edit = probes.edit[device];
      return (
        assess(first) === "pass" &&
        assess(edit) === "pass" &&
        JSON.stringify(first.scores) === JSON.stringify(edit.scores)
      );
    });
    item.visibleChange = item.preserved && ["desktop", "phone"].every(
      (device) => probes.first[device].afterTap !== probes.edit[device].afterTap,
    );
    item.scored = ["desktop", "phone"].every((device) =>
      probes.first[device].scores?.some(([, points]) => points > 0),
    );
    const { original, changed, cover, ...score } = item;
    results.push(score);
    return item;
  });
  return { brief, pair };
});
writeFileSync(join(directory, "scores.json"), JSON.stringify(results, null, 2));
for (const model of models) {
  const rows = results.filter((r) => r.model === model);
  console.log(model, {
    desktop: rows.filter((r) => r.first === "pass").length,
    phone: rows.filter((r) => r.firstPhone === "pass").length,
    both: rows.filter((r) => r.first === "pass" && r.firstPhone === "pass").length,
    preserved: rows.filter((r) => r.preserved).length,
    visibleChange: rows.filter((r) => r.visibleChange).length,
    scored: rows.filter((r) => r.scored).length,
  });
}
render(directory, deck, { three, player: read(new URL("player.js", import.meta.url)) });
