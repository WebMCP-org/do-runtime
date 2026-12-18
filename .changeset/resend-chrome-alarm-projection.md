---
"@mcp-b/do-runtime": minor
---

Add `projectChromeAlarm` to `@mcp-b/do-runtime/browser/alarm-coordinator`. Chrome extension hosts can use it to resend a wake projection once if the service worker stops before replying. It reuses the original generation so a stale retry cannot replace a newer wake.
