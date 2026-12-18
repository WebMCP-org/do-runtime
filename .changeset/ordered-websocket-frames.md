---
"@mcp-b/do-runtime": minor
---

Keep Blob sends in order with text, binary views and close. Classic WebSocket pairs now deliver binary frames as Blob by default. Set `binaryType = "arraybuffer"` to receive bytes. Hibernatable handlers and the MessagePort bridge continue to receive ArrayBuffer. Track queued bytes in `bufferedAmount` and reject sends after an explicit close.

Count classic sockets separately from hibernatable sockets, with a limit of 32,768 each per actor. Repeated classic `accept()` calls preserve the first `allowHalfOpen` option. A final message can be sent before answering the peer’s close.
