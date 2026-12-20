# Lantern Bay

[Play with friends](https://do-runtime-tabletop.alexmnahas.workers.dev/). Take a seat, send the invite link to one to three other players, then start. Anyone with the link can claim an open seat before the game or watch afterward. Use nicknames. Keep your browser’s site data to return. There’s no account recovery. Any other captain can skip an idle turn after two minutes.

Drag to orbit and tilt. Scroll or pinch to zoom, or select a port and press **+** to inspect it. The cube shows the whole table. Reset returns to the opening view.

## Try two openings

Start at Juniper for two timber. Light a beacon now to score, or spend one timber on a ferry to Bell Rock. With the ferry you can reach Pinewatch next turn. From round two, anyone docking at Juniper gives you a brass from Bell Rock. A visit to Bell Rock gives you a timber. Only the final stop pays out.

Watch the next bonus and the other ships. After turn order locks, each matching beacon earns one crate. If timber is next, lighting Juniper pays even if no one visits. Your second and third beacons cost more local cargo. Offer a swap before building, counter an offer, or use the market at its posted rate. Next round the fewest beacons go first, then the least cargo. Tied captains reverse their order. Everyone finishes the decisive round. Most beacons wins, then most cargo.

[Practice with Pip](https://do-runtime-tabletop.alexmnahas.workers.dev/?bay&practice) to try both sides of a negotiation. Saved tables that predate ferries keep their old prices, routes and turn order until a rematch.

## Playtest a rule

In a live match, use the pencil to pin the current turn. Write a note while the game continues. The host can open **Review crew notes** and download the comments with their original board snapshots, including nicknames, offers and settings. Only the host can read the whole notebook. Each seat can save one note per move. The table keeps up to 100 notes, ordered by game revision, and one unfinished pin per player.

**Start a new draft** opens a local Fern project with this table’s title, goal and round limit. Change one setting and share a fresh link. The old table retains its own seats and notes. There is no automatic transfer of feedback to an AI assistant.

## Build on it

**Make your own** creates a local project. Change the name, beacon goal and round limit. Play against Pip, or connect an assistant and read `guide/blueprint.md`. **Share** makes a fresh table link from those three saved settings. Open it first to host. The first seat fixes the rules for the entire table. **Download project** includes custom code and the room router for your own Cloudflare deployment.

- [rules.ts](../starter/bay/src/rules.ts) decides every move. Keep port IDs stable for saved games. Everyone finishes the decisive round. The opening has no resource bonus because the first captain otherwise gets first choice of the only bonus dock.
- [Harbor](../starter/bay/server/agent.ts) runs one [Agent](https://developers.cloudflare.com/agents/) per table. Commands carry the last seen revision. The server looks up the seat in SQLite and commits at most one move at that revision. WebSocket clients receive public snapshots. A reconnect fetches the current state without repeating the last command.
- [Board.tsx](../starter/bay/src/Board.tsx) displays the pieces in [React Three Fiber](https://r3f.docs.pmnd.rs/api/canvas). [Camera.tsx](../starter/bay/src/Camera.tsx) projects each port’s HTML button through the camera as it moves. [terrain.ts](../starter/bay/src/terrain.ts) builds a tiled board and a flat chart for browsers without WebGL. They share the ports and sailing lanes in the referee.
- The harbor, logo, captain portraits, buttons and parchment in [art](art/) were created with OpenAI image generation. [art.css](art.css) embeds the WebP files so the game, preview and exported projects share the same artwork. Button text and controls remain accessible HTML.

## Rebuild the pieces

Use Python 3.11, `bpy==4.5.3` and `numpy<2`. Download [Kay Lousberg’s Medieval Hexagon Pack](https://github.com/KayKit-Game-Assets/KayKit-Medieval-Hexagon-Pack-1.0/tree/84fa4e91af6a88989be7c99e0891cede11f2ca38) and [the 3DBenchy STL](https://commons.wikimedia.org/wiki/File:3DBenchy.stl). Both are CC0. From the example root run the following with the extracted paths.

```sh
python bay/models.py /path/to/addons/kaykit_medieval_hexagon_pack/Assets/gltf /path/to/3DBenchy.stl
```

[Blender](https://docs.blender.org/api/current/) samples KayKit’s texture atlas for the houses, mills, mine and scenery. The tug is a reduced, recolored adaptation of [#3DBenchy](https://www.3dbenchy.com/license/) by Daniel Norée for Creative Tools. Use the original STL for printer calibration. The generated meshes ship inside the example and exported projects.

## Verify from examples/vibe-platform

With the repository and SDK dependencies installed, run the first two commands in one terminal and the last in a second.

```sh
VITE_BAY=1 pnpm build
pnpm exec wrangler dev -c bay/wrangler.jsonc --local --port 8796
node bay/e2e.mjs
```

The browser test negotiates a ferry in a rematch and checks its shortcut and payout after reload. It creates two unlisted tables on the selected host. It disconnects a touch client, races two accepts while a player takes a note, verifies the host receives the earlier position, compares the finished match to the referee, opens a rematch, edits via WebMCP and downloads the result. To check a self-hosted ZIP, save it with `BAY_ZIP=/tmp/bay.zip node bay/e2e.mjs`. Unzip, install dependencies, run Wrangler on port 8797 and use `TABLE_ONLY=1 node bay/e2e.mjs http://127.0.0.1:8797`. The ordinary `pnpm e2e` suite covers practice and two to four seats without a deployment.
