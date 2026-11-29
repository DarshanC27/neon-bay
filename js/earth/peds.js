// Pedestrians for Real UK mode: the game's realistic CC0 people (assets/people, rigged MakeHuman bodies with
// motion-captured clips) walking the real map: OpenStreetMap footpaths, and the pavements either side of smaller
// streets. They walk to the end of their path and turn round. Hit one with the car and they're knocked over, then get up.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";

const BASE = "assets/people/", CAST = ["businesswoman", "athletic_man", "elder", "female_executive", "gamer", "athletic_woman"];

export function createPeds({ scene, isTouch }) {
  const MAX = isTouch ? 6 : 12; // each person is 8 skinned meshes: this keeps desktop near 60 fps
  const peds = [], templates = [], pool = [];
  let walkClip = null, idleClip = null, loading = false, failed = false, spawnT = 0, frame = 0;
  const tv = new THREE.Vector3();

  function load() {
    if (loading || failed || location.protocol === "file:") return; loading = true;
    const loader = new GLTFLoader(), get = (u) => loader.loadAsync(BASE + u);
    get("anims.glb").then((g) => {
      for (const c of g.animations) {
        c.tracks = c.tracks.filter((t) => t.name.endsWith(".quaternion")); // in place: the path moves them, not the clip
        if (c.name === "Walk") walkClip = c; if (c.name === "Idle") idleClip = c;
      }
      if (!walkClip) throw new Error("no walk clip");
      let chain = Promise.resolve();
      for (const k of CAST) chain = chain.then(() => get(k + ".glb").then((m) => {
        m.scene.traverse((o) => { if (o.isMesh) { o.frustumCulled = false; for (const mt of [].concat(o.material)) if (mt.transparent && mt.alphaTest === 0) { mt.alphaTest = 0.4; mt.transparent = false; } } });
        templates.push(m.scene);
      }).catch(() => {}));
      return chain;
    }).catch((e) => { failed = true; console.warn("peds: people not loaded", e); });
  }

  function retire(a) { const B = a.body; B.model.rotation.x = 0; B.model.position.y = 0; scene.remove(B.root); pool.push(B); } // back to the pool standing up
  function makeBody() {
    const b = pool.pop(); if (b) { scene.add(b.root); return b; }
    const model = SkeletonUtils.clone(templates[(Math.random() * templates.length) | 0]), root = new THREE.Group(); root.add(model);
    const mixer = new THREE.AnimationMixer(model), walk = mixer.clipAction(walkClip); walk.play(); walk.time = Math.random() * walkClip.duration;
    scene.add(root); return { root, model, mixer, walk };
  }

  // a ped's path: a footpath line (side 0) or a street's pavement (side ±1 offsets past the kerb)
  function place(a, out) {
    const p = a.p, ax = p[a.a * 2], az = p[a.a * 2 + 1], bx = p[a.b * 2], bz = p[a.b * 2 + 1], len = Math.hypot(bx - ax, bz - az) || 1;
    const fx = (bx - ax) / len, fz = (bz - az) / len, f = Math.min(1, a.s / len), off = a.off * a.d * a.side; // fixed side of the street whichever way they walk
    a.fx = fx; a.fz = fz;
    return out.set(a.t.group.position.x + ax + (bx - ax) * f + fz * off, 0, a.t.group.position.z + az + (bz - az) * f - fx * off);
  }
  const segLen = (a) => Math.hypot(a.p[a.b * 2] - a.p[a.a * 2], a.p[a.b * 2 + 1] - a.p[a.a * 2 + 1]);

  function spawn(world, P) {
    const tiles = world.tilesNear(P.x, P.z, 110); if (!tiles.length) return;
    const t = tiles[(Math.random() * tiles.length) | 0];
    for (let tries = 0; tries < 10; tries++) {
      let p, off;
      if (t.footLines.length && Math.random() < 0.35) { p = t.footLines[(Math.random() * t.footLines.length) | 0].p; off = 0; }
      else { const L = t.roadLines[(Math.random() * t.roadLines.length) | 0]; if (!L || L.rank > 5 || L.br) continue; p = L.p; off = L.w / 2 + 1.7; } // not on bridges: their pavements hang in the air // pavements of streets up to secondary roads
      const n = p.length / 2; if (n < 2) continue;
      const v = (Math.random() * (n - 1)) | 0, d = Math.random() < 0.5 ? 1 : -1, a0 = d > 0 ? v : v + 1;
      const a = { t, p, br: 0, off, a: a0, b: a0 + d, d, s: Math.random() * 5, v: 1.15 + Math.random() * 0.45, side: Math.random() < 0.5 ? 1 : -1, y: null, knock: 0, yaw: 0 };
      place(a, tv); const dist = Math.hypot(tv.x - P.x, tv.z - P.z);
      if (dist < 25 || dist > 100) continue;
      a.x = tv.x; a.z = tv.z; a.yaw = Math.atan2(a.fx, a.fz); a.body = makeBody();
      peds.push(a); return;
    }
  }

  function update(dt, world, P) {
    frame++;
    if (!world || !world.tilesNear) { clear(); return; }
    if (!templates.length) { load(); return; }
    if ((spawnT -= dt) <= 0 && peds.length < MAX) { spawnT = 0.25; spawn(world, P); }
    for (let i = peds.length - 1; i >= 0; i--) {
      const a = peds[i], dist = Math.hypot(a.x - P.x, a.z - P.z);
      if (a.t.dead || dist > 130) { retire(a); peds.splice(i, 1); continue; }
      const B = a.body;
      if (a.knock > 0) { // knocked over: lie still, then get back up
        a.knock -= dt; B.model.rotation.x = a.knock > 0.6 ? -Math.PI / 2 : -Math.PI / 2 * (a.knock / 0.6); B.model.position.y = a.knock > 0.6 ? 0.25 : 0.25 * a.knock / 0.6;
        if (a.knock <= 0) { B.model.rotation.x = 0; B.model.position.y = 0; }
        continue;
      }
      a.s += a.v * dt;
      let g = 0;
      while (a.s >= segLen(a) && g++ < 6) {
        a.s -= segLen(a); a.a = a.b; a.b = a.a + a.d;
        if (a.b < 0 || a.b >= a.p.length / 2) { a.d = -a.d; a.b = a.a + a.d; a.s = 0; } // end of the path: turn round
      }
      place(a, tv); a.x = tv.x; a.z = tv.z;
      const yw = Math.atan2(a.fx, a.fz); let dy = yw - a.yaw; dy -= Math.round(dy / (2 * Math.PI)) * 2 * Math.PI; a.yaw += dy * Math.min(1, dt * 6);
      // ground level (never a bridge overhead: they don't spawn on bridges)
      if (a.y === null || (frame + i) % 3 === 0) { const gy = world.ground(a.x, a.z, a.y === null ? -Infinity : a.y + 1.2); if (gy !== null) a.y = gy; }
      B.root.visible = a.y !== null && dist < 115;
      B.root.position.set(a.x, a.y || 0, a.z); B.root.rotation.y = a.yaw;
      if (dist < 60 || (frame + i) % 3 === 0) { B.walk.timeScale = a.v / 1.3; B.mixer.update(dist < 60 ? dt : dt * 3); } 
    }
  }

  // the player's car against pedestrians: knocks over anyone within reach; returns how many were hit
  function hit(pos, r, speed) {
    let n = 0;
    for (const a of peds) { // a slow car makes them step back, but only if they were walking towards it
      if (a.knock > 0 || a.y === null || Math.abs(a.y - pos.y) > 2.5) continue;
      if (Math.hypot(pos.x - a.x, pos.z - a.z) < r + 0.4) { if (speed > 3) { a.knock = 4; n++; } else if (a.fx * (pos.x - a.x) + a.fz * (pos.z - a.z) > 0) { const o = a.a; a.a = a.b; a.b = o; a.d = -a.d; a.s = Math.max(0, segLen(a) - a.s); } } // slow car: they step back the way they came
    }
    return n;
  }
  function clear() { for (const a of peds) retire(a); peds.length = 0; }
  return { update, hit, clear, get count() { return peds.length; }, get ready() { return templates.length > 0; }, peds };
}
