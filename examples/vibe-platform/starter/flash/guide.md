# Blip!

Edit server/config.ts first. Keep the JSON literal and semicolon. title is 1–18 characters, goal is 1–9, decoys turns on purple traps. Try “sometimes flash purple and subtract two on a tap” by setting decoys to true.

Read src/rules.ts for the public contract and server/referee.ts for scoring. server/agent.ts stores matches and schedules signals. It runs in a browser worker for practice and one Durable Object per live room. Keep credentials and future times server-side. Both readiness signals use one turn. Only the actual green signal wins it.

Run project test /api/practice and play the preview. Test an early tap and one on green. See guide/multiplayer.md. Hosted links carry the three settings. Export the project to host changes to code or art.
