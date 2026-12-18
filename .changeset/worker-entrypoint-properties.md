---
"@mcp-b/do-runtime": patch
---

Respect inherited `ctx` and `env` accessors when constructing Worker, Workflow and Durable Object entrypoints. Close raw WebSockets cleanly after a successful final write and preserve the shared shutdown error when an RPC callback cannot enter the actor.

Pair sockets now require acceptance before sending or closing. A close without a status reports `1005` to both endpoints. An explicit `1005` or a reason without a code raises `InvalidAccessError`, even on a repeated close.
