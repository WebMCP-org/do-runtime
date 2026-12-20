# Blip!

[Play](https://do-runtime-blip.alexmnahas.workers.dev/) against Pip. Tap on green or press Space. Reload to see the score survive. Choose **Play a friend**, scan the QR on a second device and ready both players. Close the first tab while waiting. The second player can still win. Reopen the link in the original browser to reclaim the seat.

[One referee](../starter/flash/server/agent.ts) runs in a browser worker with OPFS for practice and in one SQLite Durable Object per shared room. Practice can continue offline after loading. When a private window blocks file storage, the same rules run in memory and scores reset on reload. Live rooms use alarms for signals and WebSockets for updates. A room counts the first valid tap it receives. The time includes network delay. Anyone with the link can watch. The first two browser profiles get seats. Clearing site data loses the seat.

**Remix → Open room** lets you change the game in a few taps. **Edit in Studio** creates a local project in an isolated browser with file storage. Try asking a connected assistant to “make it first to two and add purple traps.” **Share → Open room** uses the saved title, target and purple rule. To host code changes, download the project, run `pnpm install` and `pnpm run deploy:dry` in the extracted directory, then `pnpm run deploy` with your Cloudflare account. That creates a public Worker with fresh storage.

## Run locally

From `examples/vibe-platform` after installing workspace dependencies, run

```sh
VITE_BLIP=1 pnpm build
pnpm exec wrangler dev -c flash/wrangler.jsonc --local --port 8798
```

In another terminal run `node flash/e2e.mjs`. Pass an origin as the first argument to check a deployed build. Each run creates fresh rooms. `/?apps` opens the gallery. Without `VITE_BLIP=1` the gallery offers practice and editing only.
