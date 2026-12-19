# What counts as one shot?

I screened the two [Flowith games](https://github.com/flowith-ai/awesome-gpt-6.3-astra/blob/main/cases/games.md)
[index pages](https://github.com/flowith-ai/awesome-gpt-6.3-astra/blob/main/cases/games-2.md) on December 19, 2026.
Across 343 unique post links, 61 descriptions mentioned “one shot”, “one prompt” or “single prompt” (including hyphenated forms). The index marked 31 live demos and one code link.
Those are catalog labels. A playable build can have source elsewhere. The sample favors public successes and gives no denominator of failed runs.

## Nine posts checked directly

| Example | What the creator reports or links |
| --- | --- |
| [Racing](https://x.com/skirano/status/2131468244158726622) | One user prompt, a 24-hour run. Internal retries unknown. |
| [Destruction](https://x.com/mattshumer_/status/2131474253505573013) | Single-shot claim with something to play, no attempt log. |
| [Character game](https://x.com/TokenGremlin/status/2131546330287784256) | About 50 minutes, 80 Blender meshes and rigging via Python. |
| [Follow-up demo](https://x.com/TokenGremlin/status/2132062028676112460) | Explicitly two prompts. |
| [Pirate battle](https://x.com/akakuma0219/status/2131561938668945746) | Roughly 20 minutes using Three.js. |
| [Blender game](https://x.com/kimmonismus/status/2131522912675156443) | One prompt plus a follow-up, 35 Blender models. |
| [Hard Dock](https://x.com/looper_in_time/status/2132028190524621077) | Public [source](https://github.com/sepehr071/interstellar-tars) and demo. The [next commit](https://github.com/sepehr071/interstellar-tars/commit/38478242d41a880c4dc0af66e6767fe7bb0457d9) changes mobile rendering and touch. |
| [Connected tools](https://x.com/createdbyjannn/status/2133651426736030184) | A 25-minute one-shot claim with 3D AI Studio connected. |
| [Unreal preview](https://x.com/xikhar/status/2131710174582960467) | Twelve hours with Blender, fal and Unreal. |

## What we can reproduce

[VibeGamer publishes prompts](https://vibegamer.io/blog/gpt-6-3-astra-threejs-3d-game) and distinguishes effort settings.
[OpenShanshui](https://github.com/flowith-ai/OpenShanshui) ships an MIT-licensed art pipeline. [Stay Tuned](https://github.com/kevintngo/stay-tuned) includes a runnable build and source.
[Sunflower Drive](https://github.com/sepehr071/sunflower-drive/commits/main/) added flight and [mobile performance changes](https://github.com/sepehr071/sunflower-drive/commit/b8557823506432f87f5dba317ac485f6570492c5).
[Hotwire Bay](https://github.com/KostiKoNeuro/hotwire-bay) credits multiple models. [Heirloom Downs](https://github.com/ThatMattCat/heirloom-downs/commit/6b507f069ee9af6a2a4876dc7dd2e9841d8d1fb4) even records an independent benchmark review.

None of the nine posts established a complete first-output history. A single commit can contain days of work. A later patch says nothing about the prompt count before release. Public source alone grants no license to reuse it. Fern uses original assets.

For Fern, record the first unmodified answer, the time, tools, starting assets and each subsequent intervention. Show the first build alongside the revision. Judge mobile controls again after the edit. Separate a model composing a course from a model creating all the art, systems and controls.
