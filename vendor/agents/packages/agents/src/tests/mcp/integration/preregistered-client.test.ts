import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  connectAuthorized,
  newAgent,
  restartAgent,
  useOAuthMcpServer
} from "./harness";
import { CLIENT_ORIGIN, MCP_URL } from "./oauth-mcp-server";

const server = useOAuthMcpServer();
const clientId = "registered-ahead";

describe("An MCP server added with an OAuth client registered ahead of time", () => {
  it("authorizes as that client without registering one", async () => {
    // A server without dynamic client registration.
    server.options.registrationStatus = 404;
    const agent = await newAgent();

    const id = await connectAuthorized(agent, server, undefined, {
      oauthClient: { clientId }
    });

    expect(server.tokenRequests[0].get("client_id")).toBe(clientId);
    expect(server.registrationAttempts()).toBe(0);
    expect(await agent.callServerTool(id, "read")).toEqual({
      ok: true,
      text: "read it"
    });
  });

  it("asks the user as that client after a restart", async () => {
    server.options.registrationStatus = 404;
    server.options.up = false;
    const agent = await newAgent();
    await agent.connectServer(MCP_URL, {
      callbackHost: CLIENT_ORIGIN,
      oauthClient: { clientId }
    });
    const [id] = await agent.serverIds();

    const woken = await restartAgent(agent);
    server.options.up = true;
    const reconnected = await woken.reconnect(id);

    if (reconnected.state !== "authenticating") {
      throw new Error(`expected a link, got ${JSON.stringify(reconnected)}`);
    }
    expect(new URL(reconnected.authUrl).searchParams.get("client_id")).toBe(
      clientId
    );
    expect(server.registrationAttempts()).toBe(0);
  });

  it("presents the client's secret, and a new one once the server is closed and added again", async () => {
    server.options.tokenEndpointAuthMethods = ["client_secret_post"];
    const agent = await newAgent();
    const id = await connectAuthorized(agent, server, undefined, {
      oauthClient: { clientId, clientSecret: "first" }
    });

    await agent.closeNow(id);
    server.revokeAccessTokens();
    const added = await agent.connectServer(MCP_URL, {
      callbackHost: CLIENT_ORIGIN,
      oauthClient: { clientId, clientSecret: "second" }
    });

    // The refresh token outlives the change, so nobody is asked again.
    expect(added).toEqual({ id, state: "ready" });
    expect(
      server.tokenRequests.map((request) => request.get("client_secret"))
    ).toEqual(["first", "second"]);
  });

  it("stores nothing for a server it refuses", async () => {
    const agent = await newAgent();
    const oauthClient = { clientId, clientSecret: "its-secret" };

    expect(await agent.connectServer(MCP_URL, { oauthClient })).toEqual({
      state: "error",
      message: expect.stringContaining(
        "oauthClient needs an OAuth callback URL"
      )
    });
    expect(
      await agent.connectServer("https://10.0.0.5/mcp", {
        callbackHost: CLIENT_ORIGIN,
        oauthClient
      })
    ).toEqual({
      state: "error",
      message: expect.stringContaining("Blocked URL")
    });

    expect(await agent.serverIds()).toEqual([]);
    const stored = await runInDurableObject(agent, (_agent, { storage }) =>
      storage.list({ prefix: "/" })
    );
    expect([...stored.keys()]).toEqual([]);
  });
});
