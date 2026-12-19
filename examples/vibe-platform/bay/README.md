# Lantern Bay

[Play with friends](https://do-runtime-lantern-bay.alexmnahas.workers.dev/). Take a seat, send the invite link to one to three other players, then start. Anyone with the link can claim an open seat before the game or watch afterward. Use nicknames. Keep your browser’s site data to return. There’s no account recovery. Any other captain can skip an idle turn after two minutes.

## Build on it

**Make your own** creates a local project. Change the name, beacon goal and round limit. Play against Pip, or connect an assistant and read `guide/blueprint.md`. **Share** makes a fresh table link from those three saved settings. Open it first to host. The first seat fixes the rules for the entire table. **Download project** includes custom code and the room router for your own Cloudflare deployment.

- [rules.ts](../starter/bay/src/rules.ts) decides every move. Keep port IDs stable for saved games. Everyone finishes the decisive round. The opening has no resource bonus because the first captain otherwise gets first choice of the only bonus dock.
- [Harbor](../starter/bay/server/agent.ts) runs one [Agent](https://developers.cloudflare.com/agents/) per table. Commands carry the last seen revision. The server looks up the seat in SQLite and commits at most one move at that revision. WebSocket clients receive public snapshots. A reconnect fetches the current state without repeating the last command.
- [Board.tsx](../starter/bay/src/Board.tsx) renders the original [Blender](https://docs.blender.org/api/current/) pieces with [React Three Fiber](https://r3f.docs.pmnd.rs/api/canvas). To regenerate the packed meshes, run `python bay/models.py` with Python 3.11, `bpy==4.5.3` and `numpy<2`. The camera stays fixed so touch targets align with the docks.
- [terrain.ts](../starter/bay/src/terrain.ts) builds one continuous island around the ports. Change a port’s coordinates in the chart to move its dock, paths and label together. Browsers without WebGL draw a flat chart from the same mesh and routes.
- The harbor, logo, captain portraits, buttons and parchment in [art](art/) were created with OpenAI image generation. [art.css](art.css) embeds the WebP files so the game, preview and exported projects share the same artwork. Button text and controls remain accessible HTML.

## Verify from examples/vibe-platform

With the repository and SDK dependencies installed, run the first two commands in one terminal and the last in a second.

```sh
VITE_BAY=1 pnpm build
pnpm exec wrangler dev -c bay/wrangler.jsonc --local --port 8796
node bay/e2e.mjs
```

The browser test creates two unlisted tables on the selected host. It disconnects a touch client, races two accepts, compares the finished match to the referee, opens a rematch, edits via WebMCP and downloads the result. To check a self-hosted ZIP, save it with `BAY_ZIP=/tmp/bay.zip node bay/e2e.mjs`. Unzip, install dependencies, run Wrangler on port 8797 and use `TABLE_ONLY=1 node bay/e2e.mjs http://127.0.0.1:8797`. The ordinary `pnpm e2e` suite covers practice and two to four seats without a deployment.
