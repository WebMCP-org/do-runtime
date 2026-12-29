---
"agents": patch
---

`addMcpServer` accepts an `oauthClient` registered ahead of time, for MCP
servers whose authorization server has no dynamic client registration. The
client is stored when the server is first added, so remove the server to change
it. `MCPServer["state"]` declares the `not-connected` value it already sends.
