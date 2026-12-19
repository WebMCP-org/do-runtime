// The generator has no access to evaluator results. Store responses verbatim.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const games = process.env.FERN_TRACK === "games";
const briefs = JSON.parse(read(games ? "./games/briefs.json" : "./briefs.json"));
const guide = read(games ? "./games/guide.md" : "../../starter/arcade/guide.md");
const [, , directory, model, start = "1", count = "1"] = process.argv;
if (
  !directory ||
  !/^[a-z0-9][a-z0-9.-]*$/.test(model ?? "") ||
  !/^(?:[1-9]|1\d|20)$/.test(start) ||
  !/^(?:[1-9]|1\d|20)$/.test(count) ||
  +start + +count > briefs.length + 1
)
  throw new Error("Usage: node run.mjs RUN_DIR MODEL [FIRST=1] [COUNT=1], up to 20");
const output = join(directory, model);
mkdirSync(output, { recursive: true });
const stop = join(directory, "STOP");
const cwd = mkdtempSync(join(tmpdir(), "fern-brief-"));
process.on("exit", () => {
  try {
    rmdirSync(cwd);
  } catch {
    /* Leave nonempty directories intact. */
  }
});
const snapshot = join(directory, "guide.md");
if (!existsSync(snapshot)) writeFileSync(snapshot, guide, { flag: "wx" });
if (readFileSync(snapshot, "utf8") !== guide) throw Error("Changed guide requires a fresh run directory");
const digest = (input) => createHash("sha256").update(input).digest("hex");
const revision = games
  ? "Add a short burst of six golden sparks on every tap. Keep the same game, rules, points and controls. Return the full JavaScript function only."
  : "Change only the paint to #ff6633 and the tempo to 108 bpm. Preserve every other field. Return the entire JSON.";
const contract = "No tools, browsing or files. Reply directly, with no markdown or commentary.\n" + guide;
const manifest = {
  model,
  guide: digest(guide),
  briefs: digest(JSON.stringify(briefs)),
  revision,
  effort: "low",
};
const info = join(output, "run.json");
if (!existsSync(info)) writeFileSync(info, JSON.stringify(manifest), { flag: "wx" });
if (readFileSync(info, "utf8") !== JSON.stringify(manifest))
  throw new Error("Changed inputs require a fresh run directory");

async function generate(prompt) {
  const then = Date.now();
  const child = spawn(
    "codex",
    [
      "exec",
      "--ephemeral",
      "--skip-git-repo-check",
      "--sandbox",
      "read-only",
      "--ignore-user-config",
      "-c",
      'model_reasoning_effort="low"',
      "--json",
      "--model",
      model,
      "-",
    ],
    { cwd, stdio: ["pipe", "pipe", "ignore"], timeout: 150000 },
  );
  const timer = setInterval(() => {
    if (existsSync(stop)) child.kill();
  }, 500);
  let stream = "";
  child.stdout.on("data", (bytes) => {
    stream += bytes;
  });
  child.stdin.on("error", () => {});
  child.stdin.end(prompt);
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  }).finally(() => clearInterval(timer));
  const events = stream
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const items = events.filter((e) => e.type === "item.completed").map((e) => e.item);
  if (code !== 0 || items.some((i) => !["agent_message", "reasoning"].includes(i.type)))
    throw new Error(
      "Stopped on runner failure, tool use, timeout or STOP: " +
        (events.find((e) => e.type === "error")?.message ?? code),
    );
  const text = items
    .filter((i) => i.type === "agent_message")
    .map((i) => i.text)
    .join("\n");
  return { prompt: digest(prompt), ms: Date.now() - then, usage: events.find((e) => e.usage)?.usage, text };
}
for (let i = +start; i < +start + +count; i++) {
  const prompt = contract + "\n" + briefs[i - 1][0];
  let first;
  for (const stage of ["first", "edit"]) {
    if (existsSync(stop)) throw new Error("STOP");
    const path = join(output, i + "-" + stage + ".json");
    const task = stage === "first" ? prompt : prompt + "\nPrevious answer:\n" + first + "\n" + revision;
    if (!existsSync(path)) {
      const record = await generate(task);
      writeFileSync(path, JSON.stringify(record), { flag: "wx" });
      console.log(model, i, stage, record.ms, "ms");
    }
    const saved = JSON.parse(readFileSync(path));
    if (saved.prompt !== digest(task)) throw new Error("Prompt mismatch");
    first = saved.text;
  }
}
