// ---------- THE REAL UK as the game's map (stage 1, behind ?world=uk; see docs/UK_WORLD_PLAN.md) ----------
// OpenStreetMap buildings, roads, water and parks from OpenFreeMap vector tiles, built in workers
// (earth/osm_worker.js, shared with the earth.html prototype) and streamed around the player.
// The game's world is level for now, so the worker skips terrain (flat: true).
//
// Units: the game uses ~6 units per metre (a car is ~30 units long). Tiles are built in metres and drawn scaled.
// Frames: OSM local x east, z south (metres) -> game x = east, y = south (units). three.js: X = x, Y = up, Z = y.
// The UK is millions of units across, too far for GPU float precision, so when the player gets ~3 km from the
// origin, the world and every entity shift back by the same amount (recentre).
(function () {
  const UK = (G.UK = new URLSearchParams(location.search).get("world") === "uk");
  if (!UK) return;
  const W = G.world, P = G.player;
  const S = 6, Z = 14, C = 40075016.686, D2R = Math.PI / 180, R2D = 180 / Math.PI, CELL = 150; // CELL: collision grid in game units
  const lonToU = (lon) => (lon + 180) / 360;
  const latToV = (lat) => { const s = Math.sin(lat * D2R); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
  const vToLat = (v) => Math.atan(Math.sinh(Math.PI * (1 - 2 * v))) * R2D, uToLon = (u) => u * 360 - 180;
  const START = { lat: 51.5080, lon: -0.1281, name: "Trafalgar Square, London" };

  let scene = null, renderer = null, ou = 0, ov = 0, scale = C, OX = 0, OY = 0; // origin: mercator (ou, ov) sits at game point (OX, OY)
  const tiles = new Map(); let gen = 0, placed = false, lastX = 0, lastY = 0, inGame = false;
  const workers = [], pending = new Map(); let jobId = 0, rr = 0;
  const segs = new Map(); // collision hash: cell -> wall segments (game units)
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

  function want(tx, ty, ring) {
    const key = tx + "/" + ty; if (tiles.has(key)) return;
    const t = { key, tx, ty, ready: false, group: null, myGen: gen, segs: [] };
    tiles.set(key, t);
    const mob = G.settings && G.settings.mobile, texSize = ring === 0 ? (mob ? 1024 : 2048) : mob ? 512 : 1024;
    run({ z: Z, x: tx, y: ty, k: scale / C, texSize, detail: ring <= 1, flat: true }).then((r) => {
      if (t.myGen !== gen || tiles.get(key) !== t) { if (r.texture && r.texture.close) r.texture.close(); return; }
      if (r.error) { t.failed = true; t.error = r.error; return; }
      build(t, r);
    });
  }

  function build(t, r) {
    const group = new THREE.Group(); group.scale.setScalar(S); group.position.set(tileX(t.tx), 0, tileY(t.ty));
    const gg = new THREE.BufferGeometry();
    gg.setAttribute("position", new THREE.BufferAttribute(r.ground.pos, 3)); gg.setAttribute("uv", new THREE.BufferAttribute(r.ground.uv, 2));
    gg.setIndex(new THREE.BufferAttribute(r.ground.idx, 1)); gg.computeVertexNormals();
    const tex = new THREE.Texture(r.texture); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy(); tex.flipY = false; tex.needsUpdate = true;
    const ground = new THREE.Mesh(gg, new THREE.MeshLambertMaterial({ map: tex })); ground.receiveShadow = true; group.add(ground);
    if (r.buildings.idx.length) {
      const bg = new THREE.BufferGeometry(), b = r.buildings;
      bg.setAttribute("position", new THREE.BufferAttribute(b.pos, 3)); bg.setAttribute("normal", new THREE.BufferAttribute(b.nor, 3));
      bg.setAttribute("uv", new THREE.BufferAttribute(b.uv, 2)); bg.setAttribute("color", new THREE.BufferAttribute(b.col, 3));
      bg.setIndex(new THREE.BufferAttribute(b.idx, 1)); bg.computeBoundingSphere();
      const m = new THREE.Mesh(bg, mats.bld); m.castShadow = m.receiveShadow = true; group.add(m);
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
    Object.assign(t, { group, T: r.T, names: r.names, roadLines: r.roadLines, footLines: r.footLines, ready: true, tex: r.texture });
    placeSegs(t); scene.add(group); rgDirty = true;
    if (G.ukRealism) G.ukRealism.tile(t, r); // realism pass adds to the tile's group (js/ukrealism.js)
  }
  // (re)compute a tile's segments in game units and add them to the collision hash
  let segId = 0;
  function placeSegs(t) {
    const gx = t.group.position.x, gy = t.group.position.z;
    for (const s of t.segs) {
      s.x0 = gx + s.mx0 * S; s.y0 = gy + s.mz0 * S; s.x1 = gx + s.mx1 * S; s.y1 = gy + s.mz1 * S; s.i = s.i || ++segId;
      const cx0 = Math.floor(Math.min(s.x0, s.x1) / CELL), cx1 = Math.floor(Math.max(s.x0, s.x1) / CELL), cy0 = Math.floor(Math.min(s.y0, s.y1) / CELL), cy1 = Math.floor(Math.max(s.y0, s.y1) / CELL);
      for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) { const k = cx * 65536 + cy; let a = segs.get(k); if (!a) segs.set(k, (a = [])); a.push(s); }
    }
  }
  function rehash() { segs.clear(); for (const t of tiles.values()) if (t.ready) placeSegs(t); }
  function dispose(t) {
    t.dead = true; if (!t.group) return; rgDirty = true;
    scene.remove(t.group);
    t.group.traverse((o) => { if (o.geometry && o.geometry !== mats.trunkGeo && o.geometry !== mats.crownGeo) o.geometry.dispose(); if (o.material && o.material.map && o.material !== mats.bld) { o.material.map.dispose(); o.material.dispose(); } });
    if (t.tex && t.tex.close) t.tex.close();
  }

  // ---------- the world API the rest of the game uses, answered from the real map ----------
  let qStamp = 0;
  W.query = (x, y, r) => {
    const out = []; qStamp++;
    for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++) for (let cy = Math.floor((y - r) / CELL); cy <= Math.floor((y + r) / CELL); cy++) {
      const a = segs.get(cx * 65536 + cy); if (a) for (const s of a) if (s.q !== qStamp) { s.q = qStamp; out.push(s); }
    }
    return out;
  };
  const segD = (x, y, s) => { const dx = s.x1 - s.x0, dy = s.y1 - s.y0, l = dx * dx + dy * dy; let k = l ? ((x - s.x0) * dx + (y - s.y0) * dy) / l : 0; k = k < 0 ? 0 : k > 1 ? 1 : k; return Math.hypot(x - (s.x0 + dx * k), y - (s.y0 + dy * k)); };
  G.segClosest = (x, y, s) => { const dx = s.x1 - s.x0, dy = s.y1 - s.y0, l = dx * dx + dy * dy; let k = l ? ((x - s.x0) * dx + (y - s.y0) * dy) / l : 0; k = k < 0 ? 0 : k > 1 ? 1 : k; return [s.x0 + dx * k, s.y0 + dy * k]; };
  W.pointBlocked = (x, y, pad = 0) => { for (const s of W.query(x, y, pad + 2)) if (segD(x, y, s) < pad + 1.5) return s; return null; };
  W.groundAt = () => [0, null]; // level ground; roofs come with the terrain stage
  W.waterAt = () => false; W.softAt = () => null; W.tileAt = () => W.TT.ROAD; W.isRoad = () => true;
  W.cityAt = () => null;
  // the label in the corner shows the real street name (looked up at most twice a second: it scans road lines)
  let dQ = { t: -9, x: 0, y: 0, n: "" };
  W.districtAt = (x, y) => {
    if (G.time - dQ.t < 0.5 && Math.abs(x - dQ.x) + Math.abs(y - dQ.y) < 300) return dQ.n;
    dQ = { t: G.time, x, y, n: (G.ukWorld && G.ukWorld.streetAt(x, y)) || dQ.n || "London" }; return dQ.n;
  };
  // Neon Bay's fixed places (crib, shops, hospital...) are moved off the map until stage 3 places them at real spots
  for (const k in W.pois) { W.pois[k].x = -1e7; W.pois[k].y = -1e7; }

  // ---------- streaming, placing the player, recentring ----------
  function shiftAll(dx, dy) { // move the player, every vehicle and person, the tiles and the collision hash by (dx, dy)
    OX += dx; OY += dy;
    for (const t of tiles.values()) if (t.group) t.group.position.add(new THREE.Vector3(dx, 0, dy));
    const mv = (e) => { if (e) { e.x += dx; e.y += dy; } };
    mv(P); for (const c of G.cars) mv(c); for (const p of G.peds) mv(p);
    for (const n of RN) mv(n); rgHash();
    for (const c of G.cars) if (c.ai && c.ai.path) c.ai.path = null; // police / ambulance routes are re-planned
    rehash(); if (G.render.snapCamera) G.render.snapCamera();
  }

  // ---------- road graph (stage 2): the real roads as the junction graph traffic, police and GPS drive on ----------
  // Built from the loaded tiles' road lines. Vertices shared by two roads are junctions (also across tile edges);
  // in between, a vertex is kept every ~15 m so curves stay smooth but segments stay long enough for the AI.
  // One-way streets only get the forward edge. UK traffic keeps LEFT (W.LANE_SIDE = -1).
  let RN = [], rgDirty = false, rgAt = -9;
  const RCELL = 300, rgrid = new Map(), JK = 10, KEEP = 90;
  function rgHash() {
    rgrid.clear();
    for (const n of RN) { const k = Math.floor(n.x / RCELL) * 65536 + Math.floor(n.y / RCELL); let a = rgrid.get(k); if (!a) rgrid.set(k, (a = [])); a.push(n); }
  }
  function buildGraph() {
    const lines = [];
    for (const t of tiles.values()) {
      if (!t.ready) continue; const gx = t.group.position.x, gy = t.group.position.z;
      for (const rd of t.roadLines) { const p = rd.p, pts = []; for (let i = 0; i < p.length; i += 2) pts.push(gx + p[i] * S, gy + p[i + 1] * S); lines.push({ rd, pts }); }
    }
    const vkey = (x, y) => Math.round(x / JK) + "," + Math.round(y / JK);
    const count = new Map(); // how many road lines touch a point: 2+ = junction
    for (const L of lines) { const seen = new Set(); for (let i = 0; i < L.pts.length; i += 2) { const k = vkey(L.pts[i], L.pts[i + 1]); if (!seen.has(k)) { seen.add(k); count.set(k, (count.get(k) || 0) + 1); } } }
    const nodes = [], byKey = new Map();
    const nodeAt = (x, y, rd) => {
      const k = vkey(x, y); let n = byKey.get(k);
      if (!n) { n = { id: nodes.length, x, y, nb: [], rank: 0, lw: 0, deg: 0 }; nodes.push(n); byKey.set(k, n); }
      if (rd.rank > n.rank) n.rank = rd.rank;
      n.lw = Math.max(n.lw, rd.one ? 0 : Math.min(22, Math.max(9, rd.w * S * 0.25))); // lane centre: a quarter of the road width
      return n;
    };
    const link = (a, b) => { if (a !== b && !a.nb.includes(b.id)) a.nb.push(b.id); };
    for (const { rd, pts } of lines) {
      const keep = [0]; let acc = 0;
      for (let i = 2; i < pts.length; i += 2) {
        acc += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
        if (i === pts.length - 2 || acc >= KEEP || count.get(vkey(pts[i], pts[i + 1])) > 1) { keep.push(i); acc = 0; }
      }
      for (let j = 1; j < keep.length; j++) {
        const a = nodeAt(pts[keep[j - 1]], pts[keep[j - 1] + 1], rd), b = nodeAt(pts[keep[j]], pts[keep[j] + 1], rd);
        a.deg++; b.deg++;
        if (rd.one >= 0) link(a, b); // OSM oneway: 1 = along the line, -1 = against it
        if (rd.one <= 0) link(b, a);
      }
    }
    for (const n of nodes) { // the end of the loaded map (or a one-way dead end): allow a U-turn instead of stranding cars
      if (!n.nb.length) for (const m of nodes) if (m.nb.includes(n.id)) { n.nb.push(m.id); break; }
    }
    // traffic lights where main roads meet: real junctions of 3+ ways (2+ main), at most one set per ~60 m (dual
    // carriageways and slip lanes make clusters of junction nodes; one light each would stop traffic every few metres)
    const lit = [];
    for (const n of nodes.filter((m) => m.deg >= 3 && m.rank >= 5).sort((a, b) => b.rank - a.rank || b.deg - a.deg)) {
      if (lit.some((m) => Math.abs(m.x - n.x) + Math.abs(m.y - n.y) < 360)) continue;
      n.sig = { off: ((n.id * 7) % 10) * 1.9 }; lit.push(n);
    }
    RN = nodes; W.nodes = nodes; W.signals = nodes.filter((n) => n.sig); rgHash();
    // every car on the old graph moves to the nearest new edge that points the way it is facing
    for (const c of G.cars) {
      if (!c.ai) continue;
      if (c.ai.path) c.ai.path = null;
      if (c.driver === "ai" && c.ai.from !== undefined) anchor(c);
    }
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
  function nodePath(a, b) {
    if (!RN[a] || !RN[b] || a === b) return [a];
    const g = new Float64Array(RN.length).fill(Infinity), prev = new Int32Array(RN.length).fill(-1), heap = [];
    const h = (i) => Math.hypot(RN[i].x - RN[b].x, RN[i].y - RN[b].y);
    const push = (f, i) => { heap.push([f, i]); let k = heap.length - 1; while (k) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
    g[a] = 0; prev[a] = a; push(h(a), a); let n = 0;
    while (heap.length && n++ < 60000) {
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
        const ll = inGame ? UKW.toLatLon(lastX, lastY) : START; inGame = true; // a new game starts at the start point, later jumps keep the real place
        for (const t of tiles.values()) dispose(t); tiles.clear(); rehash();
        OX = tgt.x; OY = tgt.y; ou = lonToU(ll.lon); ov = latToV(ll.lat); placed = false; shiftAll(-Math.round(tgt.x), -Math.round(tgt.y));
      }
      lastX = tgt.x; lastY = tgt.y;
      if (Math.hypot(tgt.x - OX, tgt.y - OY) > 3000 * S) { // ~3 km out: shift everything back so the player is near the origin
        const dx = Math.round(OX - tgt.x), dy = Math.round(OY - tgt.y); ou -= dx / (scale * S); ov -= dy / (scale * S); shiftAll(dx, dy);
      }
      const [cx, cy] = tileOf(tgt.x, tgt.y), R = tgt.z > 400 ? 2 : 1, list = [];
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) list.push([dx * dx + dy * dy, cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy))]);
      list.sort((a, b) => a[0] - b[0]); for (const [, x, y, ring] of list) want(x, y, ring);
      let dropped = false;
      for (const t of tiles.values()) if (Math.max(Math.abs(t.tx - cx), Math.abs(t.ty - cy)) > R + 1) { dispose(t); tiles.delete(t.key); dropped = true; }
      if (dropped) rehash();
      if (rgDirty && G.time - rgAt > 1) { rgDirty = false; rgAt = G.time; buildGraph(); } // at most once a second
      if (!placed) { // first time the tiles under the player are in: put them on the nearest real road
        const here = tiles.get(cx + "/" + cy);
        if (here && here.ready) { const rd = nearestRoad(tgt.x, tgt.y); if (rd) { placed = true;
          G.cars = G.cars.filter((c) => c === P.car); G.peds.length = 0; // the made-up city's parked cars and people do not belong here
          for (const id of ["minimap", "gpsdist"]) { const el = document.getElementById(id); if (el) el.style.display = "none"; } tgt.x = rd.x; tgt.y = rd.y; tgt.a = rd.a; if (tgt.vx !== undefined) tgt.vx = tgt.vy = 0; G.render.snapCamera(); } }
      }
    },
    hasRoads() { return RN.length > 0; },
    roads() { return { nodes: RN.length, signals: RN.filter((n) => n.sig).length, oneWayEdges: RN.reduce((s, n) => s + n.nb.filter((m) => !RN[m].nb.includes(n.id)).length, 0) }; },
    toLatLon(x, y) { return { lat: vToLat(ov + (y - OY) / (scale * S)), lon: uToLon(ou + (x - OX) / (scale * S)) }; },
    streetAt(x, y) {
      let best = null, bd = 30 * S;
      for (const t of tiles.values()) { if (!t.ready) continue; const gx = t.group.position.x, gy = t.group.position.z;
        for (const n of t.names) { const a = n.p; for (let i = 0; i < a.length - 2; i += 2) { const d = segD(x, y, { x0: gx + a[i] * S, y0: gy + a[i + 1] * S, x1: gx + a[i + 2] * S, y1: gy + a[i + 3] * S }); if (d < bd) { bd = d; best = n.n; } } } }
      return best;
    },
    stats() { let n = 0, s = 0; for (const t of tiles.values()) if (t.ready) { n++; s += t.segs.length; } return { tiles: n, segs: s, busy: [...tiles.values()].filter((t) => !t.ready && !t.failed).length, failed: [...tiles.values()].filter((t) => t.failed).map((t) => t.error)[0] || null, placed }; },
    attribution: "© OpenStreetMap contributors · OpenFreeMap · OpenMapTiles",
  });
})();
