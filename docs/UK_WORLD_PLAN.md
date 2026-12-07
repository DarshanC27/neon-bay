# Real UK as the Neon Bay map

Goal: the real United Kingdom (OpenStreetMap roads, buildings, parks and water) replaces the made-up grid map
in the main game (`index.html`). All gameplay stays: heroes, cars, police, missions, jobs, phone, saves,
multiplayer. `earth.html` was the prototype; its streamer moves into the game and the grid city is retired.

Realism target: a modern open-world look and believable cars. A browser game on built-in laptop graphics can move
a long way towards that, but it has to hold 60 fps, so detail comes from textures, lighting and shaders before
geometry.

## Facts the design rests on

- Game units: about 6 units per metre (a car is ~30 units long; HUD km/h = units/s x 0.6). The UK at 6 u/m is
  ~6 million units across, too large for GPU float precision, so the world **recentres** under the player.
- The sim uses (x, y, z) with z up; three.js uses (X = x, Y = z, Z = y). OSM local frame: x east, z south, metres.
- The game is **flat**: `W.groundAt` returns 0 except on top of solids. Terrain comes later (stage 7).
- Traffic, police and GPS assume an **axis-aligned grid** of junction nodes (`W.nodes`, lanes found with
  `Math.sign(dx)`). Real roads are polylines at any angle, so they need a polyline road graph and lane follower.
- `earth/osm_world.js` + `earth/osm_worker.js` use only core three.js APIs that r159 has, and the worker returns
  plain arrays, so they port into the global-script game with small changes.

World API the rest of the game uses (count of uses outside `world.js`): places 20, nodes 19, nearestNode 19,
groundAt 18, SIZE 14, pointBlocked 12, buildings 12, randomLanePoint 10, tokens 9, pois 9, N 8, ramps 7,
districtAt 7, cityAt 7, helipads 6, decor 6, tileAt 5, marinas 5, then smaller ones.

## Stages (each one playable, tested and published; the UK runs behind `?world=uk` until stage 6)

1. **UK streamer in the game.** Port the OSM streamer as a global script in game units; spawn on a real road in
   central London; walk and drive on flat ground; building walls block; recentring shifts every entity.
2. **Road graph + traffic.** Junction graph from OSM road lines (shared vertices), left-hand lanes, one-ways;
   `nearestNode` / `nodePath` / `route` / `lanePointNear` / `randomLanePoint` on it; traffic and police follow
   polylines; traffic lights at real junctions.
   *Status 2026-12-07:* road graph, left-hand traffic, police and ambulance routing, A* routes and lights
   (one set per ~60 m at main-road junctions) are in. Pedestrians on the real map still to come (footpath graph).
3. **Places.** Real hospitals, police stations, fuel, car parks from OSM; the game's shops, safehouse and dealer
   placed at real spots near the start; `cityAt` / `districtAt` from real place names.
   *Status 2026-12-07:* done. Game places at fixed real spots (snapped to the pavement), nearest real hospital and
   police station from OSM (respawn lands there), bank/casino/hideout/getaway for jobs, `G.ukWorld.places()` for the
   map. Road ends across tile seams and simplified junctions are joined (93% of the loaded network reachable).
4. **Map and GPS.** Minimap and full map drawn from the real roads; waypoints route along them.
5. **Missions, jobs, races, multiplayer** re-anchored to UK places (shared lat/lon so players meet).
   *Status 2026-12-07 (5a):* all 100 campaign missions build on real streets (rooftop, swing and stunt steps become
   street ones there), the ten mission givers stand at real London spots, three street races are made from the real
   roads near the player (named after the street; a leg with no road route drops the race), and mission targets
   move with the map when it recentres. The road network now labels its connected pieces, so a route search between
   two of them fails at once.
   *Status 2026-12-07 (5b):* multiplayer on the real map. Positions travel in one fixed London-wide frame
   (`G.ukWorld.toShared` / `fromShared`, through lat/lon), so players whose maps are centred in different places
   still meet at the same real spot; the server and P2P host only relay, so both transports work unchanged. Grid-city
   and real-map players in one room are not drawn in each other's world. Also fixed: every ~3 km recentre was
   mistaken for a teleport and reloaded the whole map.
6. **Switch over.** UK becomes the default map; the grid city and its assets are removed.
   *Status 2026-12-07 (6):* the real UK is the default map. `?world=grid` (and an offline device or a page opened as
   a file) still plays the old city, which the older test suites pin, so it is kept, not removed, for now. People now
   walk the real pavements (both sides of residential streets up to A roads, not service alleys, motorways or bridge
   decks), take corners, keep left, stop to chat, and look both ways before crossing side streets. Long straight
   roads now get race checkpoints along them.
7. **Terrain.** Real heights for cars, people, physics and camera.
8. **Realism passes.** Facades by building type, street furniture, car bodies and paint, lighting.
