// ---------- London landmarks as proper models at their real spots (UK map, plan M1; see docs/GAME_PLAN.md) ----------
// Each landmark: a real lat/lon, a model built in metres (y up, -z = north), and a footprint radius inside which the
// map's own extruded block is hidden (OSM draws Nelson's Column as a stepped brick block). Collision is untouched:
// the map's walls stay, so you still bump into the plinth. Called from js/ukrealism.js for every tile it builds.
(function () {
  if (!G.UK) return;
  let mats = null;
  const cache = {};

  function makeMats() {
    mats = {
      stone: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.02 }),
      bronze: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.45 }), // weathered, not polished
      water: new THREE.MeshStandardMaterial({ color: 0x2b4752, roughness: 0.06, metalness: 0.35, transparent: true, opacity: 0.92 }),
      spray: new THREE.MeshBasicMaterial({ color: 0xe8f2f6, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }),
    };
  }

  // ---------- geometry helpers (metres) ----------
  const merge = (parts) => G.ukRealism.colored(parts);
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const cyl = (rt, rb, h, y, seg = 32) => new THREE.CylinderGeometry(rt, rb, h, seg).translate(0, y + h / 2, 0);
  const blob = (sx, sy, sz, x, y, z) => new THREE.SphereGeometry(1, 18, 12).scale(sx, sy, sz).translate(x, y, z);
  const lathe = (pts, seg = 48) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);

  function fluted(r0, r1, h, y, flutes) { // a Corinthian shaft: tapering, with shallow vertical flutes
    const g = new THREE.CylinderGeometry(r1, r0, h, flutes * 4, 8, true), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), a = Math.atan2(z, x), k = 1 - 0.035 * Math.max(0, Math.cos(a * flutes));
      p.setX(i, x * k); p.setZ(i, z * k);
    }
    g.computeVertexNormals(); return g.translate(0, y + h / 2, 0);
  }

  function lion(fz) { // Landseer-style couchant lion, ~6.5 m long, facing +z (or -z when fz = -1); bronze parts
    const s = fz, P = [];
    P.push(blob(1.05, 0.8, 2.9, 0, 1.0, -0.5 * s), blob(1.25, 0.95, 1.3, 0, 1.0, -2.3 * s), blob(1.05, 1.15, 1.0, 0, 1.45, 1.05 * s)); // long low body, haunch, chest
    P.push(blob(1.15, 1.3, 0.8, 0, 2.2, 1.55 * s), blob(0.62, 0.72, 0.85, 0, 2.45, 2.15 * s), blob(0.4, 0.36, 0.55, 0, 2.15, 2.85 * s)); // mane, head, muzzle
    P.push(box(0.9, 0.25, 0.5, 0, 2.95, 2.0 * s), blob(0.18, 0.22, 0.12, -0.45, 3.0, 1.95 * s), blob(0.18, 0.22, 0.12, 0.45, 3.0, 1.95 * s)); // brow and ears
    for (const x of [-0.62, 0.62]) P.push(new THREE.CapsuleGeometry(0.33, 2.1, 4, 10).rotateX(Math.PI / 2).translate(x, 0.33, 2.55 * s));
    for (const x of [-1.15, 1.15]) P.push(blob(0.45, 0.5, 1.2, x, 0.5, -2.1 * s));
    P.push(new THREE.CapsuleGeometry(0.13, 2.6, 3, 8).rotateX(Math.PI / 2).translate(1.3, 0.2, -3.4 * s));
    return P;
  }

  function nelson() { // the column: steps, pedestal with bronze reliefs, lions, fluted shaft, bronze capital, statue; ~52 m
    const granite = 0xa9a397, grey = 0x8f8a80, light = 0xc7c0b0, bronze = 0x5c4b36, B = [], S = [];
    S.push([box(17, 0.35, 17, 0, 0.175, 0), grey], [box(16, 0.35, 16, 0, 0.525, 0), granite], [box(15, 0.35, 15, 0, 0.875, 0), grey]);
    S.push([box(10.2, 0.8, 10.2, 0, 1.45, 0), granite], [box(9.2, 8.2, 9.2, 0, 5.95, 0), light], [box(10, 0.6, 10, 0, 10.35, 0), granite], [box(9.4, 0.45, 9.4, 0, 10.85, 0), light]);
    for (const [x, z, w, d] of [[0, -4.63, 5.6, 0.12], [0, 4.63, 5.6, 0.12], [-4.63, 0, 0.12, 5.6], [4.63, 0, 0.12, 5.6]]) B.push([box(w, 4.2, d, x, 5.6, z), bronze]); // the four reliefs
    for (const [x, z, fz] of [[-6.6, -8.2, -1], [6.6, -8.2, -1], [-6.6, 8.2, 1], [6.6, 8.2, 1]]) { // lions on their plinths at the corners
      S.push([box(3.4, 1.7, 8.2, x, 1.9, z), granite], [box(3.7, 0.25, 8.5, x, 2.85, z), grey]);
      for (const g of lion(fz)) B.push([g.translate(x, 2.95, z), bronze]);
    }
    S.push([lathe([[0, 11.1], [2.7, 11.1], [2.7, 11.5], [2.45, 11.8], [2.55, 12.1], [2.3, 12.5], [2.15, 13.1], [0, 13.1]]), light]);
    S.push([fluted(2.0, 1.68, 27, 13.1, 24), light]);
    B.push([lathe([[1.68, 40.0], [1.8, 41.2], [2.2, 42.6], [2.75, 44.1], [0, 44.1]], 32), bronze]);
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; B.push([blob(0.35, 0.9, 0.18, Math.cos(a) * 2.1, 42.4, Math.sin(a) * 2.1).rotateY(0), bronze]); } // acanthus leaves
    S.push([box(5.6, 0.6, 5.6, 0, 44.4, 0), light], [cyl(1.5, 1.6, 1.6, 44.7), light], [cyl(1.7, 1.7, 0.25, 46.05), granite]);
    const st = 0xb8ad97; // Nelson in Craigleith sandstone, facing south down Whitehall
    S.push([cyl(0.6, 0.85, 2.9, 46.3, 16), st], [cyl(0.55, 0.62, 1.4, 49.2, 16), st], [blob(0.36, 0.42, 0.36, 0, 51.0, 0), st], [box(0.95, 0.3, 0.36, 0, 51.5, 0), st]);
    S.push([new THREE.CapsuleGeometry(0.17, 1.4, 3, 8).rotateZ(0.12).translate(-0.72, 49.4, 0.05), st], [new THREE.CapsuleGeometry(0.14, 1.6, 3, 8).rotateZ(-0.05).translate(0.65, 48.2, 0.15), st]);
    return { stone: merge(S), bronze: merge(B), spray: [] };
  }

  function fountain() { // Lutyens fountain: wide granite basin (~26 m), two-tier bowl, central jet and falling sheets
    const granite = 0xb7b0a2, light = 0xcfc8b8, S = [], R = 13;
    S.push([lathe([[R - 1.2, 0], [R, 0], [R, 0.7], [R - 0.15, 0.88], [R - 1.0, 0.88], [R - 1.2, 0.7]], 72), granite]);
    S.push([lathe([[0, 0.5], [0.9, 0.5], [0.75, 1.4], [0.7, 2.0], [1.6, 2.3], [3.3, 2.75], [3.45, 2.95], [3.1, 3.0], [1.0, 2.85],
      [0.5, 3.2], [0.45, 4.2], [1.0, 4.4], [1.65, 4.75], [1.7, 4.9], [0.3, 4.85], [0.22, 5.5], [0, 5.6]]), light]);
    const water = new THREE.CircleGeometry(R - 1.15, 64).rotateX(-Math.PI / 2).translate(0, 0.55, 0);
    const spray = [new THREE.CylinderGeometry(0.06, 0.38, 6.5, 12, 1, true).translate(0, 8.85, 0), new THREE.CylinderGeometry(3.3, 3.9, 2.35, 32, 1, true).translate(0, 1.6, 0),
      new THREE.CylinderGeometry(1.65, 2.0, 1.9, 24, 1, true).translate(0, 3.85, 0)];
    return { stone: merge(S), bronze: null, water, spray: spray.map((g) => g) };
  }

  // real spots (lat, lon), model, footprint radius (m) of the map block to hide, facing (radians about y)
  const SPOTS = [
    { id: "nelson", lat: 51.507740, lon: -0.128022, model: nelson, hide: 13, rot: 0 },
    { id: "fountainW", lat: 51.508035, lon: -0.128455, model: fountain, hide: 0, rot: 0 },
    { id: "fountainE", lat: 51.508035, lon: -0.127590, model: fountain, hide: 0, rot: 0 },
  ];

  function local(t, lat, lon) { // lat/lon -> this tile's local metres (affine fit from the map's own inverse, exact enough over a tile)
    const W = G.ukWorld, gx = t.group.position.x, gy = t.group.position.z, d = 400;
    const a = W.toLatLon(gx, gy), b = W.toLatLon(gx + d, gy), c = W.toLatLon(gx, gy + d);
    const lonX = (b.lon - a.lon) / d, latY = (c.lat - a.lat) / d;
    return { x: (lon - a.lon) / lonX / 6, z: (lat - a.lat) / latY / 6 };
  }

  function hideBlock(t, x, z, rad) { // collapse the map's building triangles whose centre lies inside the footprint
    const m = t.group.children.find((c) => c.isMesh && G.ukWorld.mats && c.material === G.ukWorld.mats.bld); if (!m) return 0;
    const ix = m.geometry.index, p = m.geometry.attributes.position, A = ix.array; let n = 0;
    for (let i = 0; i < A.length; i += 3) {
      const cx = (p.getX(A[i]) + p.getX(A[i + 1]) + p.getX(A[i + 2])) / 3, cz = (p.getZ(A[i]) + p.getZ(A[i + 1]) + p.getZ(A[i + 2])) / 3;
      if ((cx - x) ** 2 + (cz - z) ** 2 < rad * rad) { A[i + 1] = A[i + 2] = A[i]; n++; }
    }
    if (n) ix.needsUpdate = true; return n;
  }

  const LM = (G.ukLandmarks = {
    spots: SPOTS, hidden: 0,
    tile(t, r) {
      if (!mats) makeMats();
      for (const s of SPOTS) {
        const { x, z } = local(t, s.lat, s.lon), T = r.T;
        if (s.hide && x > -s.hide && z > -s.hide && x < T + s.hide && z < T + s.hide) LM.hidden += hideBlock(t, x, z, s.hide);
        if (x < 0 || z < 0 || x >= T || z >= T) continue; // the tile holding the spot builds the model
        const geo = cache[s.model.name] || (cache[s.model.name] = s.model()), g = new THREE.Group();
        g.position.set(x, 0, z); g.rotation.y = s.rot; g.name = "landmark:" + s.id;
        for (const [k, mat] of [["stone", mats.stone], ["bronze", mats.bronze]]) if (geo[k]) { const m = new THREE.Mesh(geo[k], mat); m.castShadow = m.receiveShadow = true; g.add(m); }
        if (geo.water) g.add(new THREE.Mesh(geo.water, mats.water));
        for (const sg of geo.spray) { const m = new THREE.Mesh(sg, mats.spray); m.renderOrder = 3; g.add(m); }
        t.group.add(g);
      }
    },
    find(id) { let hit = null; G.render.scene.traverse((o) => { if (!hit && o.name === "landmark:" + id) hit = o; }); return hit; }, // tests / debugging
  });
  (function shimmer() { // falling water flickers a little
    if (mats) mats.spray.opacity = 0.27 + Math.sin(performance.now() * 0.011) * 0.04 + Math.sin(performance.now() * 0.023) * 0.03;
    requestAnimationFrame(shimmer);
  })();
})();
