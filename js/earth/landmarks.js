// Landmark models for Real UK mode: famous structures that OpenStreetMap doesn't describe as buildings, built
// procedurally at their real coordinates and real sizes. Each is merged into a few meshes, built only when the player
// is within a few km, and carries simple round colliders so the car can't drive through it.
//   London Eye (135 m wheel, turns once every 30 min), Stonehenge (sarsen circle, trilithons, bluestones),
//   Angel of the North (20 m tall, 54 m wings), Blackpool Tower (158 m lattice tower on its building).
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const up = new THREE.Vector3(0, 1, 0);
function beam(a, b, r, seg = 5) { // a cylinder from point a to point b
  const d = new THREE.Vector3().subVectors(b, a), l = d.length(), g = new THREE.CylinderGeometry(r, r, l, seg, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, d.normalize())); g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}
function box(w, h, d, x, y, z, ry = 0, rx = 0, rz = 0) { const g = new THREE.BoxGeometry(w, h, d); g.rotateZ(rz); g.rotateX(rx); g.rotateY(ry); g.translate(x, y, z); return g; }
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const merged = (list) => { const g = mergeGeometries(list.map((x) => x.index ? x.toNonIndexed() : x)); g.computeVertexNormals(); return g; };
function rng(seed) { return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 0) / 4294967296; }

function londonEye() {
  const root = new THREE.Group(), wheel = new THREE.Group(); wheel.position.y = 75; root.add(wheel);
  const white = new THREE.MeshStandardMaterial({ color: 0xe9eef2, metalness: 0.6, roughness: 0.35 });
  const glass = new THREE.MeshStandardMaterial({ color: 0xa9c7d8, metalness: 0.2, roughness: 0.08, transparent: true, opacity: 0.72 });
  const rim = [new THREE.TorusGeometry(60, 0.9, 6, 128), new THREE.TorusGeometry(56.5, 0.55, 6, 128)];
  for (let i = 0; i < 64; i++) { const a = i / 64 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); rim.push(beam(V(c * 56.5, s * 56.5, 0), V(c * 60, s * 60, 0), 0.35, 4)); rim.push(beam(V(0, 0, i % 2 ? 4 : -4), V(c * 57, s * 57, 0), 0.07, 3)); }
  rim.push(new THREE.CylinderGeometry(3, 3, 9, 16).rotateX(Math.PI / 2));
  wheel.add(new THREE.Mesh(merged(rim), white));
  const pods = [];
  for (let i = 0; i < 32; i++) { const a = i / 32 * Math.PI * 2, g = new THREE.SphereGeometry(1, 12, 8); g.scale(2.3, 2.3, 4.2); g.translate(Math.cos(a) * 62.6, Math.sin(a) * 62.6, 0); pods.push(g); }
  wheel.add(new THREE.Mesh(merged(pods), glass));
  // the A-frame on the land side and its back-stay cables
  const legs = [beam(V(0, 75, 4.5), V(-21, 0, 46), 1.5, 8), beam(V(0, 75, 4.5), V(21, 0, 46), 1.5, 8), beam(V(-14, 26, 33), V(14, 26, 33), 0.8, 6),
    beam(V(0, 75, 4.5), V(-6, 0, 95), 0.15, 3), beam(V(0, 75, 4.5), V(6, 0, 95), 0.15, 3)];
  root.add(new THREE.Mesh(merged(legs), white));
  root.add(new THREE.Mesh(box(30, 1.2, 14, 0, 0.6, -2), new THREE.MeshStandardMaterial({ color: 0x8d9195, roughness: 0.8 }))); // boarding platform
  return { root, spin: wheel, hdg: 270, colliders: [[-21, 46, 2, 12], [21, 46, 2, 12], [-9, -2, 7, 1.2], [0, -2, 7, 1.2], [9, -2, 7, 1.2]] }; // A-frame feet, the platform
}

function stonehenge() {
  const R = rng(77), stone = new THREE.MeshStandardMaterial({ color: 0x8f8d84, roughness: 0.95, flatShading: true }), parts = [], colliders = [];
  const upright = (r, a, w, h, d, lean = 0) => { const x = Math.sin(a) * r, z = Math.cos(a) * r; parts.push(box(w, h, d, x, h / 2 - 0.3, z, a, (R() - 0.5) * 0.06 + lean, (R() - 0.5) * 0.05)); colliders.push([x, z, Math.max(w, d) * 0.55, h]); };
  // sarsen circle: 30 uprights, about half still standing, with lintels where neighbours stand
  const stand = []; for (let i = 0; i < 30; i++) stand.push(i < 11 || (i > 24) || R() < 0.35);
  for (let i = 0; i < 30; i++) if (stand[i]) upright(16.5, i / 30 * Math.PI * 2, 2.1, 4.1 + R() * 0.3, 1.1);
  for (let i = 0; i < 30; i++) if (stand[i] && stand[(i + 1) % 30] && R() < 0.8) { const a = (i + 0.5) / 30 * Math.PI * 2; parts.push(box(3.6, 0.8, 1, Math.sin(a) * 16.5, 4.45, Math.cos(a) * 16.5, a + Math.PI / 2)); }
  // trilithon horseshoe opening to the north-east, tallest at the closed end
  const tri = [[-1.75, 6.0], [-1.0, 6.5], [0, 7.3], [1.0, 6.5], [1.75, 6.0]];
  tri.forEach(([k, h], j) => {
    const a = -50 * Math.PI / 180 + k * 0.62, r = 8.5, x = Math.sin(a) * r, z = Math.cos(a) * r, tx = Math.cos(a), tz = -Math.sin(a);
    if (j === 3) { parts.push(box(2.2, 1.1, 6.5, x, 0.55, z, a + 0.3)); return; } // a fallen one
    for (const sd of [-1, 1]) { parts.push(box(2.2, h, 1.2, x + tx * sd * 1.6, h / 2 - 0.3, z + tz * sd * 1.6, a + Math.PI / 2)); colliders.push([x + tx * sd * 1.6, z + tz * sd * 1.6, 1.3, h]); }
    parts.push(box(5.4, 1, 1.2, x, h + 0.2, z, a + Math.PI / 2));
  });
  // bluestone circle and the Heel Stone
  for (let i = 0; i < 40; i++) if (R() < 0.6) upright(11.5, i / 40 * Math.PI * 2 + R() * 0.05, 0.9, 1.6 + R() * 0.8, 0.6);
  const ha = 130 * Math.PI / 180; parts.push(box(2.5, 4.9, 2.2, Math.sin(ha) * 78, 2.2, Math.cos(ha) * 78, 0.3, 0.12)); colliders.push([Math.sin(ha) * 78, Math.cos(ha) * 78, 1.6, 5]);
  const root = new THREE.Group(); root.add(new THREE.Mesh(merged(parts), stone));
  return { root, hdg: 0, colliders, northUp: true };
}

function angel() {
  const corten = new THREE.MeshStandardMaterial({ color: 0x7c3f22, roughness: 0.85, metalness: 0.25 }), parts = [];
  const body = new THREE.CylinderGeometry(1.0, 1.4, 17, 10); body.scale(1, 1, 0.75); body.translate(0, 8.5 + 1.5, 0); parts.push(body);
  const head = new THREE.SphereGeometry(1.1, 12, 10); head.scale(0.85, 1.25, 0.95); head.translate(0, 19.5, 0); parts.push(head);
  for (const sd of [-1, 1]) {
    const w = box(26, 2.0, 0.45, sd * 13.8, 14.6, 0.8, 0, 0, 0); w.rotateY(sd * 0.06); parts.push(w); // wings tilt forward a little
    for (let r = 0; r < 9; r++) parts.push(box(0.35, 2.2, 0.9, sd * (3 + r * 2.9), 14.6, 0.95)); // the ribs
  }
  parts.push(new THREE.CylinderGeometry(3.2, 3.8, 1.6, 16).translate(0, 0.8, 0)); // the base on its mound
  const root = new THREE.Group(); root.add(new THREE.Mesh(merged(parts), corten));
  return { root, hdg: 20, colliders: [[0, 0, 3.6, 20]] }; // faces south-south-west
}

function blackpoolTower() {
  const red = new THREE.MeshStandardMaterial({ color: 0x8b2e22, roughness: 0.7, metalness: 0.35 }), parts = [];
  const y0 = 28, y1 = 120, half = (y) => 3.2 + 12.8 * Math.pow(1 - (y - y0) / (y1 - y0), 1.7);
  const C = (y, i) => V((i & 1 ? 1 : -1) * half(y), y, (i & 2 ? 1 : -1) * half(y));
  const order = [0, 1, 3, 2];
  for (let y = y0; y < y1; y += 8) {
    const yb = Math.min(y1, y + 8);
    for (let k = 0; k < 4; k++) {
      const i = order[k], j = order[(k + 1) % 4];
      parts.push(beam(C(y, i), C(yb, i), 0.55, 4)); // the four legs
      parts.push(beam(C(y, i), C(y, j), 0.3, 4)); // girders round each level
      parts.push(beam(C(y, i), C(yb, j), 0.14, 3), beam(C(y, j), C(yb, i), 0.14, 3)); // X bracing on every face
    }
  }
  parts.push(box(10, 7, 10, 0, y1 + 3.5, 0), box(12, 0.8, 12, 0, y1 + 7.4, 0), box(7, 9, 7, 0, y1 + 12, 0)); // ballroom-era top: decks and crown
  parts.push(new THREE.ConeGeometry(4.2, 10, 8).translate(0, y1 + 21.5, 0), beam(V(0, y1 + 26, 0), V(0, 158, 0), 0.25, 4));
  const root = new THREE.Group(); root.add(new THREE.Mesh(merged(parts), red));
  return { root, hdg: 0, colliders: [] }; // its legs stand on the roof of the OSM building, which already blocks the car
}

const SITES = [
  { name: "London Eye", lat: 51.50329, lon: -0.11955, make: londonEye },
  { name: "Stonehenge", lat: 51.178882, lon: -1.826215, make: stonehenge },
  { name: "Angel of the North", lat: 54.91413, lon: -1.58936, make: angel },
  { name: "Blackpool Tower", lat: 53.81594, lon: -3.05533, make: blackpoolTower },
];

export function createLandmarks({ scene }) {
  const live = new Map(); // site -> { model, x, z, y, c, s }
  const p = new THREE.Vector3();
  function update(dt, world, P) {
    if (!world || !world.fromLatLon) { clear(); return; }
    for (const S of SITES) {
      world.fromLatLon(S.lat, S.lon, p);
      const d = Math.hypot(p.x - P.x, p.z - P.z);
      let L = live.get(S); // each model is built once, then reused on later visits
      if (!L && d < 3500) { const m = S.model || (S.model = S.make()); L = { m, y: null }; const a = (m.hdg || 0) * Math.PI / 180; L.c = Math.cos(a); L.s = Math.sin(a); m.root.rotation.y = -a; live.set(S, L); }
      if (!L) continue;
      if (d > 4500) { scene.remove(L.m.root); live.delete(S); continue; }
      if (L.y === null) { const g = world.ground(p.x, p.z); if (g === null) continue; L.y = g; scene.add(L.m.root); }
      L.x = p.x; L.z = p.z; L.m.root.position.set(p.x, L.y, p.z);
      if (L.m.spin) L.m.spin.rotation.z += dt * (2 * Math.PI / 1800);
    }
  }
  // ray against the colliders (upright cylinders, in model space turned by the site heading); returns the distance
  // along the ray (dir is a unit vector, maybe tilted), or null if nothing within far
  function ray(o, dir, far) {
    let best = null; const hz = Math.hypot(dir.x, dir.z); if (hz < 1e-6) return null;
    const ux = dir.x / hz, uz = dir.z / hz;
    for (const L of live.values()) {
      if (L.y === null) continue;
      for (const [cx0, cz0, r, h] of L.m.colliders) {
        const cx = L.x + cx0 * L.c - cz0 * L.s, cz = L.z + cx0 * L.s + cz0 * L.c; // same turn as root.rotation.y = -heading
        const fx = cx - o.x, fz = cz - o.z, t = fx * ux + fz * uz; if (t < 0) continue;
        const d2 = fx * fx + fz * fz - t * t; if (d2 > r * r) continue;
        const hit = (t - Math.sqrt(r * r - d2)) / hz; // horizontal distance -> distance along the ray
        if (hit < 0 || hit > far || o.y + dir.y * hit > L.y + h) continue;
        if (best === null || hit < best) best = hit;
      }
    }
    return best;
  }
  function reset() { clear(); }
  function clear() { for (const L of live.values()) scene.remove(L.m.root); live.clear(); }
  return { update, ray, reset, sites: SITES, get live() { return [...live.keys()].map((s) => s.name); } };
}
