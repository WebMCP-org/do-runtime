import { defineCommand } from "just-bash/browser";

// The shell operates on a private copy of the project. Check every hunk and path
// before writing even to that copy, so a caught failure cannot apply half a patch.
function update(text: string, hunks: string[]): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(eol);
  let next = 0;
  while (hunks.length) {
    const header = hunks.shift()!;
    if (!/^@@(?: |$)/.test(header)) throw new Error("Expected @@ before changed lines");
    const anchor = header.slice(2).trim();
    if (anchor) {
      const at = lines.indexOf(anchor, next);
      if (at < 0) throw new Error(`Missing anchor: ${anchor}`);
      next = at;
    }
    const before: string[] = [];
    const after: string[] = [];
    while (hunks.length && !hunks[0]!.startsWith("@@")) {
      const line = hunks.shift()!;
      if (!/^[ +\-]/.test(line)) throw new Error("Prefix each line with a space, + or -");
      if (line[0] !== "+") before.push(line.slice(1));
      if (line[0] !== "-") after.push(line.slice(1));
    }
    if (!before.length) throw new Error("Include an unchanged line to locate the insertion");
    const matches = lines.flatMap((line, i) =>
      i >= next && line === before[0] && before.every((v, j) => lines[i + j] === v) ? [i] : [],
    );
    if (matches.length !== 1) throw new Error("Patch context missing or ambiguous. Read the file again.");
    const at = matches[0]!;
    lines.splice(at, before.length, ...after);
    next = at + after.length;
  }
  return lines.join(eol);
}

export const applyPatch = defineCommand("apply_patch", async (args, { fs, stdin, cwd }) => {
  try {
    // just-bash passes pipeline input as bytes in a Latin-1 string.
    const input = new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(String(stdin), (c) => c.charCodeAt(0)),
    );
    const lines = input.trimEnd().split(/\r?\n/);
    if (
      args.length ||
      lines.shift() !== "*** Begin Patch" ||
      lines.pop() !== "*** End Patch" ||
      !lines.length
    )
      throw new Error("Pass a *** Begin Patch … *** End Patch block on stdin");
    const changes = new Map<string, string | null>();
    while (lines.length) {
      const header = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(lines.shift()!);
      if (!header) throw new Error("Expected an Add, Update or Delete File header");
      const path = fs.resolvePath(cwd, header[2]!);
      if (!path.startsWith("/project/") || changes.has(path))
        throw new Error(`Invalid or repeated path: ${path}`);
      const body: string[] = [];
      while (lines.length && !lines[0]!.startsWith("*** ")) body.push(lines.shift()!);
      if (header[1] === "Add") {
        if (await fs.exists(path)) throw new Error(`File already exists: ${path}`);
        if (body.some((line) => !line.startsWith("+"))) throw new Error("Prefix added lines with +");
        changes.set(path, body.map((line) => line.slice(1) + "\n").join(""));
      } else {
        const original = await fs.readFile(path);
        if (header[1] === "Delete" ? body.length : !body.length) throw new Error(`Invalid patch for ${path}`);
        changes.set(path, header[1] === "Delete" ? null : update(original, body));
      }
    }
    for (const [path, content] of changes) {
      if (content === null) await fs.rm(path);
      else {
        await fs.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
        await fs.writeFile(path, content);
      }
    }
    return { exitCode: 0, stdout: [...changes.keys()].join("\n") + "\n", stderr: "" };
  } catch (error) {
    return { exitCode: 1, stdout: "", stderr: `apply_patch: ${String(error)}\n` };
  }
});
