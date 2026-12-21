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
  return {
    // everything js/ukrealism.js needs for one tile: kerb triangles, lamp and prop spots [x, z, angle, ...]
    // kerbs and lamps come in K x K pieces (by position) so the renderer can skip pieces out of view or in the haze
    street(r, mobile, K = 1) {
      mob = !!mobile;
      const hit = wallGrid(r), nearJ = junctions(r), kerbs = kerbsFor(r, nearJ), pp = propsFor(r, hit), cs = r.T / K;
      const cell = (x, z) => Math.min(K - 1, Math.max(0, Math.floor(z / cs))) * K + Math.min(K - 1, Math.max(0, Math.floor(x / cs)));
      const L0 = lampsFor(r), LC = []; for (let k = 0; k < K * K; k++) LC.push([]);
      for (let i = 0; i < L0.length; i += 3) if (!hit(L0[i], L0[i + 1], 0.8)) LC[cell(L0[i], L0[i + 1])].push(L0[i], L0[i + 1], L0[i + 2]); // no lamps inside buildings
      const KP = [], KN = []; for (let k = 0; k < K * K; k++) { KP.push([]); KN.push([]); }
      for (let t = 0; t < kerbs.pos.length; t += 9) { // one triangle: 3 vertices
        const k = cell((kerbs.pos[t] + kerbs.pos[t + 3] + kerbs.pos[t + 6]) / 3, (kerbs.pos[t + 2] + kerbs.pos[t + 5] + kerbs.pos[t + 8]) / 3);
        for (let j = 0; j < 9; j++) { KP[k].push(kerbs.pos[t + j]); KN[k].push(kerbs.nor[t + j]); }
      }
      const out = { pieces: [], shelter: new Float32Array(pp.shelter), phone: new Float32Array(pp.phone), post: new Float32Array(pp.post) };
      out.transfer = [out.shelter.buffer, out.phone.buffer, out.post.buffer];
      for (let k = 0; k < K * K; k++) {
        if (!KP[k].length && !LC[k].length) continue;
        const x = (k % K + 0.5) * cs, z = (Math.floor(k / K) + 0.5) * cs;
        const pc = { sphere: [x, 3, z, cs * 0.75], kerbPos: new Float32Array(KP[k]), kerbNor: new Float32Array(KN[k]), lamps: new Float32Array(LC[k]) };
        out.pieces.push(pc); out.transfer.push(pc.kerbPos.buffer, pc.kerbNor.buffer, pc.lamps.buffer);
      }
      return out;
    },
  };
})();
