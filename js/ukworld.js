// ---------- THE REAL UK as the game's map (the default since stage 6; ?world=grid for the old city; see docs/UK_WORLD_PLAN.md) ----------
// OpenStreetMap buildings, roads, water and parks from OpenFreeMap vector tiles, built in workers
// (earth/osm_worker.js, shared with the earth.html prototype) and streamed around the player.
// The game's world is level for now, so the worker skips terrain (flat: true).
//
// Units: the game uses ~6 units per metre (a car is ~30 units long). Tiles are built in metres and drawn scaled.
// Frames: OSM local x east, z south (metres) -> game x = east, y = south (units). three.js: X = x, Y = up, Z = y.
// The UK is millions of units across, too far for GPU float precision, so when the player gets ~3 km from the
// origin, the world and every entity shift back by the same amount (recentre).
(function () {
  // stage 6: the real UK is the default map. ?world=grid plays the old made-up city, which is also used when the
  // device is offline or the page is opened as a file (the real map streams tiles from the internet in workers)
  const pick = new URLSearchParams(location.search).get("world");
  const UK = (G.UK = pick ? pick === "uk" : navigator.onLine !== false && location.protocol !== "file:");
  if (!UK) return;
  const W = G.world, P = G.player;
  const S = 6, Z = 14, C = 40075016.686, D2R = Math.PI / 180, R2D = 180 / Math.PI, CELL = 150; // CELL: collision grid in game units
  const lonToU = (lon) => (lon + 180) / 360;
  const latToV = (lat) => { const s = Math.sin(lat * D2R); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
  const vToLat = (v) => Math.atan(Math.sinh(Math.PI * (1 - 2 * v))) * R2D, uToLon = (u) => u * 360 - 180;
  const START = { lat: 51.5080, lon: -0.1281, name: "Trafalgar Square, London" };

  let scene = null, renderer = null, ou = 0, ov = 0, scale = C, OX = 0, OY = 0; // origin: mercator (ou, ov) sits at game point (OX, OY)
  let UKW_cull = null; // set below
  const tiles = new Map(); let gen = 0, anchors = 0, placed = false, lastX = 0, lastY = 0, inGame = false;
  const workers = [], pending = new Map(); let jobId = 0, rr = 0;
  const segs = new Map(); // collision hash: cell -> wall segments (game units)
  let kX = 0, kY = 0; // cell key offset: a recentre by whole cells moves this, not every key (shiftSegs)
  let mats = null;

  function makeMats() {
    const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d"); // one facade bay: wall + window, tinted per building
    g.fillStyle = "#f2f0ec"; g.fillRect(0, 0, 128, 128); g.fillStyle = "#d9d6d0"; g.fillRect(0, 0, 128, 6); g.fillStyle = "#cfcbc4"; g.fillRect(24, 22, 80, 74);
    const gr = g.createLinearGradient(0, 26, 0, 92); gr.addColorStop(0, "#5d7286"); gr.addColorStop(1, "#1d2733"); g.fillStyle = gr; g.fillRect(28, 26, 72, 66);
    g.fillStyle = "#cfcbc4"; g.fillRect(62, 26, 4, 66); g.fillRect(28, 56, 72, 3);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const crown = new THREE.IcosahedronGeometry(2.6, 1), p = crown.attributes.position;
    for (let i = 0; i < p.count; i++) { const s = 1 + Math.sin(i * 12.9898) * 0.12; p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 1.15 + 4.6, p.getZ(i) * s); }
    crown.computeVertexNormals();
    return {
      bld: new THREE.MeshStandardMaterial({ map: t, vertexColors: true, roughness: 0.82, metalness: 0.05 }),
      deck: new THREE.MeshLambertMaterial({ vertexColors: true }), trunk: new THREE.MeshLambertMaterial({ color: 0x4a3a2c }), crownM: new THREE.MeshLambertMaterial({ color: 0xffffff }),
      trunkGeo: new THREE.CylinderGeometry(0.16, 0.28, 3, 6).translate(0, 1.5, 0), crownGeo: crown,
    };
  }
  const run = (msg) => new Promise((res) => { const id = ++jobId; pending.set(id, res); workers[rr++ % workers.length].postMessage(Object.assign({}, msg, { id })); });

  // tile (tx, ty) top-left corner, in game units
  const tileX = (tx) => OX + (tx / 2 ** Z - ou) * scale * S, tileY = (ty) => OY + (ty / 2 ** Z - ov) * scale * S;
  const tileOf = (x, y) => [Math.floor((ou + (x - OX) / (scale * S)) * 2 ** Z), Math.floor((ov + (y - OY) / (scale * S)) * 2 ** Z)];

  const PIECES = 4; // a tile's buildings, kerbs and lamps are drawn in PIECES x PIECES parts (~375 m), see cullParts()
  const buildQ = [], showQ = [], dressQ = []; // tiles from the workers wait here; one is built (or dressed) per frame
  function want(tx, ty, ring) {
    const key = tx + "/" + ty; if (tiles.has(key)) return;
    const t = { key, tx, ty, ready: false, group: null, myGen: gen, segs: [] };
    tiles.set(key, t);
    const mob = G.settings && G.settings.mobile, texSize = ring === 0 ? (mob ? 1024 : 2048) : 512; // outer tiles: 512 px (1024 px took 60-75 ms of GPU work to arrive while driving; the road surface looks the same)
    run({ z: Z, x: tx, y: ty, k: scale / C, texSize, detail: ring <= 1, flat: true, street: !!G.ukRealism, mob: !!mob, chunks: PIECES }).then((r) => {
      if (t.myGen !== gen || tiles.get(key) !== t) { if (r.texture && r.texture.close) r.texture.close(); return; }
      if (r.error) { t.failed = true; t.error = r.error; return; }
      buildQ.push([t, r]); // built in update(), one tile per frame: two tiles landing together no longer stall one frame
    });
  }

  function build(t, r) {
    const group = new THREE.Group(); group.scale.setScalar(S); group.position.set(tileX(t.tx), 0, tileY(t.ty));
    const gg = new THREE.BufferGeometry();
    gg.setAttribute("position", new THREE.BufferAttribute(r.ground.pos, 3)); gg.setAttribute("uv", new THREE.BufferAttribute(r.ground.uv, 2));
    gg.setIndex(new THREE.BufferAttribute(r.ground.idx, 1)); gg.computeVertexNormals();
    // the ground picture goes up as plain data and is turned from sRGB to linear in the shader (groundMat): an sRGB
    // texture upload is ~3x slower on laptop GPUs (a 1024 px tile 35 ms instead of 13), and it lands in one frame
    const tex = new THREE.Texture(r.texture); tex.anisotropy = renderer.capabilities.getMaxAnisotropy(); tex.flipY = false; tex.needsUpdate = true;
    const ground = new THREE.Mesh(gg, groundMat(tex)); ground.receiveShadow = true; group.add(ground);
    if (G.ukRealism && G.ukRealism.groundPatch) G.ukRealism.groundPatch(ground.material); // its final shader from the start (js/ukrealism.js)
    // buildings come in pieces (js/earth/osm_worker.js chunkMesh): each is shown when revealed and in reach (cullParts)
    for (const b of r.buildings.chunks || (r.buildings.idx && r.buildings.idx.length ? [r.buildings] : [])) {
      const bg = new THREE.BufferGeometry();
      bg.setAttribute("position", new THREE.BufferAttribute(b.pos, 3)); bg.setAttribute("normal", new THREE.BufferAttribute(b.nor, 3));
      bg.setAttribute("uv", new THREE.BufferAttribute(b.uv, 2)); bg.setAttribute("color", new THREE.BufferAttribute(b.col, 3));
      bg.setIndex(new THREE.BufferAttribute(b.idx, 1));
      if (b.ukS) bg.setAttribute("ukS", new THREE.BufferAttribute(b.ukS, 1)); // London style per vertex (js/uktilework.js styleBuildings)
      if (b.sphere) bg.boundingSphere = new THREE.Sphere(new THREE.Vector3(b.sphere[0], b.sphere[1], b.sphere[2]), b.sphere[3]); else bg.computeBoundingSphere();
      const m = new THREE.Mesh(bg, mats.bld); m.castShadow = m.receiveShadow = true; m.name = "ukBuildings";
      if (b.sphere) { m.userData.cull = b.sphere; m.userData.hold = true; m.visible = false; }
      group.add(m);
    }
    if (r.decks.idx.length) {
      const dg = new THREE.BufferGeometry(), d = r.decks;
      dg.setAttribute("position", new THREE.BufferAttribute(d.pos, 3)); dg.setAttribute("normal", new THREE.BufferAttribute(d.nor, 3)); dg.setAttribute("color", new THREE.BufferAttribute(d.col, 3));
      dg.setIndex(new THREE.BufferAttribute(d.idx, 1)); dg.computeBoundingSphere(); group.add(new THREE.Mesh(dg, mats.deck));
    }
    const nT = r.trees.length / 4;
    if (nT) {
      const tm = new THREE.InstancedMesh(mats.trunkGeo, mats.trunk, nT), cm = new THREE.InstancedMesh(mats.crownGeo, mats.crownM, nT), M = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), col = new THREE.Color();
      for (let i = 0; i < nT; i++) {
        const k = r.trees[i * 4 + 3]; M.compose(v.set(r.trees[i * 4], r.trees[i * 4 + 1], r.trees[i * 4 + 2]), q, s.set(k, k, k));
        tm.setMatrixAt(i, M); cm.setMatrixAt(i, M); cm.setColorAt(i, col.setHSL(0.24 + ((i * 0.618) % 1) * 0.08, 0.38, 0.22 + ((i * 0.37) % 1) * 0.1));
      }
      tm.computeBoundingSphere(); cm.computeBoundingSphere(); tm.castShadow = cm.castShadow = true; group.add(tm, cm);
    }
    // building walls -> collision segments in game units (x0, y0, x1, y1, top)
    const Wl = r.walls;
    for (let i = 0; i < Wl.length; i += 5) t.segs.push({ kind: "seg", x0: 0, y0: 0, x1: 0, y1: 0, mx0: Wl[i], mz0: Wl[i + 1], mx1: Wl[i + 2], mz1: Wl[i + 3], height: Wl[i + 4] * S, h3: Wl[i + 4] * S, i: 0 });
    Object.assign(t, { group, T: r.T, names: r.names, roadLines: r.roadLines, footLines: r.footLines, pois: r.pois || [], ready: true, tex: r.texture });
    placeSegs(t); rgDirty = true;
    group.visible = false; scene.add(group); t.groundTex = tex; // the ground texture goes up to the GPU next frame, on its own; the meshes when shown (the frame after)
    if (G.ukRealism) dressQ.push([t, r]); else showQ.push(t); // realism pass adds to the tile's group (js/ukrealism.js) before it is shown
  }
  // Pieces of tiles (buildings, kerbs, lamps) are drawn only when they could be seen: a piece wholly past the haze
  // (scene.fog.far, where everything is the fog colour) is skipped, and the renderer's own view test does the rest.
  // New pieces arrive held and are let in a few per frame, so a new tile's meshes go up to the GPU in small steps.
  const _cv = new THREE.Vector3(), NEAR = 250 * S; // 250 m
  function cullParts() {
    const cam = G.render.camera.position, fog = scene.fog ? scene.fog.far : 1e9; let reveal = 4;
    for (const t of tiles.values()) {
      if (!t.group || !t.group.visible) continue;
      const gx = t.group.position.x, gz = t.group.position.z;
      for (const o of t.group.children) {
        const c = o.userData.cull; if (!c) continue;
        if (o.userData.hold) { if (reveal <= 0) continue; reveal--; o.userData.hold = false; }
        _cv.set(gx + c[0] * S, c[1] * S, gz + c[2] * S);
        const d = _cv.distanceTo(cam) - c[3] * S; o.visible = d < fog;
        // small things (street trees) only in pieces close to the camera: further out they are a few pixels each
        if (o.visible && o.children.length) for (const k of o.children) if (k.userData.near) k.visible = d < NEAR;
      }
    }
  }
  UKW_cull = cullParts;
  // (re)compute a tile's segments in game units and add them to the collision hash
  let segId = 0;
  function placeSegs(t) {
    const gx = t.group.position.x, gy = t.group.position.z;
    for (const s of t.segs) {
      s.x0 = gx + s.mx0 * S; s.y0 = gy + s.mz0 * S; s.x1 = gx + s.mx1 * S; s.y1 = gy + s.mz1 * S; s.i = s.i || ++segId;
      const cx0 = Math.floor(Math.min(s.x0, s.x1) / CELL), cx1 = Math.floor(Math.max(s.x0, s.x1) / CELL), cy0 = Math.floor(Math.min(s.y0, s.y1) / CELL), cy1 = Math.floor(Math.max(s.y0, s.y1) / CELL);
      for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) { const k = (cx - kX) * 65536 + cy - kY; let a = segs.get(k); if (!a) segs.set(k, (a = [])); a.push(s); }
    }
  }
  // a recentre by whole grid cells moves every wall segment and the cell key offset, instead of hashing ~170k
  // segments again (13-20 ms, part of the recentre frame's hitch)
  function shiftSegs(dx, dy) {
    for (const t of tiles.values()) if (t.ready) for (const s of t.segs) { s.x0 += dx; s.y0 += dy; s.x1 += dx; s.y1 += dy; }
    kX += dx / CELL; kY += dy / CELL;
  }
  function rehash() { segs.clear(); for (const t of tiles.values()) if (t.ready) placeSegs(t); }
  function groundMat(tex) {
    const m = new THREE.MeshLambertMaterial({ map: tex });
    m.customProgramCacheKey = () => "ukground0";
    m.onBeforeCompile = (sh) => { // the same as three's map step, with the sRGB decode the texture format no longer does
      sh.fragmentShader = sh.fragmentShader.replace("#include <map_fragment>", `#ifdef USE_MAP
        vec4 sampledDiffuseColor = texture2D( map, vMapUv );
        vec3 ukC = sampledDiffuseColor.rgb;
        sampledDiffuseColor.rgb = mix( pow( ukC * 0.9478672986 + 0.0521327014, vec3( 2.4 ) ), ukC * 0.0773993808, vec3( lessThanEqual( ukC, vec3( 0.04045 ) ) ) );
        diffuseColor *= sampledDiffuseColor;
      #endif
      // #include <map_fragment>`); // (kept as a marker: js/ukrealism.js adds its grain and wet look after it)
    };
    return m;
  }
  function unplaceSegs(t) { // take one tile's walls out of the collision hash (cheaper than rebuilding it for every tile)
    for (const s of t.segs) {
      const cx0 = Math.floor(Math.min(s.x0, s.x1) / CELL), cx1 = Math.floor(Math.max(s.x0, s.x1) / CELL), cy0 = Math.floor(Math.min(s.y0, s.y1) / CELL), cy1 = Math.floor(Math.max(s.y0, s.y1) / CELL);
      for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) { const k = (cx - kX) * 65536 + cy - kY, a = segs.get(k); if (!a) continue; const i = a.indexOf(s); if (i >= 0) { a[i] = a[a.length - 1]; a.pop(); if (!a.length) segs.delete(k); } }
    }
  }
  const isUnder = (o, p) => { for (let q = o; q; q = q.parent) if (q === p) return true; return false; };
  // a dressed tile's shaders (and its shadows') compile in the background; it is shown once they are ready, so no piece
  // of it stops a frame to compile one when first drawn (100-370 ms each). Shaders seen before are ready at once.
  function shaderThenShow(t) {
    const ps = [G.render.warm && G.render.warm(t.group, true), G.render.warmShadowAsync && G.render.warmShadowAsync(t.group)].filter((p) => p && p.then);
    const go = () => { if (!t.dead) showQ.push(t); };
    if (ps.length) Promise.all(ps).then(go, go); else go();
  }
  function dispose(t) {
    t.dead = true; if (!t.group) return; rgDirty = true;
    scene.remove(t.group);
    // instanced things (lamps, shelters, trees, beacons) share one shape across every tile: free only their own
    // per-instance data; landmark shapes are cached for when their tile comes back. Disposing the shared shapes made
    // every remaining tile's copies go up to the GPU again on the next frame.
    let lm = null; t.group.traverse((o) => { if (o.name && o.name.startsWith("landmark:")) lm = o; });
    t.group.traverse((o) => { if (o.isInstancedMesh) o.dispose(); else if (o.geometry && !(lm && isUnder(o, lm))) o.geometry.dispose(); if (o.material && o.material.map && o.material !== mats.bld) { o.material.map.dispose(); o.material.dispose(); } });
    if (t.tex && t.tex.close) t.tex.close();
  }

  // ---------- the world API the rest of the game uses, answered from the real map ----------
  let qStamp = 0;
  W.query = (x, y, r) => {
    const out = []; qStamp++;
    for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++) for (let cy = Math.floor((y - r) / CELL); cy <= Math.floor((y + r) / CELL); cy++) {
      const a = segs.get((cx - kX) * 65536 + cy - kY); if (a) for (const s of a) if (s.q !== qStamp) { s.q = qStamp; out.push(s); }
    }
    return out;
  };
  const segD = (x, y, s) => { const dx = s.x1 - s.x0, dy = s.y1 - s.y0, l = dx * dx + dy * dy; let k = l ? ((x - s.x0) * dx + (y - s.y0) * dy) / l : 0; k = k < 0 ? 0 : k > 1 ? 1 : k; return Math.hypot(x - (s.x0 + dx * k), y - (s.y0 + dy * k)); };
  G.segClosest = (x, y, s) => { const dx = s.x1 - s.x0, dy = s.y1 - s.y0, l = dx * dx + dy * dy; let k = l ? ((x - s.x0) * dx + (y - s.y0) * dy) / l : 0; k = k < 0 ? 0 : k > 1 ? 1 : k; return [s.x0 + dx * k, s.y0 + dy * k]; };
  W.pointBlocked = (x, y, pad = 0) => { for (const s of W.query(x, y, pad + 2)) if (segD(x, y, s) < pad + 1.5) return s; return null; };
  W.groundAt = () => [0, null]; // level ground; roofs come with the terrain stage
  W.waterAt = () => false; W.softAt = () => null; W.tileAt = () => W.TT.ROAD; W.isRoad = () => true;
  const UK_CITY = { name: "London", id: "london", uk: true }; // the whole real map counts as city (street events, emergencies, police search)
  W.cityAt = () => UK_CITY;
  // the label in the corner shows the real street name (looked up at most twice a second: it scans road lines)
  let dQ = { t: -9, x: 0, y: 0, n: "" };
  W.districtAt = (x, y) => {
    if (G.time - dQ.t < 0.5 && Math.abs(x - dQ.x) + Math.abs(y - dQ.y) < 300) return dQ.n;
    dQ = { t: G.time, x, y, n: (G.ukWorld && G.ukWorld.streetAt(x, y)) || dQ.n || "London" }; return dQ.n;
  };
  // Neon Bay's fixed places (crib, shops, hospital...) are moved off the map until stage 3 places them at real spots
  for (const k in W.pois) { W.pois[k].x = -1e7; W.pois[k].y = -1e7; } // until placePlaces() runs on the real map
  // grid-city features with no real-map spot yet: collectibles and stunt ramps go off the map (their found flags stay,
  // so saves are unchanged), and helipads / marinas are empty so the heli and boat jobs don't offer themselves
  for (const t of W.tokens || []) { t.x = -1e7; t.y = -1e7; }
  for (const r of W.ramps || []) { r.x = -1e7; r.y = -1e7; }
  W.helipads = {}; W.marinas = {};

  // ---------- places (stage 3): the game's spots at real London addresses, services from the real map ----------
  // Fictional businesses keep their game names but stand at real places near the start. The hospital and police
  // station are the nearest real ones on the loaded map (OpenStreetMap), so a respawn is at a real hospital.
  // Every place is stored as lat/lon and re-projected after a recentre; once a road is loaded under it, it is moved
  // to the pavement beside that road (and that snapped lat/lon is kept, so it never jumps again).
  const SPOTS = {
    safehouse: [51.5122, -0.1229], spray: [51.5005, -0.1130], dealer: [51.4925, -0.1440], velvet: [51.5133, -0.1335],
    depot: [51.5030, -0.0830], hospital: [51.4988, -0.1186], police: [51.5095, -0.1250], burger: [51.5104, -0.1290],
  };
  const JOBS = { bank: [51.5141, -0.0889], casino: [51.5110, -0.1300], hideout: [51.5085, -0.0590] };
  // the ten campaign chapters' mission givers (js/campaign.js reads W.places.hub0..hub9 on the real map)
  const HUBS = [[51.5155, -0.1415], [51.5210, -0.1050], [51.5070, -0.0750], [51.4850, -0.1230], [51.4990, -0.1330],
    [51.5250, -0.1340], [51.5020, -0.0990], [51.5175, -0.1110], [51.4990, -0.0600], [51.5145, -0.0985]];
  HUBS.forEach((h, i) => (JOBS["hub" + i] = h));
  const REAL = { hospital: (q) => q.c === "hospital" && /hospital/i.test(q.n), police: (q) => q.c === "police" };
  const placeLL = {}, snapped = {};
  for (const k in SPOTS) placeLL[k] = { lat: SPOTS[k][0], lon: SPOTS[k][1] };
  for (const k in JOBS) placeLL[k] = { lat: JOBS[k][0], lon: JOBS[k][1] };
  W.places = W.places || {};
  for (const k in JOBS) W.places[k] = W.places[k] || { x: -1e7, y: -1e7 };
  W.places.getaway = W.places.getaway || { x: -1e7, y: -1e7 };
  W.raceRoutes = []; // made from the real roads once they load (makeRaces)
  const fromLatLon = (lat, lon) => ({ x: OX + (lonToU(lon) - ou) * scale * S, y: OY + (latToV(lat) - ov) * scale * S });
  function kerbSpot(x, y) { // the pavement beside the nearest loaded road, or null when no road is loaded there yet
    const rd = nearestRoadNear(x, y, 600); if (!rd) return null;
    const nx = -Math.sin(rd.a), ny = Math.cos(rd.a);
    for (const off of [rd.half + 18, -(rd.half + 18), rd.half + 40, -(rd.half + 40)]) { const px = rd.x + nx * off, py = rd.y + ny * off; if (!W.pointBlocked(px, py, 10)) return { x: px, y: py }; }
    return { x: rd.x, y: rd.y };
  }
  function nearestRoadNear(x, y, maxD) {
    let best = null, bd = maxD;
    for (const t of tiles.values()) {
      if (!t.ready) continue; const gx = t.group.position.x, gy = t.group.position.z, T6 = t.T * S;
      if (x < gx - maxD || y < gy - maxD || x > gx + T6 + maxD || y > gy + T6 + maxD) continue;
      for (const rd of t.roadLines) { if (rd.rank < 3) continue; const a = rd.p; for (let i = 0; i < a.length - 2; i += 2) {
        const sg = { x0: gx + a[i] * S, y0: gy + a[i + 1] * S, x1: gx + a[i + 2] * S, y1: gy + a[i + 3] * S }, d = segD(x, y, sg);
        if (d < bd) { bd = d; const [px, py] = G.segClosest(x, y, sg); best = { x: px, y: py, a: Math.atan2(sg.y1 - sg.y0, sg.x1 - sg.x0), half: rd.w * S * 0.5 }; }
      } }
    }
    return best;
  }
  function placePlaces(budget = Infinity, tried = null) { // true = out of budget with places still to try (each is tried once per `tried` set)
    const tgt = P.car || P; let left = budget, more = false;
    if (!tried || !tried.size) for (const k in REAL) { // nearest real hospital / police station on the loaded map (once per pass)
      let best = null, bd = Infinity;
      for (const t of tiles.values()) { if (!t.ready) continue; const gx = t.group.position.x, gy = t.group.position.z;
        if (!t.rp) t.rp = {}; if (!t.rp[k]) t.rp[k] = t.pois.filter(REAL[k]); // filtered once per tile: scanning every POI each time took ~10 ms
        for (const q of t.rp[k]) { const x = gx + q.x * S, y = gy + q.z * S, d = Math.hypot(x - tgt.x, y - tgt.y); if (d < bd) { bd = d; best = { x, y, n: q.n }; } } }
      if (best && (!W.pois[k].real || W.pois[k].real !== best.n)) { placeLL[k] = UKW.toLatLon(best.x, best.y); delete snapped[k]; W.pois[k].real = best.n; if (best.n) W.pois[k].name = best.n.toUpperCase(); }
    }
    for (const k in placeLL) {
      const ll = snapped[k] || placeLL[k], pt = fromLatLon(ll.lat, ll.lon);
      if (!snapped[k] && !(tried && tried.has(k))) { if (left <= 0) more = true; else { left--; if (tried) tried.add(k); const ks = kerbSpot(pt.x, pt.y); if (ks) { pt.x = ks.x; pt.y = ks.y; snapped[k] = UKW.toLatLon(ks.x, ks.y); } } }
      const o = W.pois[k] || W.places[k]; if (o) { o.x = pt.x; o.y = pt.y; o.uk = true; } // uk: shown on the real-map minimap (js/ui.js)
    }
    const bk = W.places.bank; // the getaway car waits on the road nearest the bank
    if (bk && RN.length) { const lp = lanePointIn(bk.x, bk.y, 60, 500, 60); if (lp) { Object.assign(W.places.getaway, { x: lp.x, y: lp.y, a: lp.a, uk: true }); } }
    return more;
  }

  // ---------- streaming, placing the player, recentring ----------
  function shiftAll(dx, dy) { // move the player, every vehicle and person, the tiles and the collision hash by (dx, dy)
    OX += dx; OY += dy; shiftN++; lastX += dx; lastY += dy; // (else the next frame sees the shift as a teleport and reloads every tile)
    for (const t of tiles.values()) if (t.group) t.group.position.add(new THREE.Vector3(dx, 0, dy));
    const mv = (e) => { if (e) { e.x += dx; e.y += dy; } };
    mv(P); mv(G.state.waypoint); for (const c of G.cars) mv(c); for (const p of G.peds) { mv(p); if (p.tx != null) { p.tx += dx; p.ty += dy; } } // (and where they are crossing to)
    for (const n of RN) mv(n); rgHash();
    for (const c of G.cars) if (c.ai && c.ai.path) c.ai.path = null; // police / ambulance routes are re-planned
    const seen = new Set([P, ...G.cars, ...G.peds, G.state.waypoint]); // already moved above
    shiftTree(G.missions && G.missions.active, dx, dy, seen, 0); shiftTree(W.raceRoutes, dx, dy, seen, 0);
    if (dx % CELL === 0 && dy % CELL === 0) shiftSegs(dx, dy); else rehash(); placePlaces(); if (G.render.snapCamera) G.render.snapCamera();
  }

  // every {x, y} point inside an active mission / job / race (targets, checkpoints, drop-offs...) moves with the world
  function shiftTree(o, dx, dy, seen, depth) {
    if (!o || typeof o !== "object" || seen.has(o) || depth > 7 || o instanceof Node || o.isObject3D) return;
    seen.add(o);
    if (G.Car && o instanceof G.Car) return;
    if (Array.isArray(o)) { for (const v of o) shiftTree(v, dx, dy, seen, depth + 1); return; }
    if (typeof o.x === "number" && typeof o.y === "number") { o.x += dx; o.y += dy; }
    for (const k in o) { const v = o[k]; if (v && typeof v === "object") shiftTree(v, dx, dy, seen, depth + 1); }
  }

  // ---------- street races on real roads (stage 5): three routes from the streets around the player ----------
  function* makeRaces() { // a generator: each route search gets its own slice of a frame
    const tgt = P.car || P, races = [], COLORS = ["#22d3ee", "#ff3df2", "#ffd60a"], REWARD = [2000, 3000, 4500];
    for (let r = 0, tries = 0; r < 3 && tries < 9; tries++) { // a route that can't be made is tried again from another start
      const st = lanePointIn(tgt.x, tgt.y, 250 + r * 250, 900 + r * 400, 80); if (!st || W.pointBlocked(st.x, st.y, 4)) continue; // never start a race inside a wall
      const legs = 3 + r, way = [st]; let ok = true;
      for (let k = 0; k < legs; k++) {
        let n = null; for (let t = 0; t < 6 && !n; t++) { n = lanePointIn(way[way.length - 1].x, way[way.length - 1].y, 700, 1400, 80); if (n && RC && RC[n.from] !== RC[st.from]) n = null; } // same piece of road network as the start
        if (!n) { ok = false; break; } way.push(n);
      }
      if (!ok) continue;
      way.push(st); // a loop back to the start
      const pts = [];
      for (let k = 0; k < way.length - 1 && ok; k++) {
        const a = nearestNode(way[k].x, way[k].y), z = nearestNode(way[k + 1].x, way[k + 1].y), path = yield* astar(a.id, z.id);
        if (path.length < 2 && Math.hypot(z.x - a.x, z.y - a.y) > 200) ok = false; // no road route for this leg: drop the race, never cut through
        for (const id of path) pts.push(RN[id]);
        yield;
      }
      if (!ok) continue;
      const checkpoints = []; let last = st;
      for (let k = 0; k < pts.length; k++) {
        const n = pts[k], pv = pts[k - 1], sl = pv ? Math.hypot(n.x - pv.x, n.y - pv.y) : 0;
        for (let f = 260; f < sl - 130; f += 260) { const q = { x: pv.x + (n.x - pv.x) * f / sl, y: pv.y + (n.y - pv.y) * f / sl }; if (Math.hypot(q.x - last.x, q.y - last.y) > 260) { checkpoints.push({ x: q.x, y: q.y, uk: true }); last = q; } } // a long straight (a bridge, a tunnel): checkpoints along it
        if (Math.hypot(n.x - last.x, n.y - last.y) > 260) { checkpoints.push({ x: n.x, y: n.y, uk: true }); last = n; }
      }
      if (checkpoints.length < 4) continue;
      checkpoints.push({ x: st.x, y: st.y, uk: true });
      const street = UKW.streetAt(st.x, st.y) || "London";
      races.push({ name: street + [" Sprint", " Loop", " Run"][r], reward: REWARD[r], color: COLORS[r], checkpoints, start: { x: st.x, y: st.y, a: st.a, uk: true }, uk: true });
      r++;
    }
    if (races.length) { W.raceRoutes = races; raceLL = UKW.toLatLon(tgt.x, tgt.y); }
  }
  let raceLL = null;

  // ---------- road graph (stage 2): the real roads as the junction graph traffic, police and GPS drive on ----------
  // Built from the loaded tiles' road lines. Vertices shared by two roads are junctions (also across tile edges);
  // in between, a vertex is kept every ~15 m so curves stay smooth but segments stay long enough for the AI.
  // One-way streets only get the forward edge. UK traffic keeps LEFT (W.LANE_SIDE = -1).
  let rgDL = 0, RN = [], RC = null, rgDirty = false, rgAt = -9, rgJob = null, rgShift = 0, shiftN = 0, rgSlice = 0;
  function buildGraph() { const job = graphJob(); while (!job.next().done); } // all at once (tests)
  const RCELL = 300, JK = 10, KEEP = 90; let rgrid = new Map();
  function gridOf(list) { const g = new Map(); for (const n of list) { const k = Math.floor(n.x / RCELL) * 65536 + Math.floor(n.y / RCELL); let a = g.get(k); if (!a) g.set(k, (a = [])); a.push(n); } return g; }
  function rgHash() {
    rgrid = gridOf(RN);
  }
  // Built as a generator: update() runs it a few milliseconds per frame (it yields between chunks), so loading new
  // tiles never freezes a frame. The finished graph replaces the old one in one step at the end.
  function* graphJob() {
    const lines = [];
    for (const t of tiles.values()) {
      if (!t.ready) continue; const gx = t.group.position.x, gy = t.group.position.z;
      for (const rd of t.roadLines) { const p = rd.p, pts = []; for (let i = 0; i < p.length; i += 2) pts.push(gx + p[i] * S, gy + p[i + 1] * S); lines.push({ rd, pts }); }
      yield; // one tile per slice
    }
    const vkey = (x, y) => (Math.round(x / JK) + 1e5) * 2e5 + Math.round(y / JK) + 1e5; // numeric: much faster than strings
    const count = new Map(); // how many road lines touch a point: 2+ = junction
    yield;
    for (let q = 0; q < lines.length; q++) { if ((q & 15) === 15 && performance.now() > rgDL) yield; const L = lines[q], seen = new Set(); for (let i = 0; i < L.pts.length; i += 2) { const k = vkey(L.pts[i], L.pts[i + 1]); if (!seen.has(k)) { seen.add(k); count.set(k, (count.get(k) || 0) + 1); } } }
    const nodes = [], byKey = new Map();
    const nodeAt = (x, y, rd, li) => {
      const k = vkey(x, y); let n = byKey.get(k);
      if (!n) { n = { id: nodes.length, x, y, nb: [], rank: 0, lw: 0, deg: 0, L: [] }; nodes.push(n); byKey.set(k, n); }
      if (!n.L.includes(li)) n.L.push(li);
      if (rd.rank > n.rank) n.rank = rd.rank;
      n.lw = Math.max(n.lw, rd.one ? 0 : Math.min(22, Math.max(9, rd.w * S * 0.25))); // lane centre: a quarter of the road width
      return n;
    };
    const link = (a, b) => { if (a !== b && !a.nb.includes(b.id)) a.nb.push(b.id); }, edges = [];
    for (let li = 0; li < lines.length; li++) {
      if ((li & 15) === 15 && performance.now() > rgDL) yield;
      const { rd, pts } = lines[li], keep = [0]; let acc = 0;
      for (let i = 2; i < pts.length; i += 2) {
        acc += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
        if (i === pts.length - 2 || acc >= KEEP || count.get(vkey(pts[i], pts[i + 1])) > 1) { keep.push(i); acc = 0; }
      }
      for (let j = 1; j < keep.length; j++) {
        const a = nodeAt(pts[keep[j - 1]], pts[keep[j - 1] + 1], rd, li), b = nodeAt(pts[keep[j]], pts[keep[j] + 1], rd, li);
        a.deg++; b.deg++;
        if (a !== b) edges.push({ a, b, li });
        if (rd.one >= 0) link(a, b); // OSM oneway: 1 = along the line, -1 = against it
        if (rd.one <= 0) link(b, a);
      }
    }
    yield;
    // Loose ends. Vector tiles (1) cut each road a little past the tile edge, so the halves of a road crossing a seam
    // overlap instead of sharing a vertex, and (2) simplify shapes, which can drop the shared vertex where a side
    // street meets a main road. Either way the road would never join the network (half the map unreachable).
    // Every loose end is joined, both ways, to the nearest point on a DIFFERENT road line within ~12 m; if that point
    // is mid-segment, the segment is split there (keeping its one-way direction).
    const SNAP = 72, EC = 120, eg = new Map(), ek = (i, j) => i * 65536 + j;
    const addEdge = (e) => { for (let i = Math.floor(Math.min(e.a.x, e.b.x) / EC); i <= Math.floor(Math.max(e.a.x, e.b.x) / EC); i++) for (let j = Math.floor(Math.min(e.a.y, e.b.y) / EC); j <= Math.floor(Math.max(e.a.y, e.b.y) / EC); j++) { let l = eg.get(ek(i, j)); if (!l) eg.set(ek(i, j), (l = [])); l.push(e); } };
    for (let q = 0; q < edges.length; q++) { if ((q & 15) === 15 && performance.now() > rgDL) yield; addEdge(edges[q]); }
    const crossesWall = (x0, y0, x1, y1) => { for (const f of [0.25, 0.5, 0.75]) if (W.pointBlocked(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, 2)) return true; return false; }; // never join through a building
    const swap = (from, oldId, nu) => { const k = from.nb.indexOf(oldId); if (k >= 0) from.nb[k] = nu.id; };
    const loose = nodes.filter((n) => n.deg === 1), joins = [];
    for (let q = 0; q < loose.length; q++) {
      if ((q & 15) === 15 && performance.now() > rgDL) yield;
      const n = loose[q];
      let best = null, bd = SNAP, bk = 0;
      for (let i = Math.floor((n.x - SNAP) / EC); i <= Math.floor((n.x + SNAP) / EC); i++) for (let j = Math.floor((n.y - SNAP) / EC); j <= Math.floor((n.y + SNAP) / EC); j++) {
        const l = eg.get(ek(i, j)); if (l) for (const e of l) {
          if (e.dead || n.L.includes(e.li) || e.a === n || e.b === n) continue;
          const ex = e.b.x - e.a.x, ey = e.b.y - e.a.y, ll = ex * ex + ey * ey; let k = ll ? ((n.x - e.a.x) * ex + (n.y - e.a.y) * ey) / ll : 0; k = k < 0 ? 0 : k > 1 ? 1 : k;
          const px = e.a.x + ex * k, py = e.a.y + ey * k, d = Math.hypot(n.x - px, n.y - py);
          if (d < bd && !crossesWall(n.x, n.y, px, py)) { bd = d; best = e; bk = k; } } }
      if (!best) continue;
      const len = Math.hypot(best.b.x - best.a.x, best.b.y - best.a.y);
      let m = bk * len < 15 ? best.a : (1 - bk) * len < 15 ? best.b : null;
      if (!m) { // split a -> b at the closest point
        const a = best.a, b = best.b;
        m = { id: nodes.length, x: a.x + (b.x - a.x) * bk, y: a.y + (b.y - a.y) * bk, nb: [], rank: Math.max(a.rank, b.rank), lw: Math.min(a.lw, b.lw), deg: 2, L: [best.li] };
        nodes.push(m);
        if (a.nb.includes(b.id)) { swap(a, b.id, m); m.nb.push(b.id); }
        if (b.nb.includes(a.id)) { swap(b, a.id, m); m.nb.push(a.id); }
        best.dead = true; const e1 = { a, b: m, li: best.li }, e2 = { a: m, b, li: best.li }; edges.push(e1, e2); addEdge(e1); addEdge(e2);
      }
      link(n, m); link(m, n); n.deg++; m.deg++; joins.push(n, m);
    }
    yield;
    const pred = new Int32Array(nodes.length).fill(-1); for (const n of nodes) for (const m of n.nb) pred[m] = n.id;
    for (const n of nodes) if (!n.nb.length && pred[n.id] >= 0) n.nb.push(pred[n.id]); // end of the loaded map / one-way dead end: U-turn instead of stranding cars
    yield;
    // pavements: people walk both ways along streets (one-way or not) that have them: residential streets up to
    // A roads, not service alleys, motorways or bridge decks. un = neighbours on foot, uw = how far the pavement's
    // middle is from the road's centre line (half the road plus ~2 m)
    for (const n of nodes) { n.un = []; n.uw = []; }
    const pave = (a, b, w) => { const k = a.un.indexOf(b.id); if (k < 0) { a.un.push(b.id); a.uw.push(w); } else if (w > a.uw[k]) a.uw[k] = w; };
    for (let q = 0; q < edges.length; q++) {
      if ((q & 255) === 255 && performance.now() > rgDL) yield;
      const e = edges[q], rd = lines[e.li].rd; if (e.dead || rd.br || rd.rank < 3 || rd.rank > 7) continue;
      // where buildings stand closer (old narrow streets) the walking line comes in towards the kerb (rd.pw: js/uktilework.js)
      const w = Math.min(rd.w * S * 0.5 + 12, rd.pw != null ? rd.pw * S : 1e9); pave(e.a, e.b, w); pave(e.b, e.a, w);
    }
    for (let q = 0; q < joins.length; q += 2) { const a = joins[q], b = joins[q + 1]; if (a.un.length && b.un.length) { const w = Math.min(Math.max(...a.uw), Math.max(...b.uw)); pave(a, b, w); pave(b, a, w); } }
    yield;
    for (const n of nodes) n.L = null; // (delete on ~20k objects took ~14 ms)
    yield;
    // traffic lights where main roads meet: real junctions of 3+ ways (2+ main), at most one set per ~60 m (dual
    // carriageways and slip lanes make clusters of junction nodes; one light each would stop traffic every few metres)
    const litG = new Map(), LC = 360;
    for (const n of nodes.filter((m) => m.deg >= 3 && m.rank >= 5).sort((a, b) => b.rank - a.rank || b.deg - a.deg)) {
      const ci = Math.floor(n.x / LC), cj = Math.floor(n.y / LC); let near = false;
      for (let i = ci - 1; i <= ci + 1 && !near; i++) for (let j = cj - 1; j <= cj + 1 && !near; j++) { const a = litG.get(i * 65536 + j); if (a) near = a.some((m) => Math.abs(m.x - n.x) + Math.abs(m.y - n.y) < LC); }
      if (near) continue;
      n.sig = { off: ((n.id * 7) % 10) * 1.9 }; const k = ci * 65536 + cj; let a = litG.get(k); if (!a) litG.set(k, (a = [])); a.push(n);
    }
    yield;
    // which connected piece of the network each node is on: a route search between two pieces fails at once
    // instead of exploring the whole map first (tens of ms)
    const up = new Int32Array(nodes.length); for (let i = 0; i < up.length; i++) up[i] = i;
    const root = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
    for (let q = 0; q < nodes.length; q++) { if ((q & 255) === 255 && performance.now() > rgDL) yield; const n = nodes[q]; for (const m of n.nb) { const a = root(n.id), b = root(m); if (a !== b) up[a] = b; } }
    for (let i = 0; i < up.length; i++) up[i] = root(i);
    yield;
    const grid = gridOf(nodes), sigs = nodes.filter((n) => n.sig);
    yield;
    RN = nodes; RC = up; rgrid = grid; W.nodes = nodes; W.signals = sigs;
    // every car on the old graph moves to the nearest new edge that points the way it is facing
    for (const c of G.cars) {
      if (!c.ai) continue;
      if (c.ai.path) c.ai.path = null;
      if (c.driver === "ai" && c.ai.from !== undefined) anchor(c);
    }
    yield;
    for (const t of tiles.values()) if (t.ready && !t.rp) { t.rp = {}; for (const k in REAL) t.rp[k] = t.pois.filter(REAL[k]); yield; } // hospitals / police per tile, one tile per slice
    const tried = new Set(); while (placePlaces(3, tried)) yield; // kerb-snapping is slow: a few places per frame
    const tgt = P.car || P, here = UKW.toLatLon(tgt.x, tgt.y), busy = G.missions && G.missions.active && G.missions.active.kind === "race";
    if (!busy && (!raceLL || Math.hypot((here.lat - raceLL.lat) * 111, (here.lon - raceLL.lon) * 69) > 5)) { yield; yield* makeRaces(); }
  }
  function anchor(c) {
    const n = nearestNode(c.x, c.y); if (!n || !n.nb.length) return;
    let to = n.nb[0], best = -2;
    for (const id of n.nb) { const m = RN[id], d = (Math.cos(c.a) * (m.x - n.x) + Math.sin(c.a) * (m.y - n.y)) / (Math.hypot(m.x - n.x, m.y - n.y) || 1); if (d > best) { best = d; to = id; } }
    c.ai.from = n.id; c.ai.to = to; c.ai.next = G.chooseNext ? G.chooseNext(n.id, to) : RN[to].nb[0];
  }
  function nearestNode(x, y) {
    const cx = Math.floor(x / RCELL), cy = Math.floor(y / RCELL);
    for (let r = 0; r <= 6; r++) {
      let best = null, bd = Infinity;
      for (let i = cx - r; i <= cx + r; i++) for (let j = cy - r; j <= cy + r; j++) {
        if (r && Math.abs(i - cx) < r && Math.abs(j - cy) < r) continue; // only the new ring
        const a = rgrid.get(i * 65536 + j); if (a) for (const n of a) { const d = Math.abs(n.x - x) + Math.abs(n.y - y); if (d < bd) { bd = d; best = n; } }
      }
      if (best && bd < (r + 1) * RCELL) return best;
    }
    let best = RN[0], bd = Infinity; for (const n of RN) { const d = Math.abs(n.x - x) + Math.abs(n.y - y); if (d < bd) { bd = d; best = n; } }
    return best;
  }
  // A* over the road graph (shortest by distance), with a small binary heap
  function nodePath(a, b) { const job = astar(a, b); let r; while (!(r = job.next()).done); return r.value; }
  // A* as a generator: route searches made while building (race routes) pause between frames; nodePath runs it at once
  function* astar(a, b) {
    if (!RN[a] || !RN[b] || a === b || (RC && RC[a] !== RC[b])) return [a];
    const g = new Float64Array(RN.length).fill(Infinity), prev = new Int32Array(RN.length).fill(-1), heap = [];
    const h = (i) => Math.hypot(RN[i].x - RN[b].x, RN[i].y - RN[b].y);
    const push = (f, i) => { heap.push([f, i]); let k = heap.length - 1; while (k) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
    g[a] = 0; prev[a] = a; push(h(a), a); let n = 0;
    while (heap.length && n++ < 60000) {
      if ((n & 511) === 511 && performance.now() > rgDL) yield;
      const [, c] = pop(); if (c === b) break;
      for (const nb of RN[c].nb) { const d = g[c] + Math.hypot(RN[nb].x - RN[c].x, RN[nb].y - RN[c].y); if (d < g[nb]) { g[nb] = d; prev[nb] = c; push(d + h(nb), nb); } }
    }
    if (prev[b] < 0) return [a];
    const path = [b]; while (path[0] !== a) path.unshift(prev[path[0]]);
    return path;
  }
  // a point in the left-hand lane of a real road, between minD and maxD from (x, y)
  function lanePoint(n, m, t) {
    const ex = m.x - n.x, ey = m.y - n.y, l = Math.hypot(ex, ey) || 1, dx = ex / l, dy = ey / l, lw = Math.min(n.lw, m.lw);
    return { x: n.x + ex * t + dy * lw, y: n.y + ey * t - dx * lw, from: n.id, to: m.id, a: Math.atan2(dy, dx) };
  }
  function lanePointIn(x, y, minD, maxD, tries) {
    const pool = [], R = maxD + 200;
    for (let i = Math.floor((x - R) / RCELL); i <= Math.floor((x + R) / RCELL); i++) for (let j = Math.floor((y - R) / RCELL); j <= Math.floor((y + R) / RCELL); j++) { const a = rgrid.get(i * 65536 + j); if (a) for (const n of a) if (n.rank >= 3) pool.push(n); }
    if (!pool.length) return null;
    for (let k = 0; k < tries; k++) {
      const n = pool[Math.floor(Math.random() * pool.length)], m = RN[n.nb[Math.floor(Math.random() * n.nb.length)]];
      if (!m || Math.hypot(m.x - n.x, m.y - n.y) < 60) continue;
      const lp = lanePoint(n, m, 0.2 + Math.random() * 0.6), d = Math.hypot(lp.x - x, lp.y - y);
      if (d >= minD && d <= maxD && !W.pointBlocked(lp.x, lp.y, 6)) return lp;
    }
    return null;
  }
  W.LANE_SIDE = -1; W.LOST_D = 110; // narrow real streets: a car ~18 m off its road re-anchors to the nearest one
  W.nearestNode = (x, y) => nearestNode(x, y) || { id: 0, x, y, nb: [0] };
  W.nodePath = nodePath;
  W.route = (x, y, tx, ty) => { const pts = [{ x, y }]; if (RN.length) for (const id of nodePath(nearestNode(x, y).id, nearestNode(tx, ty).id)) pts.push({ x: RN[id].x, y: RN[id].y }); pts.push({ x: tx, y: ty }); return pts; };
  W.randomLanePoint = (x, y, minD, maxD) => (RN.length ? lanePointIn(x, y, minD, maxD, 40) : null);
  W.lanePointNear = (x, y, minD, maxD) => (RN.length ? lanePointIn(x, y, minD, maxD, 120) : null);
  // ---------- pavements (people on foot): a spot is { A, B, w, u, side, N }: on the pavement of edge A -> B, u units
  // from A, on the left (side 1) or right (-1) of the road looking from A to B, w from the centre line ----------
  function pavePos(e) {
    const ex = e.B.x - e.A.x, ey = e.B.y - e.A.y, l = Math.hypot(ex, ey) || 1, dx = ex / l, dy = ey / l;
    return { x: e.A.x + dx * e.u - dy * e.w * e.side, y: e.A.y + dy * e.u + dx * e.w * e.side, a: Math.atan2(dy, dx), len: l };
  }
  function paveIn(x, y, minD, maxD, tries) {
    const pool = [], R = maxD + 200;
    for (let i = Math.floor((x - R) / RCELL); i <= Math.floor((x + R) / RCELL); i++) for (let j = Math.floor((y - R) / RCELL); j <= Math.floor((y + R) / RCELL); j++) { const a = rgrid.get(i * 65536 + j); if (a) for (const n of a) if (n.un && n.un.length) pool.push(n); }
    if (!pool.length) return null;
    for (let k = 0; k < tries; k++) {
      const n = pool[Math.floor(Math.random() * pool.length)], i = Math.floor(Math.random() * n.un.length), m = RN[n.un[i]];
      if (!m) continue;
      const len = Math.hypot(m.x - n.x, m.y - n.y); if (len < 30) continue;
      const e = { A: n, B: m, w: n.uw[i], u: len * (0.1 + Math.random() * 0.8), side: Math.random() < 0.5 ? 1 : -1, N: RN }, q = pavePos(e), d = Math.hypot(q.x - x, q.y - y);
      if (d >= minD && d <= maxD && !W.pointBlocked(q.x, q.y, 4)) return e;
    }
    return null;
  }
  function paveNear(x, y) { // the closest pavement to (x, y): after being knocked down, running off, or a map rebuild
    const cx = Math.floor(x / RCELL), cy = Math.floor(y / RCELL); let best = null, bd = Infinity;
    for (let i = cx - 2; i <= cx + 2; i++) for (let j = cy - 2; j <= cy + 2; j++) { const a = rgrid.get(i * 65536 + j); if (a) for (const n of a) if (n.un) for (let k = 0; k < n.un.length; k++) {
      const m = RN[n.un[k]], ex = m.x - n.x, ey = m.y - n.y, ll = ex * ex + ey * ey || 1; let t = ((x - n.x) * ex + (y - n.y) * ey) / ll; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = n.x + ex * t, py = n.y + ey * t, d = Math.hypot(x - px, y - py) - n.uw[k] * 0.5; // prefer the road whose pavement it is on
      if (d < bd) { bd = d; const l = Math.sqrt(ll); best = { A: n, B: m, w: n.uw[k], u: t * l, side: (ex * (y - n.y) - ey * (x - n.x)) >= 0 ? 1 : -1, N: RN }; }
    } }
    return best;
  }
  W.pavementIn = (x, y, minD, maxD) => (RN.length ? paveIn(x, y, minD, maxD, 40) : null);
  W.pavementNear = (x, y) => (RN.length ? paveNear(x, y) : null);
  W.pavePos = pavePos;
  function nearestRoad(x, y) {
    let best = null, bd = Infinity;
    for (const t of tiles.values()) {
      if (!t.ready) continue; const gx = t.group.position.x, gy = t.group.position.z;
      for (const rd of t.roadLines) { const a = rd.p, pen = (8 - rd.rank) * 20; for (let i = 0; i < a.length - 2; i += 2) {
        const s = { x0: gx + a[i] * S, y0: gy + a[i + 1] * S, x1: gx + a[i + 2] * S, y1: gy + a[i + 3] * S }, d = segD(x, y, s) + pen;
        if (d < bd) { bd = d; const [px, py] = G.segClosest(x, y, s); best = { x: px, y: py, a: Math.atan2(s.y1 - s.y0, s.x1 - s.x0) }; }
      } }
    }
    return best;
  }
  const SH0 = { lat: 51.5074, lon: -0.1278 }, SHY = 110574 * S, SHX = 111320 * Math.cos((SH0.lat * Math.PI) / 180) * S;
  const UKW = (G.ukWorld = {
    S, start: START,
    init() {
      scene = G.render.scene; renderer = G.render.renderer; mats = makeMats(); UKW.mats = mats; // shared with js/ukrealism.js
      const nW = Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 2));
      for (let i = 0; i < nW; i++) { const w = new Worker("js/earth/osm_worker.js"); w.onmessage = (e) => { const p = pending.get(e.data.id); if (p) { pending.delete(e.data.id); p(e.data); } }; workers.push(w); }
      ou = lonToU(START.lon); ov = latToV(START.lat); scale = C * Math.cos(START.lat * D2R); OX = lastX = P.x; OY = lastY = P.y;
    },
    update() {
      if (!scene) return;
      const tgt = P.car || P;
      // a jump no car can make in one frame is the game teleporting the player (new game, load, hospital): keep the
      // same real place under them and put them back on the nearest road, instead of treating it as travel
      if (G.state.started && Math.hypot(tgt.x - lastX, tgt.y - lastY) > 2000) {
        // a new game starts at the start point; a jump to a real spot on this map (hospital, safehouse, a mission start)
        // goes there; a jump anywhere else (a far-off grid-city position from the old map) keeps the current real place
        const real = Math.hypot(tgt.x - OX, tgt.y - OY) < 30000 * S;
        const ll = !inGame ? START : real ? UKW.toLatLon(tgt.x, tgt.y) : UKW.toLatLon(lastX, lastY); inGame = true;
        anchors++; for (const t of tiles.values()) dispose(t); tiles.clear(); rehash();
        OX = tgt.x; OY = tgt.y; ou = lonToU(ll.lon); ov = latToV(ll.lat); placed = false; shiftAll(-Math.round(tgt.x), -Math.round(tgt.y));
      }
      lastX = tgt.x; lastY = tgt.y;
      if (Math.hypot(tgt.x - OX, tgt.y - OY) > 3000 * S) { // ~3 km out: shift everything back so the player is near the origin
        const dx = Math.round((OX - tgt.x) / 300) * 300, dy = Math.round((OY - tgt.y) / 300) * 300; /* whole collision cells (shiftSegs) */ ou -= dx / (scale * S); ov -= dy / (scale * S);
        OX -= dx; OY -= dy; shiftAll(dx, dy); // the new origin is where the player is; the shift brings it (and them) back to OX, OY
      }
      const [cx, cy] = tileOf(tgt.x, tgt.y), R = tgt.z > 400 ? 2 : 1, list = [];
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) list.push([dx * dx + dy * dy, cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy))]);
      list.sort((a, b) => a[0] - b[0]); for (const [, x, y, ring] of list) want(x, y, ring);
      for (const t of tiles.values()) if (Math.max(Math.abs(t.tx - cx), Math.abs(t.ty - cy)) > R + 1) { if (t.ready) unplaceSegs(t); dispose(t); tiles.delete(t.key); break; } // one a frame
      // at most once a second, and once every tile that has arrived is in (pavements by a neighbour's walls are checked against them)
      if (rgDirty && !rgJob && !buildQ.length && G.time - rgAt > 1) { rgDirty = false; rgAt = G.time; rgJob = graphJob(); rgShift = shiftN; }
      if (UKW_cull) UKW_cull();
      if (showQ.length) { const t = showQ[0]; if (!t.texUp) { t.texUp = true; if (!t.dead) try { renderer.initTexture(t.groundTex); } catch (e) { /* uploads on first draw */ } } else { showQ.shift(); if (!t.dead) t.group.visible = true; } }
      else if (buildQ.length) { const [t, r] = buildQ.shift(); if (t.myGen === gen && tiles.get(t.key) === t) build(t, r); else if (r.texture && r.texture.close) r.texture.close(); }
      else if (dressQ.length) { const [t, r] = dressQ[0]; if (t.dead || !G.ukRealism.tile(t, r)) { dressQ.shift(); if (!t.dead) shaderThenShow(t); } } // a few pieces a frame
      if (rgJob) { // a few ms per frame; a recentre mid-build makes its coordinates stale, so it starts again
        if (rgShift !== shiftN) { rgJob = null; rgDirty = true; }
        else { const t0 = performance.now(); let k = 0; rgDL = t0 + 2; while (rgJob && performance.now() - t0 < 2) { if (rgJob.next().done) rgJob = null; k++; } rgSlice = Math.max(rgSlice, performance.now() - t0); }
      }
      if (!placed) { // first time the tiles under the player are in: put them on the nearest real road
        const here = tiles.get(cx + "/" + cy);
        if (here && here.ready) { const rd = nearestRoad(tgt.x, tgt.y); if (rd) { placed = true;
          G.cars = G.cars.filter((c) => c === P.car); G.peds.length = 0; // the made-up city's parked cars and people do not belong here
          tgt.x = rd.x; tgt.y = rd.y; tgt.a = rd.a; if (tgt.vx !== undefined) tgt.vx = tgt.vy = 0;
          if (G.state.giveCar && !P.car && G.Car) { // a new game: the player's car waits at the kerb just ahead
            G.state.giveCar = false; const ca = Math.cos(rd.a), sa = Math.sin(rd.a), side = W.LANE_SIDE || -1;
            const c = new G.Car("sedan", rd.x + ca * 55 - sa * side * 22, rd.y + sa * 55 + ca * side * 22, rd.a); c.keep = true; c.mine = true; G.cars.push(c);
          }
          G.render.snapCamera(); } }
      }
    },
    hasRoads() { return RN.length > 0; },
    placeAgain() { placed = false; }, // a new game: put the player (and their car) on the nearest real road again
    _rebuild() { buildGraph(); }, // tests: time a graph rebuild
    _tiles: tiles, // tests
    _shift(dx, dy) { shiftAll(dx, dy); }, // tests: a recentre
    _chunks() { const job = graphJob(), out = []; for (;;) { const t = performance.now(), r = job.next(); out.push(Math.round(performance.now() - t)); if (r.done) break; } return out.join(' '); },
    _slice() { const v = rgSlice; rgSlice = 0; return v; }, // tests: longest per-frame slice of graph building since last asked
    // every place on the real map for the minimap / full map (js/ui.js): game places and the real services found
    places() { const out = []; for (const k in W.pois) { const o = W.pois[k]; if (o.x > -1e6) out.push({ x: o.x, y: o.y, kind: k, name: o.name, icon: o.icon, color: o.color }); }
      for (const k of ["bank", "casino", "hideout"]) { const o = W.places[k]; if (o && o.x > -1e6) out.push({ x: o.x, y: o.y, kind: k, name: k.toUpperCase() }); } return out; },
    placeLatLon(k) { return snapped[k] || placeLL[k] || null; },
    poiCounts() { const c = {}; for (const t of tiles.values()) if (t.ready) for (const q of t.pois) c[q.c] = (c[q.c] || 0) + 1; return c; },
    roads() { return { nodes: RN.length, signals: RN.filter((n) => n.sig).length, oneWayEdges: RN.reduce((s, n) => s + n.nb.filter((m) => !RN[m].nb.includes(n.id)).length, 0) }; },
    // multiplayer (js/net.js): each player's map is centred on themselves, so positions travel in one fixed
    // London-wide frame (game units, x east, y south of Charing Cross) and are turned back into local ones
    toShared(x, y) { const ll = UKW.toLatLon(x, y); return { x: (ll.lon - SH0.lon) * SHX, y: (SH0.lat - ll.lat) * SHY }; },
    fromShared(x, y) { return fromLatLon(SH0.lat - y / SHY, SH0.lon + x / SHX); },
    toLatLon(x, y) { return { lat: vToLat(ov + (y - OY) / (scale * S)), lon: uToLon(ou + (x - OX) / (scale * S)) }; },
    streetAt(x, y) {
      let best = null, bd = 30 * S;
      for (const t of tiles.values()) { if (!t.ready) continue; const gx = t.group.position.x, gy = t.group.position.z;
        for (const n of t.names) { const a = n.p; for (let i = 0; i < a.length - 2; i += 2) { const d = segD(x, y, { x0: gx + a[i] * S, y0: gy + a[i + 1] * S, x1: gx + a[i + 2] * S, y1: gy + a[i + 3] * S }); if (d < bd) { bd = d; best = n.n; } } } }
      return best;
    },
    stats() { let n = 0, s = 0; for (const t of tiles.values()) if (t.ready) { n++; s += t.segs.length; } return { tiles: n, segs: s, busy: [...tiles.values()].filter((t) => !t.ready && !t.failed).length + showQ.length + dressQ.length, failed: [...tiles.values()].filter((t) => t.failed).map((t) => t.error)[0] || null, placed, anchors, shifts: shiftN }; },
    attribution: "© OpenStreetMap contributors · OpenFreeMap · OpenMapTiles",
  });
})();
