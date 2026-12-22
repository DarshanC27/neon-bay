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

  // ---------- shared pieces ----------
  const cone = (r, h, y, seg = 4, x = 0, z = 0) => new THREE.ConeGeometry(r, h, seg).rotateY(seg === 4 ? Math.PI / 4 : 0).translate(x, y + h / 2, z);
  const ribs = (out, w, y0, y1, n, col) => { // thin vertical Gothic ribs on all four faces of a w-wide square shaft
    for (let i = 0; i < n; i++) { const o = -w / 2 + (w * (i + 0.5)) / n; for (const [x, z, a, b] of [[o, w / 2, 0.3, 0.25], [o, -w / 2, 0.3, 0.25], [w / 2, o, 0.25, 0.3], [-w / 2, o, 0.25, 0.3]]) out.push([box(a, y1 - y0, b, x, (y0 + y1) / 2, z), col]); }
  };
  const courses = (out, w, ys, col) => { for (const y of ys) out.push([box(w + 0.6, 0.5, w + 0.6, 0, y, 0), col]); };
  const slots = (out, w, ys, n, col, h = 4) => { // dark lancet windows on four faces
    for (const y of ys) for (let i = 0; i < n; i++) { const o = -w / 2 + (w * (i + 0.5)) / n; out.push([box(1.1, h, 0.2, o, y, w / 2 + 0.05), col], [box(1.1, h, 0.2, o, y, -w / 2 - 0.05), col], [box(0.2, h, 1.1, w / 2 + 0.05, y, o), col], [box(0.2, h, 1.1, -w / 2 - 0.05, y, o), col]); }
  };
  function pediment(span, h, depth, x, y, z, alongZ = true) { // triangular gable, its base `span` wide
    const s = new THREE.Shape(); s.moveTo(-span / 2, 0); s.lineTo(span / 2, 0); s.lineTo(0, h); s.lineTo(-span / 2, 0);
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
    if (alongZ) g.rotateY(Math.PI / 2); return g.translate(x, y, z);
  }
  function unionFlag(x, y, z) { // flag on a pole, 6 x 3 m, in the plane x = const
    const navy = 0x1f3168, red = 0xc4202c, white = 0xf2f2f2;
    return [[box(0.06, 3, 6, x, y, z), navy], [box(0.08, 0.9, 6, x, y, z), white], [box(0.08, 3, 0.9, x, y, z), white], [box(0.1, 0.5, 6, x, y, z), red], [box(0.1, 3, 0.5, x, y, z), red]];
  }

  // ---------- Palace of Westminster: Elizabeth Tower (Big Ben), Victoria Tower, Central Tower ----------
  function elizabeth() { // 96 m: ribbed shaft, clock stage with four dials, belfry, slate spire with gilded lantern
    const lime = 0xcdb98e, dark = 0xa48f66, slate = 0x3c4850, gold = 0xc9a23a, dial = 0xefe8d6, ink = 0x24221f, S = [], B = [];
    S.push([box(12, 55, 12, 0, 27.5, 0), lime]); ribs(S, 12, 2, 54, 4, dark); courses(S, 12, [12, 24, 36, 48, 54.5], dark);
    for (const [x, z] of [[6, 6], [-6, 6], [6, -6], [-6, -6]]) S.push([box(1.4, 68, 1.4, x, 34, z), dark]);
    slots(S, 12, [30, 42], 3, ink, 6);
    S.push([box(13.4, 13, 13.4, 0, 61.5, 0), lime], [box(14, 0.8, 14, 0, 55.2, 0), dark], [box(14, 0.8, 14, 0, 67.8, 0), dark]);
    for (const [x, z, ry] of [[0, 6.75, 0], [0, -6.75, Math.PI], [6.75, 0, Math.PI / 2], [-6.75, 0, -Math.PI / 2]]) { // dials face out
      const d = new THREE.CylinderGeometry(3.5, 3.5, 0.2, 40).rotateX(Math.PI / 2).rotateY(ry).translate(x, 61.5, z); S.push([d, dial]);
      B.push([new THREE.TorusGeometry(3.55, 0.28, 6, 40).rotateY(ry).translate(x * 1.015, 61.5, z * 1.015), gold]);
      const hand = (len, a) => box(0.25, len, 0.12, 0, len / 2, 0).rotateZ(a).rotateY(ry).translate(x * 1.03, 61.5, z * 1.03);
      B.push([hand(2.9, -0.5), ink], [hand(2.0, 2.2), ink]);
    }
    S.push([box(11.5, 8, 11.5, 0, 72, 0), lime]); slots(S, 11.5, [72], 3, ink, 5.5);
    for (const [x, z] of [[5.8, 5.8], [-5.8, 5.8], [5.8, -5.8], [-5.8, -5.8]]) B.push([cone(0.8, 6, 75, 6, x, z), gold]);
    S.push([cone(8.4, 14, 76), slate]); B.push([box(3, 4, 3, 0, 91, 0), gold], [cone(1.1, 6, 93, 8), gold]);
    return { stone: merge(S), bronze: merge(B), spray: [] };
  }
  function victoriaTower() { // 98 m: massive square tower, octagonal corner turrets, flag
    const lime = 0xcdb98e, dark = 0xa48f66, slate = 0x3c4850, gold = 0xc9a23a, ink = 0x24221f, S = [], B = [];
    S.push([box(23, 85, 23, 0, 42.5, 0), lime]); ribs(S, 23, 4, 84, 6, dark); courses(S, 23, [14, 28, 42, 56, 70, 84], dark); slots(S, 23, [35, 50, 64, 77], 4, ink, 7);
    for (const [x, z] of [[11.5, 11.5], [-11.5, 11.5], [11.5, -11.5], [-11.5, -11.5]]) { S.push([new THREE.CylinderGeometry(2.3, 2.3, 92, 8).translate(x, 46, z), dark]); B.push([cone(2.4, 7, 92, 8, x, z), gold]); }
    S.push([box(24, 2, 24, 0, 86, 0), dark], [cone(15, 5, 87), slate], [cyl(0.18, 0.2, 16, 92, 8), 0x8a8a8a]);
    S.push(...unionFlag(0, 106, 3.2));
    return { stone: merge(S), bronze: merge(B), spray: [] };
  }
  function centralTower() { // 91 m octagonal lantern tower with a stone spire, rising from the palace roof
    const lime = 0xcdb98e, dark = 0xa48f66, ink = 0x24221f, S = [];
    S.push([new THREE.CylinderGeometry(9, 9.5, 60, 8).translate(0, 30, 0), lime], [new THREE.CylinderGeometry(9.8, 9.8, 1.2, 8).translate(0, 60, 0), dark]);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + Math.PI / 8; S.push([box(2, 9, 0.3, 0, 50, 0).rotateY(-a + Math.PI / 2).translate(Math.cos(a) * 9.05, 0, Math.sin(a) * 9.05), ink]); }
    S.push([cone(9.3, 31, 60.6, 8), lime]);
    return { stone: merge(S), bronze: null, spray: [] };
  }

  // ---------- Tower Bridge: two Gothic towers, high walkways, blue suspension chains (road deck is the map's) ----------
  function towerBridge() {
    const stone = 0xcbc3b2, slate = 0x48525a, blue = 0x7ea8cc, white = 0xe9eef2, gold = 0xc9a23a, ink = 0x2a2724, S = [], B = [];
    for (const zc of [-40, 40]) {
      for (const x of [-9.25, 9.25]) S.push([box(9.5, 12, 18, x, 6, zc), stone]); // legs either side of the road arch
      S.push([box(28, 36, 18, 0, 30, zc), stone], [box(29, 0.8, 19, 0, 12.2, zc), 0xa79f8f], [box(29, 1, 19, 0, 48, zc), 0xa79f8f]);
      for (const y of [19, 27, 35, 43]) for (const x of [-9, -3, 3, 9]) S.push([box(1.4, 4.2, 0.2, x, y, zc - 9.05), ink], [box(1.4, 4.2, 0.2, x, y, zc + 9.05), ink]);
      for (const [x, dz] of [[12.6, 7.6], [-12.6, 7.6], [12.6, -7.6], [-12.6, -7.6]]) { S.push([new THREE.CylinderGeometry(2.4, 2.4, 52, 8).translate(x, 26, zc + dz), stone]); S.push([cone(2.6, 9, 52, 8, x, zc + dz), slate]); B.push([cone(0.35, 2.5, 61, 6, x, zc + dz), gold]); }
      S.push([cone(12, 10, 48.5, 4, 0, zc), slate]); B.push([cone(0.5, 4, 58.5, 6, 0, zc), gold]);
    }
    for (const x of [-3.2, 3.2]) { // the two high-level walkways
      S.push([box(3.2, 4.6, 62, x, 40.3, 0), blue], [box(3.4, 0.4, 62, x, 42.8, 0), white], [box(3.4, 0.4, 62, x, 37.9, 0), white]);
      for (let z = -29; z <= 29; z += 3.6) S.push([box(3.3, 4.6, 0.25, x, 40.3, z), white]);
    }
    for (const sgn of [-1, 1]) for (const x of [-11, 11]) { // chains: tower top down to near deck, up to the shore towers
      const pts = [[x, 44, 49], [x, 26, 64], [x, 10, 88], [x, 9, 104], [x, 16, 122], [x, 21, 131]].map(([a, b, c]) => new THREE.Vector3(a, b, c * sgn));
      S.push([new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.75, 8), blue]);
      for (let z = 54; z < 128; z += 6) { const t = Math.min(1, Math.max(0, (z - 49) / 82)), y = new THREE.CatmullRomCurve3(pts).getPoint(t).y; if (y > 3) S.push([box(0.25, y - 1, 0.25, x, (y + 1) / 2, z * sgn), blue]); }
    }
    for (const zc of [-133, 133]) { S.push([box(30, 16, 10, 0, 8, zc), stone], [box(31, 1, 11, 0, 16.4, zc), 0xa79f8f]); for (const x of [-13, 13]) { S.push([new THREE.CylinderGeometry(2, 2, 20, 8).translate(x, 10, zc), stone]); S.push([cone(2.2, 6, 20, 8, x, zc), slate]); } }
    return { stone: merge(S), bronze: merge(B), spray: [] };
  }

  // ---------- St Paul's Cathedral: Portland stone cross, drum colonnade, lead dome, lantern, west towers ----------
  function stPauls() { // origin at the crossing under the dome, +x = east (choir), 111 m to the cross
    const st = 0xd9d1bf, dark = 0xb8af9b, lead = 0x7e8588, gold = 0xd2a840, ink = 0x2c2a27, S = [], B = [];
    S.push([box(157, 30, 37, -16.5, 15, 0), st], [box(157, 3, 31, -16.5, 31.5, 0), lead], [box(37, 30, 75, 0, 15, 0), st], [box(31, 3, 75, 0, 31.5, 0), lead]);
    S.push([new THREE.CylinderGeometry(15, 15, 26, 24, 1, false, 0, Math.PI).translate(62, 13, 0), st]);
    for (const y of [14, 29.6]) S.push([box(158, 1.2, 38.4, -16.5, y, 0), dark], [box(38.4, 1.2, 76, 0, y, 0), dark]);
    for (let x = -92; x <= 58; x += 6) if (Math.abs(x) > 20) for (const z of [-18.6, 18.6]) S.push([box(1.2, 28, 0.4, x, 14, z), dark]);
    for (let x = -89; x <= 55; x += 6) if (Math.abs(x) > 22) for (const z of [-18.75, 18.75]) S.push([box(2, 5, 0.2, x, 8, z), ink], [box(2, 5, 0.2, x, 21.5, z), ink]);
    S.push([cyl(24, 24, 2, 30, 48), dark], [cyl(21, 21, 22, 30, 48), st]);
    for (let i = 0; i < 32; i++) { const a = (i / 32) * Math.PI * 2; S.push([new THREE.CylinderGeometry(0.75, 0.8, 16, 8).translate(Math.cos(a) * 23, 40, Math.sin(a) * 23), st]); }
    S.push([cyl(24.2, 24.2, 2, 48, 48), dark], [cyl(19, 19, 8, 52, 48), st]);
    S.push([new THREE.SphereGeometry(19, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.2, 1).translate(0, 60, 0), lead]);
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; S.push([new THREE.TorusGeometry(19.05, 0.25, 4, 24, Math.PI / 2).scale(1, 1.2, 1).rotateY(-a).translate(0, 60, 0), dark]); } // ribs
    S.push([cyl(4, 4, 10, 82.5, 16), st]); S.push([new THREE.SphereGeometry(4, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 92.5, 0), lead]);
    B.push([cyl(0.8, 1.2, 3, 96, 10), gold], [new THREE.SphereGeometry(1.5, 16, 10).translate(0, 100.5, 0), gold], [box(0.6, 7, 0.6, 0, 105.5, 0), gold], [box(3.4, 0.6, 0.6, 0, 107, 0), gold]);
    for (const z of [-14, 14]) { S.push([box(10, 42, 10, -90, 21, z), st], [cyl(4.4, 4.4, 12, 42, 16).translate(-90, 0, z), st]); S.push([cone(4.8, 9, 54, 16, -90, z), lead]); B.push([new THREE.SphereGeometry(0.9, 10, 8).translate(-90, 64, z), gold]); }
    for (let z = -11; z <= 11; z += 2.4) S.push([new THREE.CylinderGeometry(0.75, 0.8, 14, 10).translate(-99, 9, z), st], [new THREE.CylinderGeometry(0.6, 0.65, 10, 10).translate(-99, 21, z), st]);
    S.push([box(6, 2, 28, -98.5, 17, 0), dark], [box(6, 1.6, 28, -98.5, 26.8, 0), dark], [pediment(28, 6, 6, -98.5, 27.6, 0), st], [box(12, 2, 34, -101, 1, 0), dark]);
    return { stone: merge(S), bronze: merge(B), spray: [] };
  }

  // ---------- Buckingham Palace (east front on The Mall) and the Victoria Memorial ----------
  function buckingham() { // +x = east front, 108 m long, 24 m high, around a central quadrangle
    const st = 0xd7d0be, dark = 0xb6ad99, ink = 0x2c3136, red = 0x9b1c22, S = [];
    S.push([box(20, 24, 108, 44, 12, 0), st], [box(20, 22, 108, -56, 11, 0), st], [box(120, 22, 20, -6, 11, -44), st], [box(120, 22, 20, -6, 11, 44), st]);
    S.push([box(21, 1.4, 109, 44, 24.7, 0), dark], [box(21, 1, 109, 44, 8, 0), dark]);
    for (let z = -51; z <= 51; z += 5.4) { for (const y of [4.2, 11.5, 17.5]) S.push([box(0.2, y < 6 ? 3.2 : 3.6, 1.9, 54.1, y, z), ink]); S.push([box(0.5, 15, 0.9, 54.3, 16.3, z + 2.7), dark]); }
    S.push([box(3.5, 24, 26, 55.8, 12, 0), st], [pediment(27, 5, 3.6, 55.8, 24, 0), st], [box(3.6, 1, 27, 55.8, 23.6, 0), dark]);
    S.push([box(3, 0.4, 11, 58.6, 9, 0), dark], [box(0.15, 1.2, 11, 60.1, 9.8, 0), red]);
    S.push([cyl(0.15, 0.18, 14, 24, 8).translate(44, 0, 0), 0x8a8a8a], ...unionFlag(44, 36, 3.1));
    return { stone: merge(S), bronze: null, spray: [] };
  }
  function victoriaMemorial() { // white marble, seated queen facing the palace, gilded winged Victory on top, 25 m
    const marble = 0xeeeae1, shade = 0xd5d0c6, gold = 0xd8ad45, S = [], B = [];
    S.push([lathe([[0, 0], [27, 0], [27, 0.5], [25, 0.5], [25, 1.0], [23, 1.0], [23, 1.5], [0, 1.5]], 48), shade]);
    S.push([box(12, 10, 12, 0, 6.5, 0), marble], [box(13, 1, 13, 0, 11.5, 0), shade], [box(7, 6, 7, 0, 15, 0), marble]);
    S.push([new THREE.CylinderGeometry(2, 3.5, 6, 4).rotateY(Math.PI / 4).translate(0, 21, 0), marble]);
    S.push([box(3, 4, 3, -7.5, 4.5, 0), marble], [blob(0.7, 0.8, 0.7, -7.6, 7.2, 0), marble]); // the seated queen, facing the palace (west)
    for (const [x, z] of [[7.5, 0], [0, 7.5], [0, -7.5]]) S.push([box(2.6, 3.5, 2.6, x, 4.2, z), marble]);
    B.push([blob(0.65, 1.3, 0.65, 0, 25.3, 0), gold], [blob(0.3, 0.35, 0.3, 0, 26.9, 0), gold], [box(0.15, 2.4, 1.6, 0, 26, 1.2).rotateX(0.4), gold], [box(0.15, 2.4, 1.6, 0, 26, -1.2).rotateX(-0.4), gold], [cyl(0.7, 0.9, 0.6, 24, 12), gold]);
    return { stone: merge(S), bronze: merge(B), spray: [] };
  }

  // ---------- Admiralty Arch: three arches from Trafalgar Square into The Mall ----------
  function admiraltyArch() { // width along x (70 m), the road passes through along z
    const st = 0xd9d2c1, dark = 0xb8af9b, ink = 0x2c2a27, S = [];
    for (const x of [-24.75, 24.75]) S.push([box(20.5, 22, 20, x, 11, 0), st]);
    for (const x of [-5.5, 5.5]) S.push([box(4, 12, 20, x, 6, 0), st]);
    S.push([box(29, 10, 20, 0, 17, 0), st], [box(71, 1, 21, 0, 22.5, 0), dark], [box(70, 1.5, 19, 0, 23.75, 0), st], [box(71, 0.8, 21, 0, 12.2, 0), dark]);
    for (const x of [-11, 0, 11]) for (const z of [-10.1, 10.1]) S.push([new THREE.TorusGeometry(3.5, 0.35, 6, 20, Math.PI).translate(x, 8.5, z), dark]);
    for (const z of [-10.1, 10.1]) for (const x of [-32, -27, -22, -17, 17, 22, 27, 32]) for (const y of [5, 14.5, 18.5]) S.push([box(1.8, 2.8, 0.2, x, y, z), ink]);
    for (const x of [-34.6, 34.6]) S.push([box(0.4, 21, 20, x, 10.5, 0), dark]);
    return { stone: merge(S), bronze: null, spray: [] };
  }

  // real spots (lat, lon), model, part of the map's block to hide (radius in m, or boxes [x0, z0, x1, z1] in the model's
  // own frame), and facing: rot turns the model about y (local north faces bearing -rot)
  const SPOTS = [
    { id: "nelson", lat: 51.507740, lon: -0.128022, model: nelson, hide: 13, rot: 0 },
    { id: "fountainW", lat: 51.508035, lon: -0.128455, model: fountain, hide: 0, rot: 0 },
    { id: "fountainE", lat: 51.508035, lon: -0.127590, model: fountain, hide: 0, rot: 0 },
    { id: "elizabethTower", lat: 51.500729, lon: -0.124625, model: elizabeth, hide: 11, rot: 0, snap: 35, snapMin: 45 },
    { id: "victoriaTower", lat: 51.498357, lon: -0.125411, model: victoriaTower, hide: 18, rot: 0, snap: 40, snapMin: 50 },
    { id: "centralTower", lat: 51.499520, lon: -0.124840, model: centralTower, hide: 0, rot: 0, snap: 30, snapMin: 50 },
    { id: "towerBridge", lat: 51.505460, lon: -0.075370, model: towerBridge, hide: [[-36, -62, 36, -20], [-36, 20, 36, 62], [-20, -142, 20, -124], [-20, 124, 20, 142]], rot: -0.17 },
    { id: "stPauls", lat: 51.513810, lon: -0.098410, model: stPauls, hide: [[-106, -20, 78, 20], [-20, -39, 20, 39]], rot: 0.28 },
    { id: "buckingham", lat: 51.501420, lon: -0.141900, model: buckingham, hide: [[-68, -56, 60, 56]], rot: 0.26 },
    { id: "victoriaMemorial", lat: 51.501870, lon: -0.140630, model: victoriaMemorial, hide: 17, rot: 0 },
    { id: "admiraltyArch", lat: 51.506670, lon: -0.129440, model: admiraltyArch, hide: [[-37, -12, 37, 12]], rot: -0.977 },
  ];

  function local(t, lat, lon) { // lat/lon -> this tile's local metres (affine fit from the map's own inverse, exact enough over a tile)
    const W = G.ukWorld, gx = t.group.position.x, gy = t.group.position.z, d = 400;
    const a = W.toLatLon(gx, gy), b = W.toLatLon(gx + d, gy), c = W.toLatLon(gx, gy + d);
    const lonX = (b.lon - a.lon) / d, latY = (c.lat - a.lat) / d;
    return { x: (lon - a.lon) / lonX / 6, z: (lat - a.lat) / latY / 6 };
  }

  const reach = (s) => (typeof s.hide === "number" ? s.hide : Math.max(0, ...s.hide.flat().map(Math.abs)) * 1.42);
  function inside(s, dx, dz) { // is a point (metres from the spot, map frame) inside the footprint to hide?
    if (typeof s.hide === "number") return dx * dx + dz * dz < s.hide * s.hide;
    const c = Math.cos(s.rot), n = Math.sin(s.rot), lx = dx * c - dz * n, lz = dx * n + dz * c; // into the model's frame
    return s.hide.some(([x0, z0, x1, z1]) => lx > x0 && lx < x1 && lz > z0 && lz < z1);
  }
  // the tile's building meshes (it has several pieces) that could hold a point within R of (x, z)
  function bldNear(t, x, z, R) {
    return t.group.children.filter((c) => { if (!c.isMesh || !G.ukWorld.mats || c.material !== G.ukWorld.mats.bld) return false;
      const bs = c.geometry.boundingSphere; return !bs || Math.hypot(bs.center.x - x, bs.center.z - z) < bs.radius + R; });
  }
  function snapTo(t, x, z, R, minH) { // centre of the map's own tall shape near (x, z): the OSM tower outline is exact, our lat/lon may be metres off
    const ms = bldNear(t, x, z, R); if (!ms.length) return null;
    let top = 0;
    for (const m of ms) { const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) { const dx = p.getX(i) - x, dz = p.getZ(i) - z; if (dx * dx + dz * dz < R * R && p.getY(i) > top) top = p.getY(i); } }
    if (top < minH) return null;
    let sx = 0, sz = 0, n = 0;
    for (const m of ms) { const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) { const dx = p.getX(i) - x, dz = p.getZ(i) - z; if (dx * dx + dz * dz < R * R && p.getY(i) > top * 0.92) { sx += p.getX(i); sz += p.getZ(i); n++; } } }
    return n ? { x: sx / n, z: sz / n } : null;
  }
  function hideBlock(t, s, x, z) { // collapse the map's building triangles whose centre lies inside the footprint
    let n = 0;
    for (const m of bldNear(t, x, z, reach(s))) {
      const ix = m.geometry.index, p = m.geometry.attributes.position, A = ix.array; let k = 0;
      for (let i = 0; i < A.length; i += 3) {
        const cx = (p.getX(A[i]) + p.getX(A[i + 1]) + p.getX(A[i + 2])) / 3, cz = (p.getZ(A[i]) + p.getZ(A[i + 1]) + p.getZ(A[i + 2])) / 3;
        if (inside(s, cx - x, cz - z)) { A[i + 1] = A[i + 2] = A[i]; k++; }
      }
      if (k) { ix.needsUpdate = true; n += k; }
    }
    return n;
  }

  const LM = (G.ukLandmarks = {
    spots: SPOTS, hidden: 0, hiddenBy: {},
    build(id) { const s = SPOTS.find((q) => q.id === id); if (!mats) makeMats(); return cache[s.model.name] || (cache[s.model.name] = s.model()); }, // tests
    tile(t, r) {
      if (!mats) makeMats();
      for (const s of SPOTS) {
        let { x, z } = local(t, s.lat, s.lon); const T = r.T, R = s.hide ? reach(s) : 0;
        if (s.snap && !s.off && x > -s.snap && z > -s.snap && x < T + s.snap && z < T + s.snap) { const q = snapTo(t, x, z, s.snap, s.snapMin); if (q) s.off = { x: q.x - x, z: q.z - z }; }
        if (s.off) { x += s.off.x; z += s.off.z; } // found once, applied in every tile
        if (R && x > -R && z > -R && x < T + R && z < T + R) { const n = hideBlock(t, s, x, z); LM.hidden += n; LM.hiddenBy[s.id] = (LM.hiddenBy[s.id] || 0) + n; }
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
  let pre = 0;
  (function shimmer() { // falling water flickers a little
    // behind the title, build one landmark model a frame (up to ~25 ms each), so a tile that holds one is quick to dress in play
    if (pre < SPOTS.length && G.ukRealism && G.state && !G.state.started) { const s = SPOTS[pre++]; try { if (!mats) makeMats(); if (!cache[s.model.name]) cache[s.model.name] = s.model(); } catch (e) { /* built when its tile needs it */ } }
    if (mats) mats.spray.opacity = 0.27 + Math.sin(performance.now() * 0.011) * 0.04 + Math.sin(performance.now() * 0.023) * 0.03;
    requestAnimationFrame(shimmer);
  })();
})();
