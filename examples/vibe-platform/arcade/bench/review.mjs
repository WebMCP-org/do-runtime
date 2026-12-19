// Build a private, offline scorecard. Only validated, non-executable courses can leave it.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomInt, createHash } from "node:crypto";
import { validCourse } from "../../starter/arcade/src/course.ts";

const read = (path) => readFileSync(path, "utf8");
if (import.meta.main) {
  const [directory, base = "http://127.0.0.1:8793"] = process.argv.slice(2);
  const origin = new URL(base);
  if (!["http:", "https:"].includes(origin.protocol)) throw Error("Use a browser URL");
  const json = (name) => JSON.parse(read(join(directory, name)));
  const briefs = JSON.parse(read(new URL("briefs.json", import.meta.url)));
  const scores = json("scores.json");
  const plays = json("browser.json");
  const models = [...new Set(scores.map((r) => r.model))];
  if (models.length !== 2) throw Error("A blind pair requires two models");
  const deck = briefs.map(([brief], index) => {
    const n = index + 1;
    const pair = models.map((model) => {
      const same = (r) => r.n === n && r.model === model;
      const { first, edit, preserved } = scores.find(same);
      const play = (device) => plays.find(same)?.[device] ?? "untested";
      function link(stage) {
        const data = json(join(model, n + "-" + stage + ".json"));
        let course;
        try {
          course = JSON.parse(data.text);
        } catch {
          return;
        }
        if (validCourse(course))
          return origin.origin + "/?arcade#solo." + encodeURIComponent(JSON.stringify(course));
      }
      return {
        model,
        n,
        first,
        edit,
        preserved,
        keyboard: play("keyboard"),
        touch: play("touch"),
        replay: play("replay"),
        original: link("first"),
        changed: link("edit"),
      };
    });

    return { brief, pair };
  });
  render(directory, deck);
}

export function render(directory, deck, game) {
  for (const entry of deck) if (randomInt(2)) entry.pair.reverse();
  const key = createHash("sha256").update(JSON.stringify(deck)).digest("hex").slice(0, 16);
  const data = JSON.stringify({ deck, key, game }).replaceAll("<", "\\u003c");
  writeFileSync(
    join(directory, "review.html"),
    read(new URL("review.html", import.meta.url)).replace("/*DATA*/", () => data),
    { flag: "wx" },
  );
}
