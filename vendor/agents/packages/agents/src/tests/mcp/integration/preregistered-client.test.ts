import { describe, expect, it } from "vitest";
import {
  followCallback,
  newAgent,
  restartAgent,
  useOAuthMcpServer,
  type IntegrationAgent
} from "./harness";
import { CLIENT_ORIGIN, MCP_URL } from "./oauth-mcp-server";

const server = useOAuthMcpServer();

/**
 * Add the server as a client registered ahead of time, approve the link as
 * the user, and wait for the agent to be ready. Returns the server id.
 */
async function connectAs(
  agent: IntegrationAgent,
  oauthClient: { clientId: string; clientSecret?: string }
): Promise<string> {
  const added = await agent.connectServer(MCP_URL, {
    callbackHost: CLIENT_ORIGIN,
    oauthClient
  });
  if (added.state !== "authenticating") {
    throw new Error(`expected a link, got ${JSON.stringify(added)}`);
  }
  expect(new URL(added.authUrl).searchParams.get("client_id")).toBe(
    oauthClient.clientId
  );
  expect(await followCallback(server.authorize(added.authUrl))).toEqual({
    authorized: true
  });
  await agent.settle();
  return added.id;
}

describe("An MCP server added with an OAuth client registered ahead of time", () => {
  it("authorizes as that client without registering, and stays that client after a restart", async () => {
    // A server without dynamic client registration.
    server.options.registrationStatus = 404;
    const agent = await newAgent();

    const id = await connectAs(agent, { clientId: "registered-ahead" });
    expect(await agent.callServerTool(id, "read")).toEqual({
      ok: true,
      text: "read it"
    });

    // Tokens are stored under the client: a restored provider that forgot
    // which client it is would find none and ask the user again.
    const woken = await restartAgent(agent);
    await woken.settle();
    expect(await woken.callServerTool(id, "read")).toEqual({
      ok: true,
      text: "read it"
    });
    expect(server.registrationAttempts()).toBe(0);
  });

  it("presents the client's secret to the token endpoint", async () => {
    server.options.tokenEndpointAuthMethods = ["client_secret_post"];
    const agent = await newAgent();

    await connectAs(agent, {
      clientId: "registered-ahead",
      clientSecret: "its-secret"
    });

    const [exchange] = server.tokenRequests;
    expect(exchange.get("client_id")).toBe("registered-ahead");
    expect(exchange.get("client_secret")).toBe("its-secret");
  });

  it("refuses the client, and stores no server, without a callback URL", async () => {
    const agent = await newAgent();

    expect(
      await agent.connectServer(MCP_URL, {
        oauthClient: { clientId: "registered-ahead" }
      })
    ).toEqual({
      state: "error",
      message: expect.stringContaining(
        "oauthClient needs an OAuth callback URL"
      )
    });
    expect(await agent.serverIds()).toEqual([]);
  });
});
