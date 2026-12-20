# Multiplayer playtest

Start with the action a newcomer should take. Give it a visible target, an instruction short enough to read during play, and instant feedback. Show what an irreversible move costs before committing. Check 320 × 568, landscape, keyboard, touch and reduced motion.

Keep legal moves and payouts in one referee. Identify seats on the server. Read the latest state after parsing input, validate the turn and commit before yielding. Reject stale and duplicate moves. Broadcast public snapshots only. A reconnect must recover from a snapshot without replaying old actions or effects.

Try two separate browser contexts. Race two moves, refresh mid-round, close the creator and return, then finish a rematch. Check a third viewer cannot score. Keep old saves and rule versions playable. For balance, replay the same seeds across seats and alternative openings. Ask humans whether the outcome feels fair.
