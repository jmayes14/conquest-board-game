# Project rules
- Original game only: do not copy Risk's (or any game's) name, map, art or text. Same genre and mechanics are fine.
- Keep game rules in `js/game.js` as pure functions on a plain state object; no DOM or Three.js there (needed for multiplayer).
- Plain, simple language in all player-facing text; the creator is new to this genre.
- Never commit secrets (Firebase config keys stay out of git unless they are public web keys and the user agrees).
- Real people (leaders, CEOs) are used by name at the user's request. Keep them in one data file with an "as of" date, and verify them with a current source before adding; they change.
- Map politics: follow UN positions where countries disagree (e.g., Crimea is part of Ukraine), and write each such choice down in README.md.
