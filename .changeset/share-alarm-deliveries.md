---
"@mcp-b/do-runtime": patch
---

Share a pending or running alarm's result with duplicate deliveries for the same timestamp. A replacement time cancels only the pending delivery. Wait for the deferred deletion to flush before reporting success. Shutdown releases waiting deliveries and prevents stale cleanup from overwriting a replacement actor’s wake.
