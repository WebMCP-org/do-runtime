import { devDependencies } from "../../package.json";
import { installWebMCP } from "@w3c/webmcp-polyfill";
import { bash, listAssets, toolReport, type Report, type Script } from "../../../artifact/src/contract";
import type { AssetStore } from "../assets";

export async function registerWorkspace(run: (input: Script, signal: AbortSignal) => Promise<Report>, assets: AssetStore) {
  installWebMCP();
  if (!document.modelContext) return false;
  await document.modelContext.registerTool({
    name: bash.name,
    description: bash.description,
    inputSchema: bash.inputSchema.toJSONSchema(),
    annotations: { readOnlyHint: false, untrustedContentHint: true },
    execute: async (input, { signal }) => toolReport(await run(bash.inputSchema.parse(input), signal)),
  });
  await document.modelContext.registerTool({
    name: listAssets.name,
    description: listAssets.description,
    inputSchema: listAssets.inputSchema.toJSONSchema(),
    annotations: { readOnlyHint: true },
    execute: () => assets.list(),
  });
  return true;
}

// A relay is optional. Never start loopback discovery just because someone opened the site.
export function setupRelay() {
  const button = document.querySelector<HTMLButtonElement>("#relay")!;
  const status = document.querySelector<HTMLElement>("#relayStatus")!;
  const port = document.querySelector<HTMLInputElement>("#relayPort")!;
  const config = document.querySelector<HTMLElement>("#relayConfig")!;
  const copy = document.querySelector<HTMLButtonElement>("#copyConfig")!;
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(config.textContent ?? "");
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Select the configuration above to copy it";
    }
  };
  function updateCommand() {
    const args = [
      "-y",
      "@mcp-b/webmcp-local-relay@" + devDependencies["@mcp-b/webmcp-local-relay"],
      "--widget-origin",
      location.origin,
      "--port",
      String(port.valueAsNumber),
    ];
    copy.disabled = button.disabled = !port.validity.valid;
    copy.textContent = "Copy configuration";
    config.textContent = button.disabled
      ? "Choose a port from 1024 to 65535."
      : JSON.stringify({ mcpServers: { fern: { command: "npx", args } } }, null, 2);
    document.querySelector("#relayCommand")!.textContent = button.disabled ? "" : ["npx", ...args].join(" ");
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
