// ---------- Police tactics and witnesses ----------
// * Witnesses: street crimes (carjacking, assault, hitting someone) only bring the cops if someone saw them. A nearby
//   pedestrian pulls out their phone and calls it in after a few seconds; get far enough away first and the report goes
//   nowhere. A cop in sight reports it at once.
// * Last known position: once the cops lose sight of you they drive to where you were last seen and search around it,
//   instead of always knowing where you are.
// * Roadblocks (3+ stars): two cruisers park across the road ahead of you. Spike strips (4+ stars) in front of them
//   shred your tyres and cap your speed for a while.
(function () {
  "use strict";
  const W = G.world, P = G.player;
  const PO = (G.police = { reports: [], spikes: [], blocks: 0, blockT: 18, lastX: 0, lastY: 0 });
  const WITNESSED = new Set(["Carjacking", "Assault", "Hit a pedestrian"]);
  const SEE_COP = 620, SEE_PED = 420, ESCAPE = 700;

  // ---------------- witnesses ----------------
  const baseCrime = G.crime;
  G.crime = function (stars, reason, cap = 5) {
    if (G.state.noCops) return;
    if (!WITNESSED.has(reason) || G.wanted.stars > 0 || G.missions.active) return baseCrime(stars, reason, cap);
    const tgt = P.car || P;
    for (const c of G.cars) if (c.driver === "police" && !c.wrecked && dist(c.x, c.y, tgt.x, tgt.y) < SEE_COP) return baseCrime(stars, reason, cap);
    // somebody is already on the phone about you: a worse crime makes their report worse
    if (PO.reports.length) { const r = PO.reports[0]; r.stars = Math.max(r.stars, stars); r.cap = Math.max(r.cap, cap); r.reason = reason; return; }
    let w = null, bd = SEE_PED;
    for (const p of G.peds) {
      if (p.crew || p.state === "down" || p.remove) continue;
      const d = dist(p.x, p.y, tgt.x, tgt.y); if (d < bd) { bd = d; w = p; }
    }
    if (!w) { G.ui.toast("Nobody saw that", "#9aa3c7"); return; }
    PO.reports.push({ ped: w, stars, reason, cap, t: 3.5 });
    w.bubble = 3.5; w.calling = true;
    G.ui.toast("📱 A witness is calling the cops. Get out of sight!", "#ffd60a");
  };
  function updateReports(dt) {
    const tgt = P.car || P;
    if (G.missions.active || G.state.noCops) { for (const r of PO.reports) r.ped.calling = false; PO.reports = []; return; }
    for (const r of PO.reports) {
      const p = r.ped;
      if (!G.peds.includes(p) || p.state === "down") { r.done = true; continue; }
      if (dist(p.x, p.y, tgt.x, tgt.y) > ESCAPE) { r.done = true; p.calling = false; G.ui.toast("You slipped away before they could describe you", "#19f5a0"); continue; }
      p.bubble = Math.max(p.bubble || 0, 0.5);
      r.t -= dt;
      if (r.t <= 0) { r.done = true; p.calling = false; baseCrime(r.stars, `${r.reason} (witness report)`, r.cap); }
    }
    PO.reports = PO.reports.filter((r) => !r.done);
  }

  // ---------------- search the last known position ----------------
  // actors.js asks this for each cruiser; null means "chase the player directly"
  PO.searchPoint = function (car) {
    const WT = G.wanted;
    if (!WT.stars || WT.seen) { if (car.ai) car.ai.search = null; return null; }
    const ai = car.ai || (car.ai = {});
    if (!ai.search || dist(car.x, car.y, ai.search.x, ai.search.y) < 120) {
      const a = rand(TAU), r = ai.search ? rand(120, 380) : 0; // first stop: the exact spot, then sweep the blocks around it
      ai.search = { x: PO.lastX + Math.cos(a) * r, y: PO.lastY + Math.sin(a) * r };
    }
    return ai.search;
  };

  // ---------------- roadblocks and spike strips ----------------
  const basePoliceAI = G.policeAI;
  G.policeAI = function (car, dt) {
    const ai = car.ai;
    if (ai && ai.block > 0 && !car.wrecked) {
      const tgt = P.car || P, c = car.ctrl;
      ai.block -= dt; c.t = 0; c.s = 0; c.hb = true; c.boost = false; car.siren = true;
      // the roadblock breaks up once you're close or have gone past, and the cruisers join the chase
      if (dist(car.x, car.y, tgt.x, tgt.y) < 150 || ai.block <= 0) ai.block = 0;
      return;
    }
    return basePoliceAI(car, dt);
  };
  function placeRoadblock() {
    const c = P.car; if (!c || c.s.air || c.s.boat || c.speed < 150) return false;
    const hd = Math.atan2(c.vy, c.vx), ax = c.x + Math.cos(hd) * 950, ay = c.y + Math.sin(hd) * 950;
    if (!W.cityAt(ax, ay) && !W.isRoad(ax, ay)) return false;
    let lp = null;
    for (let k = 0; k < 6 && !lp; k++) { const q = W.lanePointNear(ax, ay, 0, 280); if (q && Math.abs(angDiff(q.a, hd)) < 0.5) lp = q; }
    if (!lp || dist(lp.x, lp.y, c.x, c.y) < 650) return false;
    const lx = -Math.sin(lp.a), ly = Math.cos(lp.a); // the left of the lane, towards the road centre
    const spots = [[lp.x, lp.y], [lp.x + lx * 68, lp.y + ly * 68]];
    if (spots.some(([x, y]) => W.pointBlocked(x, y, 4))) return false;
    spots.forEach(([x, y], i) => {
      const cop = new G.Car("police", x, y, lp.a + Math.PI / 2 + (i ? 0.35 : -0.35));
      cop.driver = "police"; cop.siren = true; cop.ai = { stuck: 0, rev: 0, repath: 0, path: null, block: 16 };
      G.cars.push(cop);
    });
    PO.blocks++;
    if (G.wanted.stars >= 4) {
      const sx = lp.x + lx * 34 - Math.cos(lp.a) * 80, sy = lp.y + ly * 34 - Math.sin(lp.a) * 80;
      PO.spikes.push({ x: sx, y: sy, a: lp.a, t: 0, mesh: null });
    }
    G.ui.toast(G.wanted.stars >= 4 ? "🚧 Roadblock and spike strip ahead!" : "🚧 Police roadblock ahead!", "#ff4d6d");
    return true;
  }
  let spikeGeo = null, spikeMat = null, pinGeo = null, pinMat = null;
  function spikeMesh(s) {
    if (!G.render.scene || typeof THREE === "undefined") return null;
    if (!spikeGeo) {
      spikeGeo = new THREE.BoxGeometry(6, 1.2, 100); spikeMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1f, roughness: 0.7, metalness: 0.3 });
      pinGeo = new THREE.ConeGeometry(1.3, 3.2, 4); pinMat = new THREE.MeshStandardMaterial({ color: 0xcfd3dc, roughness: 0.3, metalness: 0.9 });
    }
    const g = new THREE.Group(); g.add(new THREE.Mesh(spikeGeo, spikeMat));
    for (let i = 0; i < 14; i++) { const p = new THREE.Mesh(pinGeo, pinMat); p.position.set(0, 2, -46 + i * 7); g.add(p); }
    const h = W.groundAt ? W.groundAt(s.x, s.y) || 0 : 0;
    g.position.set(s.x, h + 0.6, s.y); g.rotation.y = -s.a;
    G.render.scene.add(g); return g;
  }
  function updateSpikes(dt) {
    const c = P.car;
    for (const s of PO.spikes) {
      s.t += dt;
      if (!s.mesh) s.mesh = spikeMesh(s);
      if (c && !s.used && !c.s.air) {
        const dx = c.x - s.x, dy = c.y - s.y, along = dx * Math.cos(s.a) + dy * Math.sin(s.a), across = -dx * Math.sin(s.a) + dy * Math.cos(s.a);
        if (Math.abs(along) < 14 && Math.abs(across) < 52) {
          s.used = true; c.spikeT = 14; c.damage(6); G.shake(6); G.audio.sfx("crash", 0.6);
          G.ui.toast("💥 Spike strip! Your tyres are shredded: get them fixed at a Spray Shack", "#ff4d6d");
        }
      }
      if (s.t > 45 || dist(s.x, s.y, P.x, P.y) > 1800 || (s.used && s.t > 8)) s.gone = true;
    }
    for (const s of PO.spikes) if (s.gone && s.mesh) { G.render.scene.remove(s.mesh); s.mesh = null; }
    PO.spikes = PO.spikes.filter((s) => !s.gone);
    // shredded tyres: a much lower top speed until the car is repaired or swapped
    if (c && c.spikeT > 0) {
      if (c.hp >= c.s.hp) c.spikeT = 0; // a full repair (Spray Shack, Car Wash, Nano Heal) fits new tyres
      else {
        c.spikeT -= dt * 0.25; // slow to wear off on its own
        const sp = Math.hypot(c.vx, c.vy), cap = 190; if (sp > cap) { c.vx *= cap / sp; c.vy *= cap / sp; }
      }
    }
  }

  PO.update = function (dt) {
    const tgt = P.car || P, WT = G.wanted;
    if (WT.seen || !WT.stars) { PO.lastX = tgt.x; PO.lastY = tgt.y; }
    updateReports(dt);
    if (WT.stars >= 3) { PO.blockT -= dt; if (PO.blockT <= 0) PO.blockT = placeRoadblock() ? rand(24, 36) : 3; }
    else PO.blockT = Math.max(PO.blockT, 12);
    updateSpikes(dt);
  };
  // busted, blacked out, evaded or cleared by a mission: pending witness calls and spike strips go too
  const baseClear = G.clearWanted;
  G.clearWanted = function () { baseClear(); PO.reset(); };
  PO.reset = function () { for (const s of PO.spikes) if (s.mesh) G.render.scene.remove(s.mesh); PO.spikes = []; for (const r of PO.reports) r.ped.calling = false; PO.reports = []; };
})();
