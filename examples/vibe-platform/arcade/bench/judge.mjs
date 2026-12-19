import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { readCourse, validCourse, replay } from "../../starter/arcade/src/course.ts";

const briefs = JSON.parse(readFileSync(new URL("./briefs.json", import.meta.url)));
const [directory] = process.argv.slice(2);
const results = [];
let comparison;

function grade(course, [, world, length, goal]) {
  if (!validCourse(course)) return "format or reachability";
  if (course.world !== world || course.rows.length !== length) return "setting or length";
  const rows = course.rows;
  const path = rows.map((row) => row.indexOf("*")).join("");
  if (replay(course, path)?.stars !== length) return "unplayable";
  const first = path.slice(0, length / 2).split("");
  const second = path.slice(length / 2);
  const match = {
    edges: path.includes("0") && path.includes("4") && path.endsWith("2"),
    kit: rows[7].includes("+") && rows.join("").split("+").length === 2,
    safe: !/[04]/.test(path) && !rows.join("").includes("X"),
    mirror: first.map((lane) => 4 - Number(lane)).join("") === second,
    dance: !/(.)\1/.test("2" + path),
    calm: !rows.slice(-4).join("").includes("X") && rows.join("").split("X").length > 6,
    reverse: first.reverse().join("") === second,
  };
  return match[goal] ? "pass" : goal;
}

for (const model of readdirSync(directory, { withFileTypes: true })
  .filter((f) => f.isDirectory())
  .map((f) => f.name)) {
  const read = (file) => JSON.parse(readFileSync(join(directory, model, file)));
  const run = read("run.json");
  const inputs = [run.guide, run.briefs, run.effort, run.revision];
  if (comparison && !isDeepStrictEqual(comparison, inputs)) throw Error("Mixed run inputs");
  comparison = inputs;
  if (model !== run.model) throw new Error("Wrong model directory");
  for (let n = 1; n <= briefs.length; n++) {
    const caseRow = { model, n };
    let original;
    for (const stage of ["first", "edit"]) {
      let record;
      try {
        record = read(n + "-" + stage + ".json");
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
        caseRow[stage] = "missing";
        continue;
      }
      caseRow[stage + "Ms"] = record.ms;
      let course;
      try {
        course = JSON.parse(record.text);
      } catch {
        caseRow[stage] = "invalid JSON";
        continue;
      }
      caseRow[stage] = grade(course, briefs[n - 1]);
      if (stage === "first") {
        original = course;
        caseRow.studio = grade(readCourse(course), briefs[n - 1]);
      } else
        caseRow.preserved = Boolean(
          original && isDeepStrictEqual(course, { ...original, paint: "#ff6633", bpm: 108 }),
        );
    }
    results.push(caseRow);
  }
}
for (const model of new Set(results.map((r) => r.model))) {
  const rows = results.filter((r) => r.model === model);
  const passed = rows.filter((r) => r.first === "pass");
  console.log(model, {
    first: passed.length,
    studio: rows.filter((r) => r.studio === "pass").length,
    edited: passed.filter((r) => r.preserved && r.edit === "pass").length,
    missing: rows.filter((r) => r.first === "missing" || r.edit === "missing").length,
    failures: rows.filter((r) => r.first !== "pass" && r.first !== "missing").map((r) => [r.n, r.first]),
  });
}
writeFileSync(join(directory, "scores.json"), JSON.stringify(results, null, 2));
