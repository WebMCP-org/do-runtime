# Fern Arcade · course format 1

The engine handles 3D, collisions, keyboard and touch, audio, replays and the scoreboard.
Design an original course. Output only JSON with these fields:

- title (2–26 characters), tip (8–85 characters, one actionable hint), world ("sea", "sky" or "space"), paint (a six-digit #rrggbb hull color), bpm (integer 72–132), rows (12–40 strings).
- Each row is one beat in chronological order. Five lanes left to right. A dot is water/air, * is a collectible, X costs a heart, + restores a heart. No other characters. Example row "X..*.".
- Start in lane 3 (the center). One tap moves one lane. Make every row contain exactly one star. A perfect route can move at most one lane per beat, including the first beat. Start with two rows free of X. Use hazards sparingly, never more than three per row. Three lost hearts ends a run.
- Sea is a speedboat through islands, sky a biplane through canyons, space a shuttle through orbital debris. Put a memorable pattern in the path and give it a name. Test the pattern against the brief before answering.
