import { once } from "node:events";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { bash, listAssets, toolReport, type Client } from "./contract.ts";

export async function stdio(project: Client, socket: WebSocket) {
  const server = new McpServer({ name: "artifact", version: "0.0.0" });
  server.registerTool(bash.name, bash, async (input, { mcpReq: { signal } }) => {
    signal.throwIfAborted();
    const id = crypto.randomUUID();
    const cancel = () => void project.cancel(id).catch(() => socket.close());
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const result = toolReport(await project.bash(input, id));
      return {
        isError: result.exitCode !== 0,
        content: [{ type: "text", text: JSON.stringify(result) }],
      };
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  });
  server.registerTool(
    listAssets.name,
    { ...listAssets, annotations: { readOnlyHint: true } },
    async () => ({
      content: [{ type: "text", text: JSON.stringify(await project.listAssets()) }],
    }),
  );

  // A long-lived client must never silently switch tabs on disconnect.
  if (socket.readyState !== WebSocket.OPEN) throw new Error("Disconnected from the paired tab.");
  const ended = Promise.race([once(process.stdin, "end"), once(socket, "close")]);
  try {
    await server.connect(new StdioServerTransport());
    await ended;
  } finally {
    await server.close();
    process.stdin.pause();
  }
}
