# Archipelago (working title)

A 3D, browser-based strategy board game for a final class project. Players
control armies on hex-tile islands, attack neighbors with dice, and try to
take over the whole map. The genre is territory conquest; the map, look,
name and twist are original.

## Run it
Uses JavaScript modules, so it needs a tiny local web server (opening the file directly won't work):

    cd ~/conquest-board-game
    python3 -m http.server 8771

Then open http://localhost:8771. Add `#watch` to the URL to watch three computers play.

## Files
- `js/map.js` builds the islands, territories and sea routes (plain data)
- `js/game.js` the rules; the whole game is one plain state object (ready for online play)
- `js/ai.js` the computer opponent
- `js/board3d.js` the 3D board (Three.js 0.160 from jsDelivr)
- `js/main.js` panels, clicks and turn flow

## Roadmap
1. Twist + theme (not chosen yet)
2. ~~3D board~~ (prototype done)
3. ~~Core rules: reinforce, attack, move~~ (done)
4. Twist rules
5. Online multiplayer (plan: Firebase, room codes)
6. Polish: sound, 3D dice, start screen art
7. Publish (GitHub Pages)
