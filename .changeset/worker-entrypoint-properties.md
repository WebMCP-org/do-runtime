---
"@mcp-b/do-runtime": patch
---

Respect inherited `ctx` and `env` accessors when constructing Worker, Workflow and Durable Object entrypoints. Close raw WebSockets cleanly after a successful final write and preserve the shared shutdown error when an RPC callback cannot enter the actor.
