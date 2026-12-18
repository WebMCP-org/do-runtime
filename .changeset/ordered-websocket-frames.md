---
"@mcp-b/do-runtime": minor
---

Keep Blob sends in order with text, binary views and close. Classic WebSocket pairs now deliver binary frames as Blob by default. Set `binaryType = "arraybuffer"` to receive bytes. Hibernatable handlers and the MessagePort bridge continue to receive ArrayBuffer. Track queued bytes in `bufferedAmount` and reject sends after an explicit close.
