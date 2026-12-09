# World Game (working title)

A 3D, browser-based strategy board game on the real world, for a final class
project. Players will be real leaders and CEOs, each with a secret objective
and a secret red line. Whoever gets closest to their objective wins. Crossing
your red line is allowed but triggers a random Fallout card, and each crossing
makes the odds worse.

## Map
- 197 countries: the 193 UN members, plus Vatican City, Palestine, Taiwan and Kosovo.
- Shapes: Natural Earth 1:50m (world-atlas@2.0.2), Equal Earth projection. Names, regions and land borders: mledoze/world-countries.
- Crimea is drawn as part of Ukraine (UN General Assembly Resolution 68/262). The source data draws it as Russian, so the build script moves it.
- **Not to scale on purpose:** crowded areas (Europe, the Balkans, the Caucasus, the Levant, the Persian Gulf, Central America and the Caribbean, West Africa, the Great Lakes, Southeast Asia) are stretched like a magnifying glass so small countries are bigger, and empty areas around them are squeezed (`tools/warp.js`). Neighbors and sea routes come from the real map, and the terrain textures are stretched the same way.
- Neighbors are real land borders, plus sea crossings under about 400 km, plus five ocean routes.
- Other land (Greenland, Western Sahara, overseas territories) is shown in gray and isn't playable.
- City lights: capitals and cities over 2.5 million people, from Natural Earth populated places v5.1.2 (Nauru has no official capital, so its light sits at its center).
- Rebuild with `npm install && npm run build-world`, which writes `data/world.json`.

## Look
**Clean board style** (current): thin country pieces in soft toy-paint colors, joined together with a thin dark line between neighbors; no mountains or trees on top (the code for them is still in `buildDecor()` and `npm run build-decor` if we ever want them back); bright water with turquoise shallows and a soft glow along the coasts; warm light. Sea routes only show for the country you point at or pick (closed routes always show in red). No blur, so the whole board stays sharp.

Earlier realistic layer, kept underneath: Realistic layer: the water has two drifting layers of ripples, reflects a sky, and shades from deep navy in open ocean to blue over the continental shelf to turquoise in the shallows. Countries show real terrain (mountains, plateaus) and land detail (desert vs. forest) under the owner's color, with rounded edges. A low northwest sun casts long shadows. Terrain textures are reprojected from NASA Blue Marble–based images in the three.js r160 examples (`npm run build-relief`).

Game board with a gold-trimmed frame on a wooden table; an ocean with shallows and foam along the coasts; chip stacks for armies; city lights that brighten with more armies; a capture effect where the new owner's color spreads in from the attacker's side, followed by sparks.

**Play it online:** https://jmayes14.github.io/conquest-board-game/

## Run it
Uses JavaScript modules, so it needs a tiny local web server (opening the file directly won't work):

    cd ~/conquest-board-game
    python3 tools/serve.py

Then open http://localhost:8771. Add `#watch` to the URL to watch three computers play.

## Getting around
A continent bar (or keys 0–7) flies the camera to each continent. Other continents fade back, and every country on the one you're viewing shows its army count. Your turn starts on your strongest continent. The attack panel lists all targets, including ones across the ocean.
Army pins: every country with 2 or more armies has a small round pin in the owner's color, with a white number and a thin white edge. Countries with just 1 army hide their pin to keep the board clean; it shows when you point at or pick the country. Tokens stay the same size on screen at any zoom, grow a little with bigger armies, and spread apart in crowded areas with a thin line back to their country. Countries are separated by thin dark gaps, like puzzle pieces: each country is pulled in slightly over a dark board layer. There are no drawn border lines. The board is flat. Hovering over a country pops it up and enlarges it, by up to about 2 times for tiny countries like Togo, Israel or Luxembourg and shows a name tag. The selected country stays raised and enlarged.

## Leaders, objectives and red lines
- **Home country:** each player is dealt a random home country from 22 big countries and plays as its real leader. It's the only country you start with (10 armies), and you get +2 armies every turn while you hold it.
- **Neutral countries:** every other country starts neutral (pale stone color) with 1–3 armies. Neutral countries never attack; you grow by capturing them. Leaders live in `js/leaders.js` with an "as of" date (checked December 4, 2026). Israel (no government formed after its October 2026 election), Spain (caretaker prime minister) and Iran (active war) are left out on purpose.
- **Secret objective:** one of 11, such as "Control the oil" (hold 5 of the 10 biggest oil producers), "Rule the sea lanes", "Take the Security Council", "Rule Africa" (half the countries there) or "Build an empire". You only see your own, by clicking **Show my secret card** on your turn.
- **Winning:** complete your objective and still hold it when your next turn starts (everyone is warned and gets one round to stop you). Otherwise, after the chosen number of rounds (10, 15 or 25), whoever is closest to their objective wins.
- **Secret red line:** one of 6, such as never attack across the sea, never attack another player in your own region, never let your home country fall, or never take more than 3 countries from other players in a turn (neutral countries don't count for those two). Crossing it is allowed; everyone is told, and it counts at most once per turn. The game warns you before an attack would cross it. Players with an island home never get the sea line, and 2-player games skip "never attack the weakest player."
- Rules live in `js/secrets.js`. Fallout cards for crossing a red line come next.

## World events
Every 3–5 rounds (random), or every round in Chaos mode, something happens. The mode is picked on the start screen.
- World events: drought, tsunami, earthquake, hurricane, pandemic, volcano, rebellion (hits the leader), recession, UN ceasefire, bumper harvest.
- Decision events: war breaks out (pick a side), oil discovered, mass protests, arms deal (offered to whoever is behind).
- Lasting effects (no region bonus, closed sea routes, ceasefire, fewer armies) show under **World news** and on the map.
- Rules live in `js/events.js`. Once alliances and CEOs exist, the war and supply-chain events will tie into them.

## Files
- `tools/build-world.js` builds `data/world.json` (run once; output is committed)
- `js/world.js` loads the world data
- `js/game.js` the rules; the whole game is one plain state object (ready for online play)
- `js/events.js` world events (pure rules)
- `js/leaders.js` real leaders by home country, with an "as of" date
- `js/secrets.js` home countries, secret objectives and red lines (pure rules)
- `js/ai.js` the computer opponent
- `js/worldboard.js` the 3D world board (Three.js 0.160 from jsDelivr)
- `js/main.js` panels, clicks and turn flow

## Roadmap
1. ~~3D board~~ (done; island prototype is in git history)
2. ~~Real-world map, 197 countries~~ (done)
3. ~~Core rules: reinforce, attack, move~~ (done)
4. Roles: ~~leaders with random home countries~~ (done); CEOs (money and deals) still to do
5. ~~Secret objectives, secret red lines~~ (done); Fallout cards still to do
6. ~~Neutral countries~~ (done: everyone starts with only their home country)
7. Online multiplayer (plan: Firebase, room codes)
8. Polish: ~~board, ocean, tokens, city lights, capture effect~~ (done); still to do: red line effect, sound, 3D dice
9. ~~Publish (GitHub Pages)~~ (done: https://jmayes14.github.io/conquest-board-game/)
