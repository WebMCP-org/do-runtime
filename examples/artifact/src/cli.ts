import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";
import { connect, sessions, openSession } from "./relay.ts";
import { session } from "./session.ts";
import { copy } from "./copy.ts";
import { bash, listAssets, type Client } from "./contract.ts";

const help = `artifact connect --origin <builder origin>
artifact ls
artifact [--session <id>] cp <file> :src/<name>  (also :server, either direction)
artifact [--session <id>] cp <file> :assets/<name> [--revision <n>] [--id <uuid>]
artifact [--session <id>] cp :assets/<name> <file>
artifact [--session <id>] rm :assets/<name> [--revision <n>]
artifact [--session <id>] receipt <uuid>
artifact [--session <id>] bash <script> [--stdin]
artifact tools
artifact [--session <id>] call <tool> [--args <json>]
artifact [--session <id>] watch
artifact [--session <id>] mcp`;

const flags: Record<string, string[]> = {
  connect: ["origin"],
  ls: [],
  tools: [],
  cp: ["session", "revision", "id"],
  rm: ["session", "revision"],
  bash: ["session", "stdin"],
  call: ["session", "args"],
  receipt: ["session"],
  watch: ["session"],
  mcp: ["session"],
};

async function call(project: Client, name: string, args = "{}") {
  const input: unknown = JSON.parse(args);
  if (name === bash.name) return await project.bash(bash.inputSchema.parse(input));
  if (name === listAssets.name) {
    listAssets.inputSchema.parse(input);
    return await project.listAssets();
  }
  throw Error("Unknown tool. Run artifact tools.");
}

async function main() {
  const {
    positionals: [command, from, to, extra],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: {
      origin: { type: "string" },
      session: { type: "string" },
      revision: { type: "string" },
      id: { type: "string" },
      help: { type: "boolean", short: "h" },
      args: { type: "string" },
      stdin: { type: "boolean" },
    },
  });
  if (!command || values.help) return console.log(help);
  if (!Object.hasOwn(flags, command) || extra !== undefined) throw Error(help);
  for (const [flag, value] of Object.entries(values)) {
    if (!flags[command]!.includes(flag) || value === "")
      throw Error(`Invalid --${flag} for ${command}.`);
  }
  if (values.revision && !/^\d+$/.test(values.revision))
    throw Error("Expected an integer revision.");
  if (command === "connect") {
    if (!values.origin || from !== undefined) throw Error(help);
    return connect(values.origin);
  }
  if (command === "ls" && from === undefined) return console.log(JSON.stringify(await sessions()));
  if (command === "tools" && from === undefined) {
    return console.log(
      JSON.stringify(
        [bash, listAssets].map(({ name, description, inputSchema }) => ({
          name,
          description,
          inputSchema: inputSchema.toJSONSchema(),
        })),
      ),
    );
  }

  const socket = await openSession(values.session);
  const project = session(socket).getRemoteMain();
  try {
    if (command === "cp" && from && to) return await copy(project, from, to, values);
    if (command === "rm" && from?.startsWith(":assets/") && to === undefined) {
      const path = "/" + from.slice(1);
      const revision =
        values.revision === undefined
          ? (await project.stat(path))?.revision
          : Number(values.revision);
      if (!revision) throw Error("No matching asset revision.");
      return await project.remove(path, revision);
    }
    if (command === "receipt" && from && !to)
      return console.log(JSON.stringify(await project.receipt(from)));
    if (command === "watch" && !from) {
      try {
        for await (const event of await project.watch()) console.log(JSON.stringify(event));
      } catch (error) {
        if (socket.readyState === WebSocket.OPEN) throw error;
        throw new Error("Disconnected from the paired tab.");
      }
      return;
    }
    if (command === "call" && from && !to)
      return console.log(JSON.stringify(await call(project, from, values.args)));
    if (command === "bash" && from && !to) {
      const stdin = values.stdin ? await text(process.stdin) : undefined;
      const result = await project.bash({ script: from, stdin });
      process.stdout.write(result.stdout);
      process.stderr.write(result.stderr);
      process.exitCode = result.exitCode;
      return;
    }
    if (command === "mcp" && !from) {
      const { stdio } = await import("./mcp.ts");
      return await stdio(project, socket);
    }
    throw Error(help);
  } finally {
    project[Symbol.dispose]();
    socket.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
