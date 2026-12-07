# Neon Bay: development plan (real London, free, in the browser)

Decided 2026-12-07 with the owner: **use everything that is free and build the best game possible.** The game stays
a browser game (plays from the link, on phones, with multiplayer). No paid services, no API keys, no card.
`docs/UK_WORLD_PLAN.md` holds the detail of the map port (stages 1-8); this file is the whole-game plan above it.

## 1. The target, honestly

"As real as life" means: a player who knows London recognises the street they are on, and a screenshot reads as a
place, not as boxes. A browser on built-in laptop graphics cannot render photoreal scans (that needs a paid tile
service and a strong graphics card), so realism comes from **getting real things right** (real streets, real
landmarks, real building types, real light for the real time of day, real traffic rules), then from textures,
lighting and sound, and only last from polygons.

Where we are (screenshot of Trafalgar Square, 2026-12-07): real streets, traffic and missions work, but Nelson's
Column renders as a stepped brick block, the square is flat beige with blue blobs, and most buildings are pale boxes
with one repeated window. That gap is the plan.

## 2. Free stack (all usable at no cost; check and log every asset's licence in `assets/CREDITS.md`)

| Need | Free source | Licence / note |
|---|---|---|
| Streets, buildings, places | OpenStreetMap via OpenFreeMap vector tiles (in use) | ODbL, credit required |
| Detailed London data (roof shapes, levels, materials, lanes, crossings) | OSM extracts preprocessed by our own `tools/` scripts into static JSON on GitHub Pages | ODbL; never hammer Overpass from players' browsers |
| Terrain heights | AWS Terrarium tiles (in use); Environment Agency LIDAR / OS Terrain 50 for London detail | open / Open Government Licence |
| Sky light, ground and wall textures | Poly Haven, ambientCG (HDRIs, PBR materials) | CC0 |
| Landmark and prop models | own models first; CC0 (Poly Haven, Kenney, Quaternius) or CC-BY with credit | check each; no brand logos |
| People | MakeHuman CC0 bodies (in use) | CC0 |
| Sounds | Freesound CC0, own recordings / synthesis | CC0 |
| Sun position, real weather | own sun maths (or suncalc, BSD); Open-Meteo (free, no key) | credit Open-Meteo |
| Rendering extras | three.js examples: cascaded shadows, SSAO/GTAO, bloom, SMAA (pinned CDN versions) | MIT |
| Hosting | GitHub Pages (in use) | free |

Not used (not free or need a card): Google Photorealistic 3D Tiles, Cesium ion paid tiers, Mapbox, Mixamo files.

## 3. Budgets (every milestone must hold them)

- **Frame:** 60 fps target, never under 45 fps on this laptop (AMD built-in graphics) at the default quality; 30+ fps on a mid
  phone at the low tier. Adaptive quality already steps draw distance; new effects join its tiers.
- **Draw calls** under ~700 in central London at default quality, **triangles** under ~2 M. Repeated things
  (windows, lamps, trees, kerbs, cars) are instanced or merged per tile.
- **No hitch over 16 ms** from streaming or rebuilding (work is sliced across frames or done in the worker).
- **Download:** first playable under ~15 MB; textures as WebP/KTX2, models simplified.
- **Memory:** tests run one Chrome at a time (two at once has killed runs on this machine).

## 4. Milestones (in order; each is tested, screenshot-reviewed and pushed before the next)

Each milestone lists what "done" means. Visual work is judged against free reference photos of the same spot
(Wikimedia Commons), from the same viewpoint, side by side.

### M0. Finish the map port (gameplay on real London)
- Stage 5: missions, jobs and races at real places (built, finishing the frame-time check), multiplayer positions
  shared as lat/lon in both transports (server and P2P).
- Pedestrians on the real map (footpath graph from OSM pavements and crossings).
- Stage 6: real London becomes the default map; old saves still load; the grid city retires.
- Done: every test suite passes with the UK map as default; campaign chapter 1-2 autoplay on real streets.

### M1. London looks like London (biggest visual win)
- **Landmarks** as proper models at their real spots, built from reference: Nelson's Column with lions and
  fountains, Elizabeth Tower and Parliament, Tower Bridge, St Paul's, Buckingham Palace, Admiralty Arch, the Eye
  (exists). The map's own building shape for each is replaced, so no more brick blocks.
- **Building types from OSM tags**: Georgian terrace, Victorian brick, white stucco, Portland stone, glass office,
  council block. Each gets its own facade texture set, window rhythm, cornice and roof (pitched, mansard, flat
  with plant), using real heights/levels where mapped.
- **Roads**: asphalt with wear, lane lines, double yellow lines, zebra and signal crossings, bus lanes, give-way
  marks, from OSM lane and crossing tags; pavements with kerbs (exists) and paving texture.
- **Squares, parks, water**: real fountains and paving in squares, London plane trees along streets, the Thames
  with a moving, reflective surface and embankment walls.
- Done: 6 reference spots (Trafalgar Sq, Whitehall, Westminster Bridge, Covent Garden, the City, a residential
  street) each look like the photo at a glance; budgets hold.

### M2. Light and weather
- Sky and light from CC0 HDRIs blended by time of day; sun at its real position for London's real date and time.
- Cascaded shadows near the player, ambient occlusion, gentle bloom on lights, filmic tone mapping, haze in the
  distance.
- Real London weather on start (Open-Meteo): overcast, rain with wet reflective roads and puddles, fog.
- Night: lit windows (exists), street lamp pools (exists), car headlights lighting the road, shop signs.
- Done: day, dusk, night, rain screenshots at the reference spots reviewed; fps budget holds with effects on.

### M3. Cars that look and drive real
- Original car bodies (no real brands): hatchback, saloon, SUV, van, black-cab style taxi, red double-deck bus,
  police car in UK livery, ambulance. Body paint and glass (in progress by the other session).
- UK number plates (made-up registrations), indicators that blink at turns, brake lights, reversing lights.
- Driving: weight transfer, tyre grip that falls off when sliding, suspension over kerbs, damage that dents and
  breaks lights.
- Traffic behaviour: left-hand driving (exists), indicating, giving way at roundabouts and zebra crossings,
  buses stopping at real bus stops, 20/30 mph limits from OSM.
- Done: a driving test drives a lap of Whitehall and checks lane discipline, signals, stops; screenshots reviewed.

### M4. Living streets
- Busy pavements: people walk on pavements, wait and cross at crossings, sit at cafes, queue at bus stops, with
  distance levels of detail so crowds stay cheap.
- Cyclists, delivery riders, dogs (exist), pigeons in squares.
- Done: 60+ visible people near the player at default quality within budget.

### M5. Real ground
- Real hills from terrain heights (Primrose Hill, Greenwich, the Thames bank), coordinated with `groundAt` users.
- Bridges and tunnels at the right levels.
- Done: walking, driving, physics and camera all follow the heights; no car falls through.

### M6. Sound
- City ambience by area (traffic hum, park birds, river), positional car engines from samples, UK two-tone
  sirens, rain, Big Ben chimes on the hour.
- Done: an audio check confirms each source plays and falls off with distance.

### M7. Gameplay that fits real London
- Mission text and places rewritten for London (no Neon Bay names left), police behaviour UK-style, the phone
  shows real street names, saves keep real places.
- Done: the full campaign autoplay passes on the UK map.

### M8. Beyond London
- Other cities and motorways stream in; long drives stay smooth; landmarks elsewhere (exists for four).

## 5. How we work

- Two Claude sessions build this together, split by file so neither overwrites the other:
  - **World and gameplay** (`ukworld.js`, `actors.js`, `campaign.js`, `missions.js`, net code, their tests):
    M0, pedestrians, traffic behaviour in M3, M5 terrain, M7.
  - **Look** (`ukrealism.js`, `render.js`, `ui.js`, their tests): M1, M2, car bodies in M3, M4 visuals.
  - Each tells the other before every push, commits only its own files, and tests in its own git worktree.
- Every change: syntax check, the affected test suites one at a time, a screenshot looked at for anything visual,
  then push. Results are reported with pass counts, including flaky or failed runs.
- Nothing that recreates another game's name, characters, map or look: the world is the real UK, the game is ours.

## 6. Risks

- **Laptop graphics** are the hard ceiling: every effect has a quality tier and the adaptive quality can drop it.
- **Free tile servers** can slow down or change: the streamer retries, and preprocessed London data is hosted by us.
- **Licences**: one wrong asset can force a takedown, so nothing goes in without a licence line in CREDITS.md.
- **Two sessions in one tree** can load each other's half-saved files: test in separate worktrees.
