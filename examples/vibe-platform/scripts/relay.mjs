import assert from "node:assert/strict";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

export async function testRelay(page) {
  assert.equal(await page.locator("[data-webmcp-relay]").count(), 0);
  const { origin } = new URL(page.url());
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = String(server.address().port);
  server.close();
  await once(server, "close");
  const cli = fileURLToPath(
    new URL("../node_modules/@mcp-b/webmcp-local-relay/dist/cli.mjs", import.meta.url),
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cli, "--widget-origin", origin, "--port", port],
  });
  const client = new Client({ name: "studio-e2e", version: "1" });
  try {
    await client.connect(transport);
    assert(!(await client.listTools()).tools.some((t) => t.name === "bash"));
    await page.locator("#connect").click();
    await page.locator("#desktop summary").click();
    await page.locator("#relayPort").fill(port);
    await page.locator("#relay").click();
    await page.locator("#agents").getByRole("button", { name: "Close" }).click();
    const deadline = Date.now() + 12000;
    while (!(await client.listTools()).tools.some((t) => t.name === "bash")) {
      if (Date.now() > deadline) throw new Error("Timed out waiting for relay to discover bash");
      await delay(120);
    }
    const result = await client.callTool({
      name: "bash",
      arguments: { script: "echo 'hello from stdio' > src/relay.txt && cat src/relay.txt" },
    });
    assert(!result.isError, JSON.stringify(result.content));
    assert.match(JSON.stringify(result), /hello from stdio/);
    await page.locator('[data-path="/src/relay.txt"]').waitFor();
  } finally {
    await client.close();
  }
}
