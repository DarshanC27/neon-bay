// Street furniture placement for a real-map tile, run in the map worker (js/earth/osm_worker.js) so a new tile costs
// the main thread only the upload: kerbs along both edges of real roads, street lamp spots, bus shelters at real bus
// stops, phone and pillar boxes. Pure maths on the tile's own data (metres, tile local); js/ukrealism.js builds the
// meshes from what this returns. Loaded with importScripts; no three.js here.
/* exported UKTileWork */
var UKTileWork = (function () {
  let mob = false;
  function lampsFor(r) { // lamp spots along roads (metres, tile local), both sides, ~32 m apart, staggered
    const out = [], step = 32;
    for (const rd of r.roadLines || []) {
      if (rd.rank < 3 || rd.br) continue; const a = rd.p, off = rd.w / 2 + 1.4; let acc = 0, side = 1;
      for (let i = 0; i < a.length - 2; i += 2) {
        const x0 = a[i], z0 = a[i + 1], x1 = a[i + 2], z1 = a[i + 3], l = Math.hypot(x1 - x0, z1 - z0); if (l < 0.01) continue;
        const dx = (x1 - x0) / l, dz = (z1 - z0) / l;
        for (let s = step - acc; s < l; s += step) {
          side = -side; const x = x0 + dx * s - dz * off * side, z = z0 + dz * s + dx * off * side;
          if (x < 0 || z < 0 || x > r.T || z > r.T) continue; // the neighbouring tile owns it
          out.push(x, z, Math.atan2(-dz * side, dx * side)); // the arm (local -z) reaches over the road
        }
        acc = (acc + l) % step;
      }
      if (out.length > (mob ? 600 : 1500) * 3) break;
    }
    return out;
  }
  function wallGrid(r) { // 10 m cells of building walls (metres), to keep props off and out of buildings
    const g = new Map(), w = r.walls || [], C = 10;
    for (let i = 0; i < w.length; i += 5) { const x0 = Math.min(w[i], w[i + 2]), x1 = Math.max(w[i], w[i + 2]), z0 = Math.min(w[i + 1], w[i + 3]), z1 = Math.max(w[i + 1], w[i + 3]);
      for (let cx = Math.floor(x0 / C); cx <= Math.floor(x1 / C); cx++) for (let cz = Math.floor(z0 / C); cz <= Math.floor(z1 / C); cz++) { const k = cx * 4096 + cz; let a = g.get(k); if (!a) g.set(k, (a = [])); a.push(i); } }
    return (x, z, pad) => { const cx = Math.floor(x / C), cz = Math.floor(z / C);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const a = g.get((cx + dx) * 4096 + cz + dz); if (a) for (const i of a) {
        const ax = w[i], az = w[i + 1], bx = w[i + 2] - ax, bz = w[i + 3] - az, l = bx * bx + bz * bz; let k = l ? ((x - ax) * bx + (z - az) * bz) / l : 0; k = k < 0 ? 0 : k > 1 ? 1 : k;
        if (Math.hypot(x - ax - bx * k, z - az - bz * k) < pad) return true; } }
      return false; };
  }
  // How far from a road's centre its pavement walkers can go (metres; rd.pw), where buildings stand closer than the
  // usual half the road plus 2 m: every 4 m along the road, both sides, the walking band's outer edge (+1.2 m) must
  // be clear of walls. js/ukworld.js uses it for the people's walking line.
  function paveWidths(r, hit) {
    for (const rd of r.roadLines || []) {
      const half = rd.w / 2, p = rd.p; let best = half + 2;
      const clear = (m) => { for (let i = 0; i < p.length - 2; i += 2) { const ax = p[i], az = p[i + 1], ex = p[i + 2] - ax, ez = p[i + 3] - az, l = Math.hypot(ex, ez); if (l < 0.5) continue;
          const nx = -ez / l, nz = ex / l; for (let d = 2.5; d < l - 2.5; d += 4) { const x = ax + (ex * d) / l, z = az + (ez * d) / l;
            if (hit(x + nx * (m + 1.2), z + nz * (m + 1.2), 0.25) || hit(x - nx * (m + 1.2), z - nz * (m + 1.2), 0.25)) return false; } }
        return true; };
      while (best > half + 0.5 && !clear(best)) best -= 0.5;
      rd.pw = best;
    }
  }
  function junctions(r) { // road vertices shared by two or more road lines (or a line's own ends): kerbs stop short of these
    const cnt = new Map(), key = (x, z) => Math.round(x * 2) + "," + Math.round(z * 2), pts = [];
    for (const rd of r.roadLines || []) { if (rd.rank < 2) continue; const a = rd.p, seen = new Set();
      for (let i = 0; i < a.length; i += 2) { const k = key(a[i], a[i + 1]); if (seen.has(k)) continue; seen.add(k); const end = i === 0 || i === a.length - 2; const c = cnt.get(k) || { n: 0, x: a[i], z: a[i + 1] }; c.n += end ? 1 : 2; cnt.set(k, c); } }
    for (const c of cnt.values()) if (c.n >= 2) pts.push(c.x, c.z);
    const C = 20, g = new Map(); for (let i = 0; i < pts.length; i += 2) { const k = Math.floor(pts[i] / C) * 4096 + Math.floor(pts[i + 1] / C); let a = g.get(k); if (!a) g.set(k, (a = [])); a.push(pts[i], pts[i + 1]); }
    return (x, z, rad) => { const cx = Math.floor(x / C), cz = Math.floor(z / C); for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const a = g.get((cx + dx) * 4096 + cz + dz); if (a) for (let i = 0; i < a.length; i += 2) if (Math.hypot(a[i] - x, a[i + 1] - z) < rad) return true; } return false; };
  }
  function kerbsFor(r, nearJ) { // a 15 cm kerb (top + road-facing side) along both edges of every real road, broken at junctions
    const P = [], N = [], H = 0.15, KW = 0.3, step = 6;
    const quad = (a, b, c, d, nx, ny, nz) => { P.push(...a, ...b, ...c, ...a, ...c, ...d); for (let i = 0; i < 6; i++) N.push(nx, ny, nz); };
    for (const rd of r.roadLines || []) {
      if (rd.rank < 2 || rd.br) continue; const a = rd.p, half = rd.w / 2, jr = half + 6;
      for (let i = 0; i < a.length - 2; i += 2) {
        const x0 = a[i], z0 = a[i + 1], x1 = a[i + 2], z1 = a[i + 3], l = Math.hypot(x1 - x0, z1 - z0); if (l < 0.2) continue;
        const dx = (x1 - x0) / l, dz = (z1 - z0) / l, n = Math.max(1, Math.round(l / step));
        for (let q = 0; q < n; q++) {
          const s0 = (q / n) * l, s1 = ((q + 1) / n) * l, mx = x0 + dx * (s0 + s1) / 2, mz = z0 + dz * (s0 + s1) / 2;
          if (nearJ(mx, mz, jr)) continue;
          for (const sd of [-1, 1]) {
            const ox = -dz * sd, oz = dx * sd, ax = x0 + dx * s0, az = z0 + dz * s0, bx = x0 + dx * s1, bz = z0 + dz * s1;
            const i0 = [ax + ox * half, 0, az + oz * half], i1 = [bx + ox * half, 0, bz + oz * half];
            const t0 = [i0[0], H, i0[2]], t1 = [i1[0], H, i1[2]], o0 = [ax + ox * (half + KW), H, az + oz * (half + KW)], o1 = [bx + ox * (half + KW), H, bz + oz * (half + KW)];
            if (sd > 0) { quad(t0, t1, o1, o0, 0, 1, 0); quad(i0, i1, t1, t0, -ox, 0, -oz); } else { quad(t0, o0, o1, t1, 0, 1, 0); quad(i0, t0, t1, i1, -ox, 0, -oz); }
          }
        }
      }
    }
    return { pos: new Float32Array(P), nor: new Float32Array(N) };
  }
  function nearestRoadIn(r, x, z) { let best = null, bd = 40; for (const rd of r.roadLines || []) { const a = rd.p; for (let i = 0; i < a.length - 2; i += 2) {
    const ax = a[i], az = a[i + 1], bx = a[i + 2] - ax, bz = a[i + 3] - az, l = bx * bx + bz * bz; let k = l ? ((x - ax) * bx + (z - az) * bz) / l : 0; k = k < 0 ? 0 : k > 1 ? 1 : k;
    const px = ax + bx * k, pz = az + bz * k, d = Math.hypot(x - px, z - pz); if (d < bd) { bd = d; best = { px, pz, w: rd.w, dx: bx / Math.sqrt(l || 1), dz: bz / Math.sqrt(l || 1) }; } } } return best; }
  function propsFor(r, hit) { // [kind, x, z, angle]: bus shelters at real bus stops, phone and pillar boxes spread along the pavements
    const out = { shelter: [], phone: [], post: [] }, face = (px, pz, x, z) => Math.atan2(-(px - x), -(pz - z)); // local -z toward the road point
    for (const p of r.pois || []) { if (p.c !== "bus" && p.s !== "bus_stop") continue; const rd = nearestRoadIn(r, p.x, p.z); if (!rd) continue;
      const vx = p.x - rd.px, vz = p.z - rd.pz, vl = Math.hypot(vx, vz) || 1, off = rd.w / 2 + 2.2, x = rd.px + vx / vl * off, z = rd.pz + vz / vl * off;
      if (!hit(x, z, 1.6)) out.shelter.push(x, z, face(rd.px, rd.pz, x, z)); }
    let acc = 0, seed = 1;
    for (const rd of r.roadLines || []) { if (rd.rank < 3 || rd.rank > 6 || rd.br) continue; const a = rd.p;
      for (let i = 0; i < a.length - 2; i += 2) { const x0 = a[i], z0 = a[i + 1], l = Math.hypot(a[i + 2] - x0, a[i + 3] - z0); if (l < 1) continue; const dx = (a[i + 2] - x0) / l, dz = (a[i + 3] - z0) / l;
        for (acc += l; acc > 140; acc -= 140) { seed = (seed * 16807) % 2147483647; const sd = seed & 1 ? 1 : -1, s = l - (acc - 140) * 0.5, off = rd.w / 2 + 1.1;
          const rx = x0 + dx * Math.max(0, Math.min(l, s)), rz = z0 + dz * Math.max(0, Math.min(l, s)), x = rx - dz * sd * off, z = rz + dx * sd * off;
          if (x < 0 || z < 0 || x > r.T || z > r.T || hit(x, z, 1)) continue;
          (seed % 3 === 0 ? out.phone : out.post).push(x, z, face(rx, rz, x, z)); } } }
    return out;
  }
  // ---------- which London building style each block gets ----------
  const ST = { GEO: 0, VIC: 1, STU: 2, POR: 3, GLA: 4, CON: 5, MOD: 6, WAR: 7 }; // as in js/ukrealism.js
  // OpenFreeMap's tiles carry a building's height and footprint but not its type, so the style comes from where it
  // stands (district character, by real lat/lon) and its size: tall towers are glass or concrete, small blocks are
  // terraces. Weights are [Georgian, Victorian, stucco, Portland, glass, council, modern, warehouse].
  const DISTRICTS = [ // lat, lon, radius m, weights
    [51.5145, -0.0880, 1100, [0, 0.1, 0, 0.45, 0.3, 0, 0.15, 0]], // the City
    [51.5045, -0.0195, 900, [0, 0, 0, 0, 0.6, 0.1, 0.3, 0]], // Canary Wharf
    [51.5025, -0.1300, 850, [0.05, 0.05, 0.1, 0.75, 0, 0, 0.05, 0]], // Whitehall, Westminster, St James's
    [51.4950, -0.1520, 1300, [0.1, 0.05, 0.75, 0.05, 0, 0, 0.05, 0]], // Belgravia, Pimlico
    [51.5050, -0.1900, 2200, [0.1, 0.35, 0.4, 0, 0, 0.05, 0.1, 0]], // Kensington, Notting Hill, Bayswater
    [51.5130, -0.1500, 1200, [0.35, 0.2, 0.1, 0.25, 0, 0, 0.1, 0]], // Mayfair, Marylebone
    [51.5210, -0.1300, 1000, [0.6, 0.1, 0.05, 0.15, 0, 0, 0.1, 0]], // Bloomsbury, Fitzrovia
    [51.5125, -0.1290, 650, [0.3, 0.3, 0.1, 0.15, 0, 0, 0.1, 0.05]], // Covent Garden, Soho
    [51.5030, -0.0880, 1300, [0.1, 0.25, 0, 0, 0.1, 0.15, 0.2, 0.2]], // Southwark, Bankside, Bermondsey
    [51.5250, -0.0900, 1200, [0.15, 0.25, 0, 0, 0.05, 0.1, 0.2, 0.25]], // Shoreditch, Clerkenwell
    [51.5060, -0.0600, 1000, [0, 0.1, 0, 0, 0.1, 0.1, 0.3, 0.4]], // Wapping, Docklands
  ];
  const DEFAULT_W = [0.2, 0.35, 0.05, 0.05, 0, 0.15, 0.2, 0]; // inner London elsewhere
  const PALETTE = [ // wall tints per style
    [[0.74, 0.64, 0.5], [0.68, 0.6, 0.48], [0.78, 0.68, 0.53], [0.64, 0.55, 0.43]], // yellow stock brick
    [[0.62, 0.3, 0.22], [0.56, 0.27, 0.2], [0.67, 0.36, 0.27], [0.6, 0.33, 0.26]], // red brick
    [[0.96, 0.94, 0.89], [0.94, 0.92, 0.87], [0.97, 0.95, 0.91], [0.92, 0.9, 0.84]], // white / cream stucco
    [[0.88, 0.85, 0.78], [0.84, 0.81, 0.74], [0.8, 0.78, 0.72]], // Portland stone
    [[0.62, 0.68, 0.72], [0.55, 0.62, 0.68], [0.66, 0.7, 0.72]], // glass (mullion tint)
    [[0.72, 0.71, 0.68], [0.64, 0.63, 0.6], [0.76, 0.74, 0.7]], // concrete
    [[0.5, 0.46, 0.42], [0.8, 0.75, 0.66], [0.66, 0.48, 0.36], [0.45, 0.42, 0.4]], // modern brick slips
    [[0.48, 0.3, 0.24], [0.55, 0.38, 0.28], [0.44, 0.32, 0.27]], // warehouse brick
  ];
  const hash1 = (n) => { n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d); n = Math.imul(n ^ (n >>> 12), 0x297a2d39); return ((n ^ (n >>> 15)) >>> 0) / 4294967296; };
  function districtWeights(lat, lon) {
    let best = null, bk = 1;
    for (const d of DISTRICTS) { const dy = (lat - d[0]) * 111320, dx = (lon - d[1]) * 69400, k = Math.hypot(dx, dy) / d[2]; if (k < bk) { bk = k; best = d[3]; } }
    if (!best) return DEFAULT_W;
    const f = Math.min(1, (1 - bk) * 2.5); return best.map((w, i) => w * f + DEFAULT_W[i] * (1 - f)); // soft edge
  }
  const LOW_BIG = [0.4, 0.8, 0.6, 1.6, 1.5, 1.6, 1.3, 1.4], MID = [0.25, 0.55, 0.5, 1.3, 1.6, 1.6, 1.6, 0.5];
  function pickStyle(wts, H, area, h) {
    let w;
    if (H > 45) w = [0, 0, 0, 0.05 + wts[3] * 0.3, 0.6 + wts[4], 0.2, 0.2, 0];
    else w = wts.map((v, i) => v * (H > 24 ? MID[i] : area > 2500 ? LOW_BIG[i] : 1) + 0.002);
    let sum = 0; for (const v of w) sum += v; let x = h * sum;
    for (let i = 0; i < w.length; i++) { x -= w[i]; if (x <= 0) return i; }
    return 1;
  }
  function roadGrid(r) { // main roads (tertiary and up, rank >= 4), as 20 m cells of segments, for shopfront tests
    const g = new Map(), C = 20;
    for (const rd of r.roadLines || []) { if (rd.rank < 3) continue; const a = rd.p;
      for (let i = 0; i < a.length - 2; i += 2) { const s = [a[i], a[i + 1], a[i + 2], a[i + 3], rd.w, rd.rank];
        for (let cx = Math.floor(Math.min(s[0], s[2]) / C); cx <= Math.floor(Math.max(s[0], s[2]) / C); cx++) for (let cz = Math.floor(Math.min(s[1], s[3]) / C); cz <= Math.floor(Math.max(s[1], s[3]) / C); cz++) { const kk = cx * 4096 + cz; let l = g.get(kk); if (!l) g.set(kk, (l = [])); l.push(s); } } }
    return (x, z, ux, uz) => { // the rank of a road this wall faces and runs along, or 0
      const cx = Math.floor(x / C), cz = Math.floor(z / C); let best = 0;
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const l = g.get((cx + dx) * 4096 + cz + dz); if (l) for (const s of l) {
        const bx = s[2] - s[0], bz = s[3] - s[1], L = Math.hypot(bx, bz); if (L < 0.5) continue; let t = ((x - s[0]) * bx + (z - s[1]) * bz) / (L * L); t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(x - s[0] - bx * t, z - s[1] - bz * t); if (d < s[4] / 2 + 9 && Math.abs((ux * bx + uz * bz) / L) > 0.8 && s[5] > best) best = s[5]; } }
      return best;
    };
  }

  // per vertex: ukS = style (0-7), + 8 for a shopfront ground floor, 16 = roof / gable (plain, no facade); wall
  // colours are retinted in place. Runs in the map worker on the whole tile, before it is cut into pieces.
  function styleBuildings(r, tz, tx, ty) {
    const b = r.buildings, P = b.pos, UV = b.uv, N = b.nor, Cl = b.col, n = P.length / 3, T = r.T, Z = Math.pow(2, tz);
    const S = new Float32Array(n).fill(16), F = Math.fround(0.02), gx = 0, gz = 0, sc = 1;
    const faces = roadGrid(r); let i = 0; const counts = [0, 0, 0, 0, 0, 0, 0, 0]; let shopWalls = 0;
    const lonAt = (x) => ((tx + x / T) / Z) * 360 - 180, latAt = (z) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + z / T)) / Z))) * 180) / Math.PI;
    const ll0 = { lat: latAt(0), lon: lonAt(0) }, llx = { lat: latAt(0), lon: lonAt(1000) }, llz = { lat: latAt(1000), lon: lonAt(0) }; // linear lat/lon over one tile
    while (i < n) {
      const s0 = i; let per = 0, top = -1e9, cx = 0, cz = 0, nw = 0;
      while (i + 3 < n && UV[i * 2 + 1] !== F) { const ax = P[i * 3], az = P[i * 3 + 2], bx = P[i * 3 + 3], bz = P[i * 3 + 5]; per += Math.hypot(bx - ax, bz - az); top = Math.max(top, P[i * 3 + 7]); cx += ax; cz += az; nw++; i += 4; }
      const wEnd = i; while (i < n && UV[i * 2 + 1] === F) i++;
      if (!nw) continue;
      cx /= nw; cz /= nw; const area = (per * per) / 16, wx = gx + cx * sc, wz = gz + cz * sc;
      const lat = ll0.lat + ((llx.lat - ll0.lat) * (wx - gx) + (llz.lat - ll0.lat) * (wz - gz)) / 1000, lon = ll0.lon + ((llx.lon - ll0.lon) * (wx - gx) + (llz.lon - ll0.lon) * (wz - gz)) / 1000;
      const h = hash1((Math.round(cx * 10) * 73856093) ^ (Math.round(cz * 10) * 19349663) ^ Math.round(top * 7));
      const st = pickStyle(districtWeights(lat, lon), top, area, h), pal = PALETTE[st], col = pal[Math.floor(hash1(Math.floor(h * 1e9)) * pal.length)];
      counts[st]++;
      const shopOK = top < 40 && st !== ST.CON || st === ST.GLA || st === ST.POR;
      for (let q = s0; q < wEnd; q += 4) { // walls: retint, and a shopfront where the wall faces a main road
        const ax = P[q * 3], az = P[q * 3 + 2], bx = P[q * 3 + 3], bz = P[q * 3 + 5], L = Math.hypot(bx - ax, bz - az) || 1;
        const rank = shopOK && P[q * 3 + 1] < 0 ? faces((ax + bx) / 2, (az + bz) / 2, (bx - ax) / L, (bz - az) / L) : 0;
        const shop = rank >= 4 || (rank === 3 && hash1(q * 2654435761) < 0.18);
        for (let v = q; v < q + 4; v++) { S[v] = st + (shop ? 8 : 0); Cl[v * 3] = col[0]; Cl[v * 3 + 1] = col[1]; Cl[v * 3 + 2] = col[2]; }
        if (shop) shopWalls++;
      }
      for (let v = wEnd; v < i; v++) if (Math.abs(N[v * 3 + 1]) < 0.2) { Cl[v * 3] = col[0]; Cl[v * 3 + 1] = col[1]; Cl[v * 3 + 2] = col[2]; } // gable ends match the walls
    }
    b.ukS = S; return { styleCount: counts, shopWalls };
  }


  // ---------- London street markings, zebras and street trees (was js/ukstreets.js build) ----------
  const s2l = (c) => (c < 0.04045 ? c * 0.0773993808 : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4)); // as THREE.Color does for a hex
  const col = (h) => [s2l(((h >> 16) & 255) / 255), s2l(((h >> 8) & 255) / 255), s2l((h & 255) / 255)];
  const WHITE = col(0xeeeee6), YELLOW = col(0xe2ac14), RED = col(0xb3161c), BUS = col(0x7a2a25), BLACK = col(0x2a2b2d);
  const hash = (n) => { n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d); n = Math.imul(n ^ (n >>> 12), 0x297a2d39); return ((n ^ (n >>> 15)) >>> 0) / 4294967296; };
  // a polyline with cumulative distances: point and direction at distance s
  function line(p) {
    const n = p.length / 2, cum = [0]; for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]));
    return { p, n, cum, len: cum[n - 1] };
  }
  function markings(r, nearJ, hit) {
    const P = [], C = [], T = r.T, beacons = [], trees = [];
    const quad = (x0, z0, x1, z1, x2, z2, x3, z3, c, y) => { // flat quad facing up (a-b-c-d counter-clockwise from above)
      const mx = (x0 + x2) / 2, mz = (z0 + z2) / 2; if (mx < 0 || mz < 0 || mx > T || mz > T) return; // the neighbouring tile draws it
      P.push(x0, y, z0, x2, y, z2, x1, y, z1, x0, y, z0, x3, y, z3, x2, y, z2); for (let i = 0; i < 6; i++) C.push(c[0], c[1], c[2]);
    };
    // a strip along the line from s0 to s1 at lateral offset off (+ = right of the line's direction), width w
    const strip = (L, s0, s1, off, w, c, y = 0.025) => {
      s0 = Math.max(0, s0); s1 = Math.min(L.len, s1); if (s1 - s0 < 0.02) return;
      for (let i = 0; i < L.n - 1; i++) {
        const a = Math.max(s0, L.cum[i]), b = Math.min(s1, L.cum[i + 1]); if (b - a < 0.01) continue;
        const sl = L.cum[i + 1] - L.cum[i]; if (sl < 0.01) continue;
        const ax = L.p[i * 2], az = L.p[i * 2 + 1], dx = (L.p[i * 2 + 2] - ax) / sl, dz = (L.p[i * 2 + 3] - az) / sl, px = -dz, pz = dx;
        const ta = a - L.cum[i], tb = b - L.cum[i], o0 = off - w / 2, o1 = off + w / 2;
        quad(ax + dx * ta + px * o0, az + dz * ta + pz * o0, ax + dx * tb + px * o0, az + dz * tb + pz * o0, ax + dx * tb + px * o1, az + dz * tb + pz * o1, ax + dx * ta + px * o1, az + dz * ta + pz * o1, c, y);
      }
    };
    const dashes = (L, s0, s1, off, w, c, on, gap, y) => { const per = on + gap; for (let k = Math.floor(s0 / per); k * per < s1; k++) strip(L, Math.max(s0, k * per), Math.min(s1, k * per + on), off, w, c, y); };
    const at = (L, s) => { // point and unit direction at distance s
      let i = 0; while (i < L.n - 2 && L.cum[i + 1] < s) i++;
      const sl = L.cum[i + 1] - L.cum[i] || 1, dx = (L.p[i * 2 + 2] - L.p[i * 2]) / sl, dz = (L.p[i * 2 + 3] - L.p[i * 2 + 1]) / sl, t = s - L.cum[i];
      return { x: L.p[i * 2] + dx * t, z: L.p[i * 2 + 1] + dz * t, dx, dz };
    };
    // a bar across the road at distance s, from lateral o0 to o1, depth d along the road
    const across = (L, s, o0, o1, d, c) => { const q = at(L, s), px = -q.dz, pz = q.dx, h = d / 2;
      quad(q.x - q.dx * h + px * o0, q.z - q.dz * h + pz * o0, q.x + q.dx * h + px * o0, q.z + q.dz * h + pz * o0, q.x + q.dx * h + px * o1, q.z + q.dz * h + pz * o1, q.x - q.dx * h + px * o1, q.z - q.dz * h + pz * o1, c, 0.026); };
    const acrossDashed = (L, s, o0, o1, d, on, gap, c) => { for (let o = o0; o < o1 - 0.05; o += on + gap) across(L, s, o, Math.min(o1, o + on), d, c); };
    const zigzag = (L, s0, s1, off, c) => { // kerb-side zig-zag lines either side of a zebra
      for (let s = s0, k = 0; s < s1 - 0.5; s += 1, k++) { const a = at(L, s), b = at(L, s + 1), oa = off + (k % 2 ? 0.25 : -0.25), ob = off + (k % 2 ? -0.25 : 0.25), w = 0.05;
        const ax = a.x - a.dz * oa, az = a.z + a.dx * oa, bx = b.x - b.dz * ob, bz = b.z + b.dx * ob, l = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / l * w, nz = (bx - ax) / l * w;
        quad(ax - nx, az - nz, bx - nx, bz - nz, bx + nx, bz + nz, ax + nx, az + nz, c, 0.027); }
    };

    let ri = 0;
    for (const rd of r.roadLines || []) {
      ri++; if (rd.rank < 2 || rd.br || rd.rank > 7) continue;
      const L = line(rd.p); if (L.len < 4) continue;
      const half = rd.w / 2, two = !rd.one, jr = half + 4, rh = hash(Math.round(rd.p[0] * 13) * 7919 + Math.round(rd.p[1] * 7) * 104729 + rd.rank);
      // spans of the road clear of junctions, sampled every 2 m
      const spans = []; let st = null;
      for (let s = 0; s <= L.len; s += 2) { const q = at(L, s), free = !nearJ(q.x, q.z, jr); if (free && st === null) st = s; if (!free && st !== null) { spans.push([st, s]); st = null; } }
      if (st !== null) spans.push([st, L.len]);
      const bus = two && rd.rank >= 5 && rd.w >= 12 && rh < 0.45;
      const kerbCol = rd.rank >= 6 ? RED : YELLOW, bays = rd.rank === 3 && rh > 0.55;
      for (const [a, b] of spans) {
        if (b - a < 3) continue;
        const startJ = a > 0.5, endJ = b < L.len - 0.5; // does the span begin / end at a junction?
        const s0 = startJ ? a + 1 : a, s1 = endJ ? b - 1 : b;
        // centre line (matches the dashes painted on the map: 3 m on, 6 m off) and lanes
        if (two && rd.rank >= 4) dashes(L, s0, s1, 0, 0.12, WHITE, 3, 6, 0.026);
        if (two && rd.w >= 14) for (const o of [-rd.w / 4, rd.w / 4]) dashes(L, s0, s1, o, 0.1, WHITE, 2, 7, 0.026);
        if (!two) { const n = Math.max(1, Math.round(rd.w / 3.5)); for (let k = 1; k < n; k++) dashes(L, s0, s1, -half + (k * rd.w) / n, 0.1, WHITE, 2, 7, 0.026); }
        // kerb-side lines: double yellow (no waiting), double red on main roads, or residents' parking bays
        if (rd.rank >= 3) for (const sd of [-1, 1]) {
          if (bays) dashes(L, s0 + 2, s1 - 2, sd * (half - 2), 0.1, WHITE, 5.5, 0.5, 0.026);
          else for (const o of [half - 0.25, half - 0.42]) strip(L, s0, s1, sd * o, 0.08, kerbCol, 0.027);
          if (bus) { strip(L, s0 + 6, s1 - 6, sd * (half - 1.6), 3.2, BUS, 0.022); strip(L, s0 + 6, s1 - 6, sd * (half - 3.2), 0.25, WHITE, 0.026); }
        }
        // junction approaches: stop line + crossing studs on main roads, give-way lines on side streets. Traffic keeps
        // left, so traffic heading along the line uses the left half (negative offsets), the other way the right half.
        const approach = (s, sideSign, dir) => { // sideSign: -1 left half, +1 right half, 0 whole road; dir: +1 junction ahead along the line
          const o0 = sideSign > 0 ? 0 : -half + 0.3, o1 = sideSign < 0 ? 0 : half - 0.3;
          if (rd.rank >= 4) { across(L, s - dir * 3, o0, o1, 0.3, WHITE); for (const k of [0.4, 2.6]) acrossDashed(L, s - dir * k, -half + 0.3, half - 0.3, 0.12, 0.12, 0.38, WHITE); }
          else for (const k of [2, 2.4]) acrossDashed(L, s - dir * k, o0, o1, 0.18, 0.6, 0.3, WHITE);
        };
        const fwd = rd.one !== -1, back = rd.one !== 1; // one-way: +1 along the line, -1 against it
        if (endJ && fwd) approach(b, two ? -1 : 0, 1);
        if (startJ && back) approach(a, two ? 1 : 0, -1);
        // a zebra crossing in the middle of a long quiet stretch
        if (two && rd.rank >= 3 && rd.rank <= 5 && b - a > 90 && hash(Math.round(a * 10) + ri * 7717) < 0.4) {
          const m = (a + b) / 2;
          for (let o = -half + 0.4; o < half - 0.5; o += 1.0) across(L, m, o, o + 0.5, 2.6, WHITE);
          for (const k of [-2.4, 2.4]) acrossDashed(L, m + k, -half + 0.3, half - 0.3, 0.18, 0.6, 0.3, WHITE);
          for (const sd of [-1, 1]) { zigzag(L, m - 14, m - 3, sd * (half - 0.5), WHITE); zigzag(L, m + 3, m + 14, sd * (half - 0.5), WHITE); }
          zigzag(L, m - 14, m - 3, 0, WHITE); zigzag(L, m + 3, m + 14, 0, WHITE);
          const q = at(L, m); for (const sd of [-1, 1]) { const x = q.x - q.dz * sd * (half + 0.6), z = q.z + q.dx * sd * (half + 0.6); if (x >= 0 && z >= 0 && x <= T && z <= T) beacons.push(x, z); }
        }
        // London plane trees along residential streets, in the pavement, clear of buildings and corners
        if (rd.rank >= 3 && rd.rank <= 5 && rh < 0.55) for (let s = s0 + 6 + rh * 8; s < s1 - 6; s += 13) {
          const q = at(L, s); for (const sd of [-1, 1]) { const o = half + 2.3, x = q.x - q.dz * sd * o, z = q.z + q.dx * sd * o;
            if (x < 0 || z < 0 || x > T || z > T || hit(x, z, 3)) continue; trees.push(x, z, 1.25 + hash(Math.round(x * 31 + z * 17)) * 0.5); }
        }
      }
    }
    return { P, C, beacons, trees };
  }

  return {
    // everything js/ukrealism.js needs for one tile: kerb triangles, lamp and prop spots [x, z, angle, ...]
    // kerbs and lamps come in K x K pieces (by position) so the renderer can skip pieces out of view or in the haze
    // tile: { z, x, y } (its map tile, for the real lat/lon of each block's district)
    street(r, mobile, K = 1, tile = null) {
      mob = !!mobile;
      const styles = tile && r.buildings && r.buildings.pos && r.buildings.pos.length ? styleBuildings(r, tile.z, tile.x, tile.y) : null;
      const hit = wallGrid(r); paveWidths(r, hit); const nearJ = junctions(r), kerbs = kerbsFor(r, nearJ), pp = propsFor(r, hit), cs = r.T / K;
      const cell = (x, z) => Math.min(K - 1, Math.max(0, Math.floor(z / cs))) * K + Math.min(K - 1, Math.max(0, Math.floor(x / cs)));
      const L0 = lampsFor(r), LC = []; for (let k = 0; k < K * K; k++) LC.push([]);
      for (let i = 0; i < L0.length; i += 3) if (!hit(L0[i], L0[i + 1], 0.8)) LC[cell(L0[i], L0[i + 1])].push(L0[i], L0[i + 1], L0[i + 2]); // no lamps inside buildings
      const KP = [], KN = []; for (let k = 0; k < K * K; k++) { KP.push([]); KN.push([]); }
      for (let t = 0; t < kerbs.pos.length; t += 9) { // one triangle: 3 vertices
        const k = cell((kerbs.pos[t] + kerbs.pos[t + 3] + kerbs.pos[t + 6]) / 3, (kerbs.pos[t + 2] + kerbs.pos[t + 5] + kerbs.pos[t + 8]) / 3);
        for (let j = 0; j < 9; j++) { KP[k].push(kerbs.pos[t + j]); KN[k].push(kerbs.nor[t + j]); }
      }
      // markings (triangles), zebra beacons and street trees, sorted into the same pieces
      const mk = markings(r, nearJ, hit), MP = [], MC = [], BC = [], TC = []; for (let k = 0; k < K * K; k++) { MP.push([]); MC.push([]); BC.push([]); TC.push([]); }
      for (let t = 0; t < mk.P.length; t += 9) { const k = cell((mk.P[t] + mk.P[t + 3] + mk.P[t + 6]) / 3, (mk.P[t + 2] + mk.P[t + 5] + mk.P[t + 8]) / 3);
        for (let j = 0; j < 9; j++) { MP[k].push(mk.P[t + j]); MC[k].push(mk.C[t + j]); } }
      for (let i = 0; i < mk.beacons.length; i += 2) BC[cell(mk.beacons[i], mk.beacons[i + 1])].push(mk.beacons[i], mk.beacons[i + 1]);
      for (let i = 0; i < mk.trees.length; i += 3) TC[cell(mk.trees[i], mk.trees[i + 1])].push(mk.trees[i], mk.trees[i + 1], mk.trees[i + 2]);
      const out = { pieces: [], styles, shelter: new Float32Array(pp.shelter), phone: new Float32Array(pp.phone), post: new Float32Array(pp.post) };
      out.transfer = [out.shelter.buffer, out.phone.buffer, out.post.buffer];
      for (let k = 0; k < K * K; k++) {
        if (!KP[k].length && !LC[k].length && !MP[k].length && !BC[k].length && !TC[k].length) continue;
        const x = (k % K + 0.5) * cs, z = (Math.floor(k / K) + 0.5) * cs;
        const pc = { sphere: [x, 8, z, cs * 0.75], kerbPos: new Float32Array(KP[k]), kerbNor: new Float32Array(KN[k]), lamps: new Float32Array(LC[k]),
          markPos: new Float32Array(MP[k]), markCol: new Float32Array(MC[k]), beacons: new Float32Array(BC[k]), trees: new Float32Array(TC[k]) };
        out.pieces.push(pc); out.transfer.push(pc.kerbPos.buffer, pc.kerbNor.buffer, pc.lamps.buffer, pc.markPos.buffer, pc.markCol.buffer, pc.beacons.buffer, pc.trees.buffer);
      }
      return out;
    },
  };
})();
