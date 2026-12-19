# Fern Arcade

[Play a race](https://do-runtime-arcade.alexmnahas.workers.dev/). Use arrows or the on-screen buttons to line up the star on each beat. Finish a challenge to send your lane choices. A second player can race the best run as a ghost. The two players can start at different times.

**Make your own** opens a local Studio project. An assistant can change the track in `server/config.ts` using the [blueprint](../starter/arcade/guide.md). The local project and standalone ZIP have their own scoreboard. **Share** copies only the validated configuration. A link grants anyone who has it access to that room. Custom TypeScript needs its own deployment.

One [Durable Object](https://developers.cloudflare.com/durable-objects/) per challenge stores the best score, layout and path. The first finisher fixes the layout. The Worker replays moves and broadcasts the best run using the [Agents SDK](https://developers.cloudflare.com/agents/). Clients cannot set points directly. Someone can still construct a perfect path without playing, so use it for friendly challenges only. No accounts, prize payouts or automated room expiry.

From this directory's parent, after the [repo setup](../../../README.md), use Node 24.

```sh
VITE_ARCADE=1 pnpm build
pnpm exec wrangler dev -c arcade/wrangler.jsonc --local --port 8793
# In another terminal, also in examples/vibe-platform
node arcade/e2e.mjs
```

Default Fern builds keep the gallery at `/`. Visit `/?arcade` for solo play. To rebuild the original craft, run `python arcade/art/fleet.py` with Blender's `bpy==4.5.3`. The vertex and face data travels with each project, including offline exports.

## Run a comparison

[Why distinguish one prompt from one attempt?](bench/RESEARCH.md) Each brief gets a fresh context and one fixed revision in another fresh context. The Codex CLI must already be signed in. Model usage counts against your plan. The generator sees the guide and request. It never receives evaluator feedback. The runner rejects tool events, times out after 150 seconds per answer, and stores verbatim output, timings, prompt hashes and token counts. It resumes matching files. Use a new directory for changed inputs.

Start with one pair. Inspect the result before queuing the rest. Touch `STOP` inside the chosen run directory to halt generation. Keep results outside the repository and public assets.

```sh
RUN=$(mktemp -d)
for model in gpt-6.3-astra gpt-6.2-sol; do
  node arcade/bench/run.mjs "$RUN" "$model" 1 1
done
# Repeat with 2 19 to finish the deck, then run against local Wrangler
node arcade/bench/judge.mjs "$RUN"
node arcade/bench/play.mjs "$RUN"
node arcade/bench/review.mjs "$RUN" http://127.0.0.1:8793
```

**Courses** isolate the [20 briefs](bench/briefs.json) from the engine. Raw success requires JSON, valid geometry, the specified setting and length, a perfect reachable path and the brief's rule. These checks cover explicit constraints and leave interpretation to reviewers. The dance check includes the initial move from center. A separate Studio score allows spaces in rows. The edit must change only speed and paint. Chromium plays every valid original, even if it missed the brief. A keyboard and a touch client use separate profiles and a shared room. Emulation cannot establish how a phone feels.

```sh
GAMES=$(mktemp -d)
for model in gpt-6.3-astra gpt-6.2-sol; do
  FERN_TRACK=games node arcade/bench/run.mjs "$GAMES" "$model" 1 1
  node arcade/bench/games/probe.mjs "$GAMES" "$model"
done
# Repeat with 2 19 before assembling the full offline review
node arcade/bench/games/report.mjs "$GAMES" gpt-6.3-astra gpt-6.2-sol
```

**Original games** give each model [20 different ideas](bench/games/briefs.json), Three.js, a camera, a timer and a tap input. The model supplies the scene and rules. The probe uses disposable workers in offline Chromium, with no Studio access. It compares four seconds idle against six timed taps in landscape and portrait. It checks for stable starting pixels, visible motion, some visual response and integer scores. It compares the frame and value of every score change after the spark edit. It also records whether each run earns a point and whether pixels change 12 frames after a tap. An unchanged zero score can pass the preservation check. Watch the game to judge rules, playability and the sparks. Treat generated code as untrusted. Keep the interactive review private and offline.

Open `review.html` in each run directory. Play both sides, score design and enjoyment, then lock to see identities. Use **Save ratings** to export locked pairs. Blank means untested. For the next experiment, change one default, rerun the same deck, inspect both improvements and regressions, and keep the simpler option when results are inconclusive. Reserve fresh briefs to check generalization. No model calls, merges or deployments run automatically.
