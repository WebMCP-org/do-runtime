import { Bash, InMemoryFs } from "just-bash/browser";
import { applyPatch } from "./patch";
import instructions from "../../guide/AGENTS.md?raw";
import agent from "../../guide/agent.md?raw";
import ui from "../../guide/ui.md?raw";
import cloud from "../../guide/cloud.md?raw";
import restaurant from "../../starter/restaurant/guide.md?raw";
import flash from "../../starter/flash/guide.md?raw";
import multiplayer from "../../guide/multiplayer.md?raw";
import bay from "../../starter/bay/guide.md?raw";
import arcade from "../../starter/arcade/guide.md?raw";
import game from "../../starter/game/guide.md?raw";
import { dependencies, devDependencies } from "../../package.json";

// Mount current advice for every project without changing its files or export.
const guides = {
  "/AGENTS.md": instructions
    .replace("{{react}}", devDependencies.react)
    .replace("{{agents}}", dependencies.agents)
    .replace("{{tailwindcss}}", dependencies.tailwindcss),
  "/guide/agent.md": agent,
  "/guide/ui.md": ui,
  "/guide/cloud.md": cloud,
};

export type Script = { script: string; cwd?: string };
export type Source = Record<string, string>;
export type Invocation = Script & { files: Source; kind?: string };
export type Result = {
  stdout: string;
  stderr: string;
  exitCode: number;
  changes: Record<string, string | null>;
};

const ROOT = "/project";
const output = (text: string) =>
  text.length > 64_000 ? text.slice(0, 64_000) + "\n[output truncated]" : text;

// Fresh shell per command. No host paths, network, package installation or credentials.
// Only successful text changes under /project can return to the workspace actor.
export async function execute({ files, script, kind, cwd = ROOT }: Invocation): Promise<Result> {
  files = { ...files, ...guides };
  if (kind === "flash" || kind === "bay" || kind === "game" || kind === "arcade") {
    files["/guide/multiplayer.md"] = multiplayer;
    files["/AGENTS.md"] += "\nFor shared games, read guide/multiplayer.md before changing the rules.\n";
  }
  if (kind === "flash") files["/guide/blueprint.md"] = flash;
  if (kind === "bay") files["/guide/blueprint.md"] = bay;
  if (kind === "arcade")
    files["/guide/blueprint.md"] =
      "Edit the JSON in /server/config.ts, keeping export const config = and the semicolon. Read /src/course.ts for the replay rules. Test /api/score and play the preview. Leave generated /src/fleet.ts alone.\n" + arcade;
  if (kind === "restaurant") files["/guide/blueprint.md"] = restaurant;
  if (kind === "game")
    files["/guide/blueprint.md"] = game
      .replace("{{three}}", devDependencies.three)
      .replace("{{fiber}}", devDependencies["@react-three/fiber"]);
  const fs = new InMemoryFs(
    Object.fromEntries(Object.entries(files).map(([path, text]) => [ROOT + path, text])),
  );
  const dir = fs.resolvePath(ROOT, cwd);
  if ((dir !== ROOT && !dir.startsWith(ROOT + "/")) || !(await fs.stat(dir)).isDirectory)
    throw new Error("Choose a directory in /project");
  const shell = new Bash({ fs, cwd: dir, customCommands: [applyPatch] });
  const { stdout, stderr, exitCode } = await shell.exec(script, { rawScript: true });
  const changes: Result["changes"] = {};
  if (!exitCode) {
    const paths = new Set(fs.getAllPaths());
    for (const path of Object.keys(files)) {
      if (!paths.has(ROOT + path)) changes[path] = null;
    }
    const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    for (const path of paths) {
      if (!path.startsWith(ROOT + "/")) continue;
      const stat = await fs.lstat(path);
      if (stat.isDirectory) {
        if (Object.hasOwn(files, path.slice(ROOT.length)))
          throw new Error(`Cannot replace a file with a directory: ${path}`);
        continue;
      }
      if (!stat.isFile) throw new Error(`Only regular files can be saved: ${path}`);
      const text = utf8.decode(await fs.readFileBuffer(path));
      if (text.includes("\0")) throw new Error(`Expected UTF-8 source: ${path}`);
      const key = path.slice(ROOT.length);
      if (files[key] !== text) changes[key] = text;
    }
  }
  if (Object.keys(changes).some((key) => key.startsWith("/guide/") || key === "/AGENTS.md"))
    throw new Error("AGENTS.md and guide/ are read-only.");
  return { stdout: output(stdout), stderr: output(stderr), exitCode, changes };
}
