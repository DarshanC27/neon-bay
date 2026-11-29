// Traffic for Real UK mode: cars that drive the real OpenStreetMap road lines of the tiles around the player.
// Each car follows one road polyline in the left-hand lane (UK), obeys one-way streets, picks a road at junctions
// (shared vertices, also across tile edges), queues behind the car or player in front, and U-turns at dead ends.
// Cars are stored in tile-local road coordinates, so recentring the world moves them for free.
import * as THREE from "three";
import { buildCar } from "./car_model.js";

const SPEED = [0, 0, 6, 9, 11, 13, 15, 20, 27]; // m/s by road rank: service, minor, tertiary, secondary, primary, trunk, motorway
const TYPES = ["sedan", "sedan", "hatch", "hatch", "suv", "sedan", "hatch", "sports"];
const PAINT = ["#1d2a3a", "#f2f2f0", "#9aa3ad", "#2b2b2e", "#7a1420", "#1f4e8c", "#3d5c3a", "#c9b79c", "#e8e8e8", "#5a5f66", "#b5121b", "#20262e"];
const CELL = 3;
const ck = (x, z) => (Math.round(x / CELL) + 50000) * 100000 + (Math.round(z / CELL) + 50000);

// per-tile road graph: every vertex of every road line, indexed by a 3 m grid so junctions (shared vertices) are cheap to find
export function roadGraph(t) {
  if (t.rg) return t.rg;
  const vidx = new Map();
  t.roadLines.forEach((L, li) => { for (let v = 0; v < L.p.length / 2; v++) { const k = ck(L.p[v * 2], L.p[v * 2 + 1]); let a = vidx.get(k); if (!a) vidx.set(k, (a = [])); a.push(li, v); } });
  return (t.rg = { vidx });
}

export function createTraffic({ scene, isTouch }) {
  const MAX = isTouch ? 7 : 16;
  const cars = [], pool = [];
  let spawnT = 0, frame = 0, nextId = 1;
  const tv = new THREE.Vector3();

  function makeMesh(i) {
    const c = pool.pop() || buildCar(TYPES[i % TYPES.length], PAINT[i % PAINT.length]);
    c.paint.color.set(PAINT[(i * 7 + 3) % PAINT.length]); c.root.visible = true; scene.add(c.root);
    return c;
  }
  function free(a) { scene.remove(a.mesh.root); pool.push(a.mesh); }

  // where an agent is in the world: point on its segment, plus the lane offset to the left of travel
  function place(a, out) {
    const p = a.L.p, ax = p[a.a * 2], az = p[a.a * 2 + 1], bx = p[a.b * 2], bz = p[a.b * 2 + 1], len = Math.hypot(bx - ax, bz - az) || 1;
    const fx = (bx - ax) / len, fz = (bz - az) / len, f = Math.min(1, a.s / len), off = a.L.one ? 0 : Math.max(1.6, a.L.w * 0.25);
    a.fx = fx; a.fz = fz;
    return out.set(a.t.group.position.x + ax + (bx - ax) * f + fz * off, 0, a.t.group.position.z + az + (bz - az) * f - fx * off);
  }
  const segLen = (a) => { const p = a.L.p; return Math.hypot(p[a.b * 2] - p[a.a * 2], p[a.b * 2 + 1] - p[a.a * 2 + 1]); };
  const canGo = (L, d) => !L.one || L.one === d;

  // at vertex a.a: choose how to carry on. mustTurn when the line ends here
  function junction(a, world, mustTurn) {
    const p = a.L.p, wx = a.t.group.position.x + p[a.a * 2], wz = a.t.group.position.z + p[a.a * 2 + 1];
    const opts = [];
    for (const t of new Set([a.t, world.tileAt(wx, wz)])) {
      if (!t || t.dead) continue;
      const g = roadGraph(t), lx = wx - t.group.position.x, lz = wz - t.group.position.z;
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const list = g.vidx.get(ck(lx + dx * CELL, lz + dz * CELL)); if (!list) continue;
        for (let i = 0; i < list.length; i += 2) {
          const L = t.roadLines[list[i]], v = list[i + 1];
          if (L === a.L || Math.hypot(L.p[v * 2] - lx, L.p[v * 2 + 1] - lz) > 2.5) continue;
          for (const d of [1, -1]) {
            const nv = v + d; if (nv < 0 || nv >= L.p.length / 2 || !canGo(L, d)) continue;
            const hx = L.p[nv * 2] - L.p[v * 2], hz = L.p[nv * 2 + 1] - L.p[v * 2 + 1], hl = Math.hypot(hx, hz) || 1;
            const turn = Math.acos(Math.max(-1, Math.min(1, (hx * a.fx + hz * a.fz) / hl)));
            if (turn > 2.6) continue; // no doubling back down the road we came along
            opts.push({ t, L, v, d, turn });
          }
        }
      }
    }
    if (!mustTurn && (!opts.length || Math.random() > 0.3)) return true; // carry straight on along this line
    if (opts.length) {
      // mostly straight-ish, sometimes a proper turn; bigger roads win ties
      opts.sort((x, y) => x.turn - y.turn + (Math.random() - 0.5) * 1.6 - (y.L.rank - x.L.rank) * 0.15);
      const o = opts[0]; Object.assign(a, { t: o.t, L: o.L, a: o.v, b: o.v + o.d, d: o.d, s: 0 });
      return true;
    }
    if (mustTurn && edgeJoin(a, world, wx, wz)) return true;
    if (!a.L.one) { a.d = -a.d; a.b = a.a + a.d; a.s = 0; return true; } // dead end: U-turn
    return false;
  }

  // a line cut at a tile edge rarely shares a vertex with the next tile's copy of the road: join the nearest segment
  // (within 4 m, heading the same way) in whichever tiles cover the point just ahead
  function edgeJoin(a, world, wx, wz) {
    let best = null;
    for (const t of new Set([a.t, world.tileAt(wx + a.fx * 3, wz + a.fz * 3), world.tileAt(wx, wz)])) {
      if (!t || t.dead) continue;
      const lx = wx - t.group.position.x, lz = wz - t.group.position.z;
      for (const L of t.roadLines) {
        if (L === a.L) continue;
        const p = L.p;
        for (let i = 0; i < p.length / 2 - 1; i++) {
          const ax = p[i * 2], az = p[i * 2 + 1], dx = p[i * 2 + 2] - ax, dz = p[i * 2 + 3] - az, l2 = dx * dx + dz * dz; if (!l2) continue;
          const u = Math.max(0, Math.min(1, ((lx - ax) * dx + (lz - az) * dz) / l2)), ex = ax + dx * u - lx, ez = az + dz * u - lz, d2 = ex * ex + ez * ez;
          if (d2 > 16) continue;
          const l = Math.sqrt(l2), al = (dx * a.fx + dz * a.fz) / l, d = al >= 0 ? 1 : -1; // follow it the way we're heading
          if (Math.abs(al) < 0.7 || !canGo(L, d)) continue;
          const score = d2 - Math.abs(al) * 4;
          if (!best || score < best.score) best = { score, t, L, i, d, s: d > 0 ? u * l : (1 - u) * l };
        }
      }
    }
    if (!best) return false;
    Object.assign(a, { t: best.t, L: best.L, a: best.d > 0 ? best.i : best.i + 1, b: best.d > 0 ? best.i + 1 : best.i, d: best.d, s: best.s });
    return true;
  }

  function spawn(world, P) {
    const tiles = world.tilesNear(P.x, P.z, 400); if (!tiles.length) return;
    const t = tiles[(Math.random() * tiles.length) | 0], lines = t.roadLines; if (!lines.length) return;
    for (let tries = 0; tries < 12; tries++) {
      const L = lines[(Math.random() * lines.length) | 0]; if (L.rank < 3 && Math.random() < 0.7) continue;
      const n = L.p.length / 2, v = (Math.random() * (n - 1)) | 0;
      const d = L.one ? L.one : Math.random() < 0.5 ? 1 : -1, a0 = d > 0 ? v : v + 1;
      const a = { id: nextId++, t, L, a: a0, b: a0 + d, d, s: 0, v: 0, yaw: 0, y: null, stun: 0, spin: 0 };
      place(a, tv); const dist = Math.hypot(tv.x - P.x, tv.z - P.z);
      if (dist < 60 || dist > 380) continue;
      if (cars.some((c) => Math.hypot(c.x - tv.x, c.z - tv.z) < 14)) continue;
      a.x = tv.x; a.z = tv.z; a.yaw = Math.atan2(a.fx, a.fz); a.mesh = makeMesh(cars.length + frame);
      cars.push(a); return;
    }
  }

  function update(dt, world, P, playerV) {
    frame++;
    if (!world || !world.tilesNear) { clear(); return; }
    if ((spawnT -= dt) <= 0 && cars.length < MAX) { spawnT = 0.2; spawn(world, P); }
    for (let i = cars.length - 1; i >= 0; i--) {
      const a = cars[i];
      if (a.t.dead || Math.hypot(a.x - P.x, a.z - P.z) > 480) { free(a); cars.splice(i, 1); continue; }
      // target speed: the road's speed, less to queue behind whatever is in front (other cars, the player)
      let want = a.stun > 0 ? 0 : SPEED[a.L.rank] || 9;
      const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
      const gap = (ox, oz) => { const rx = ox - a.x, rz = oz - a.z, ahead = rx * fx + rz * fz; if (ahead > 0 && ahead < 22 && Math.abs(rx * fz - rz * fx) < 2.3) want = Math.min(want, Math.max(0, (ahead - 7) * 0.9)); };
      for (const b of cars) if (b !== a) gap(b.x, b.z);
      gap(P.x, P.z);
      a.stun = Math.max(0, a.stun - dt);
      a.v += Math.max(-9 * dt, Math.min(3 * dt, want - a.v));
      // move along the polyline, handling vertices and junctions
      a.s += a.v * dt;
      let guard = 0, alive = true;
      while (a.s >= segLen(a) && guard++ < 8) {
        a.s -= segLen(a); a.a = a.b; a.b = a.a + a.d;
        const end = a.b < 0 || a.b >= a.L.p.length / 2;
        // a.fx/a.fz still hold the direction we arrived in (set by place() last frame)
        if (end) { alive = junction(a, world, true); if (!alive) break; }
        else if (Math.random() < 0.5) { const s = a.s; junction(a, world, false); a.s = s; }
      }
      if (!alive) { free(a); cars.splice(i, 1); continue; }
      place(a, tv); a.x = tv.x; a.z = tv.z;
      // smooth heading so corners read as turns, not snaps
      const yw = Math.atan2(a.fx, a.fz); let dy = yw - a.yaw; dy -= Math.round(dy / (2 * Math.PI)) * 2 * Math.PI;
      a.yaw += dy * Math.min(1, dt * 5);
      // first height: a bridge deck only if this road is the bridge (so cars under bridges stay under them)
      if (a.y === null || (frame + i) % 2 === 0) { const g = world.ground(a.x, a.z, a.y === null ? (a.L.br ? Infinity : -Infinity) : a.y + 1.5); if (g !== null) a.y = a.y === null ? g : a.y + (g - a.y) * Math.min(1, dt * 12); }
      const m = a.mesh; m.root.visible = a.y !== null;
      m.root.position.set(a.x, a.y || 0, a.z); m.root.rotation.set(0, a.yaw - Math.PI / 2, 0);
      a.spin += (a.v / m.wheelR) * dt; for (const w of m.wheels) w.rotation.z = -a.spin;
      m.tail.emissiveIntensity = want < a.v - 0.5 ? 2.2 : 0.4;
    }
  }

  // the player's car against traffic: returns the car hit (and stops it), or null
  function hit(pos, r) {
    for (const a of cars) {
      if (a.y === null || Math.abs(a.y - pos.y) > 3) continue;
      const dx = pos.x - a.x, dz = pos.z - a.z, d = Math.hypot(dx, dz);
      if (d < r + 2.1) { a.stun = 3; a.v = 0; return { a, nx: d ? dx / d : 1, nz: d ? dz / d : 0, push: r + 2.1 - d }; }
    }
    return null;
  }
  function clear() { for (const a of cars) free(a); cars.length = 0; }
  return { update, hit, clear, get count() { return cars.length; }, cars };
}
