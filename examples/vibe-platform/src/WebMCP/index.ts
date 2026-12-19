import { installWebMCP } from "@w3c/webmcp-polyfill";
import type { Script } from "../worker/terminal";
import type { Report } from "../terminal";

export async function registerWorkspace(run: (input: Script, signal: AbortSignal) => Promise<Report>) {
  installWebMCP();
  if (!document.modelContext) return false;
  await document.modelContext.registerTool({
    name: "bash",
    description:
      "Run just-bash in /project. Start with cat AGENTS.md for versioned React, Tailwind and Agent guidance. " +
      "Use heredocs or apply_patch via stdin. Exit 0 saves src/ and server/ together and runs the app in this browser. " +
      "No shell network, installs or deploy. Run project logs, project inspect or project test /api/path separately. Returns stdout, stderr, exitCode, changed.",
    inputSchema: {
      type: "object",
      properties: { script: { type: "string", minLength: 1 }, cwd: { type: "string" } },
      required: ["script"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, untrustedContentHint: true },
    execute: (input, { signal }) => run(input, signal),
  });
  return true;
}

// A relay is optional. Never start loopback discovery just because someone opened the site.
export function setupRelay() {
  const button = document.querySelector<HTMLButtonElement>("#relay")!;
  const status = document.querySelector<HTMLElement>("#relayStatus")!;
  const port = document.querySelector<HTMLInputElement>("#relayPort")!;
  function updateCommand() {
    button.disabled = !port.validity.valid;
    document.querySelector("#relayCommand")!.textContent = button.disabled
      ? "Choose a port from 1024 to 65535."
      : `npx -y @mcp-b/webmcp-local-relay@7.1.2 --widget-origin ${location.origin} --port ${port.valueAsNumber}`;
  }
  port.oninput = updateCommand;
  updateCommand();
  button.onclick = () => {
    port.disabled = button.disabled = true;
    const embed = document.createElement("script");
    embed.dataset.relayPort = String(port.valueAsNumber);
    embed.src = "/relay/embed.js";
    embed.onload = () => {
      status.textContent =
        "Relay enabled. Run webmcp_list_sources in your client to verify the connection. Reload to disconnect.";
    };
    embed.onerror = () => {
      status.textContent = "Could not load the relay.";
      port.disabled = button.disabled = false;
    };
    document.head.append(embed);
  };
}
