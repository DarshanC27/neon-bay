// ---------- player, pedestrians, traffic, police, racers ----------
(function () {
  const T = G.TILE, W = G.world;
  const SKIN = ["#f1c27d", "#e0ac69", "#c68642", "#8d5524", "#ffdbac", "#5c3a21"];
  const SHIRTS = ["#e63946", "#457b9d", "#2a9d8f", "#f4a261", "#9b5de5", "#f15bb5", "#fee440", "#00bbf9", "#ffffff", "#222222", "#06d6a0"];
  const HAIR = ["#2b1d14", "#111111", "#6b4226", "#d4a373", "#9a9a9a", "#b5179e"];
  const PANTS = ["#1b263b", "#333333", "#5c4033", "#2b2d42", "#14213d", "#3d405b"];
  G.cars = []; G.peds = []; G.heli = null;
  G.events = [];

  const P = (G.player = {
    x: 0, y: 0, a: 0, vx: 0, vy: 0, car: null, hp: 100, walk: 0, state: "walk",
    skin: "#c68642", shirt: "#ff3df2", pants: "#1b1b2f", hair: "#111111", nitro: 1, hitCd: 0,
  });
  const WANT = (G.wanted = { stars: 0, cool: 0, seen: false, bust: 0, lastCrime: 0, reason: "" });

  // ---------------- pedestrians ----------------
  const ringBounds = (bx, by) => ({ x0: (4 + 12 * bx + 2.5) * T, x1: (4 + 12 * bx + 11.5) * T, y0: (4 + 12 * by + 2.5) * T, y1: (4 + 12 * by + 11.5) * T });
  function ringPos(p) {
    const r = ringBounds(p.bx, p.by), L = r.x1 - r.x0;
    let s = ((p.s % (4 * L)) + 4 * L) % (4 * L);
    p.s = s;
    const seg = Math.floor(s / L), u = s - seg * L, o = p.off;
    if (seg === 0) return [r.x0 + u, r.y0 + o, 0];
    if (seg === 1) return [r.x1 - o, r.y0 + u, Math.PI / 2];
    if (seg === 2) return [r.x1 - u, r.y1 - o, Math.PI];
    return [r.x0 + o, r.y1 - u, -Math.PI / 2];
  }
  function ringNearest(p) {
    const r = ringBounds(p.bx, p.by), L = r.x1 - r.x0;
    const c = [[clamp(p.x, r.x0, r.x1) - r.x0, Math.abs(p.y - r.y0)], [L + clamp(p.y, r.y0, r.y1) - r.y0, Math.abs(p.x - r.x1)], [2 * L + r.x1 - clamp(p.x, r.x0, r.x1), Math.abs(p.y - r.y1)], [3 * L + r.y1 - clamp(p.y, r.y0, r.y1), Math.abs(p.x - r.x0)]];
    c.sort((a, b) => a[1] - b[1]);
    p.s = c[0][0];
  }
  function makePed(bx, by, s) {
    const dir = Math.random() < 0.5 ? 1 : -1; // people keep to one side of the pavement, so the two directions pass each other
    return { x: 0, y: 0, a: 0, vx: 0, vy: 0, walk: rand(10), skin: pick(SKIN), shirt: pick(SHIRTS), pants: pick(PANTS), hair: pick(HAIR),
      state: "walk", speed: rand(36, 62), bx, by, s, dir, off: dir * rand(3, 14), timer: 0, bubble: 0, gapT: rand(0.4) };
  }
  // now and then two people walk together: side by side, at the same pace, and they stop to chat together
  function addCompanion(p) {
    if (Math.random() > 0.22) return null;
    const q = makePed(p.bx, p.by, p.s);
    q.dir = p.dir; q.speed = p.speed; q.off = p.off - p.dir * 8.5; q.buddy = p; p.buddy = q;
    const [x, y] = ringPos(q); q.x = x; q.y = y;
    return q;
  }
  G.makePed = makePed; G.obstacleAhead = (car, range) => obstacleAhead(car, range);
  function blockOfPoint(x, y) { return [clamp(Math.floor((x / T - 4) / 12), 0, W.NB - 1), clamp(Math.floor((y / T - 4) / 12), 0, W.NB - 1)]; }
  const isBlock = (bx, by) => !!W.blockAt(bx, by); // a city block (pedestrians only walk around those)

  G.updatePed = function (p, dt) {
    p.bubble = Math.max(0, p.bubble - dt);
    if (p.state === "wait") { p.bubble = 0.5; return; }
    if (p.crew) return; // paramedics / firefighters / tow drivers: emergency.js moves them
    if (p.state === "down") { p.timer -= dt; if (p.timer <= 0) { p.state = "walk"; if (G.UK) ukSnap(p); else ringNearest(p); } return; }
    if (p.state === "flee" || p.state === "fleeAway") {
      p.timer -= dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.walk += dt * 14;
      p.a = Math.atan2(p.vy, p.vx);
      G.collideWorld(p, [[0, 0, 7]], 0, 0);
      if (p.timer <= 0) { if (p.state === "fleeAway") { p.remove = true; return; } p.state = "walk"; if (G.UK) ukSnap(p); else { [p.bx, p.by] = blockOfPoint(p.x, p.y); ringNearest(p); } p.state = "rejoin"; }
      return;
    }
    if (p.state === "curb") { // at the kerb: look both ways, only step out when no car is coming
      p.timer -= dt; p.a = Math.atan2(p.ty - p.y, p.tx - p.x) + Math.sin(p.timer * 2.4) * 0.9; // head turning left and right
      if (p.timer <= 0 && (!carComing(p) || p.timer < -7)) { p.state = "cross"; p.a = Math.atan2(p.ty - p.y, p.tx - p.x); }
      return;
    }
    if (p.state === "idle") { // stopped for a moment: phone, window shopping, or chatting with the person they walk with
      p.timer -= dt; if (p.timer <= 0) p.state = "walk";
      const b = p.buddy; if (b && b.state === "idle" && !b.remove) p.a += angDiff(p.a, Math.atan2(b.y - p.y, b.x - p.x)) * Math.min(1, dt * 5);
      return;
    }
    if (p.state === "cross") {
      const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy);
      if (d < 6) { p.state = "walk"; if (!G.UK) { p.bx = p.nbx; p.by = p.nby; ringNearest(p); } return; }
      const hurry = carComing(p, 140) ? 2.1 : 1.2; // a car bearing down: run the rest of the way
      p.x += (dx / d) * p.speed * hurry * dt; p.y += (dy / d) * p.speed * hurry * dt; p.a = Math.atan2(dy, dx); p.walk += dt * 9 * hurry;
      return;
    }
    if (G.UK) { ukWalk(p, dt); return; }
    const before = Math.floor(p.s / (9 * T));
    // every third of a second: is someone slower just ahead on my side of the pavement? then fall in behind them
    p.gapT = (p.gapT || 0) - dt;
    if (p.gapT <= 0) {
      p.gapT = 0.3; p.slow = 1;
      for (const q of G.peds) {
        if (q === p || q === p.buddy || q.bx !== p.bx || q.by !== p.by || q.dir !== p.dir || q.state === "flee" || q.state === "fleeAway") continue;
        const gap = (q.s - p.s) * p.dir;
        if (gap > 0 && gap < 26 && Math.abs(q.off - p.off) < 7) { p.slow = q.state === "walk" ? Math.min(1, (q.speed / p.speed) * (0.55 + gap / 58)) : 0.25; break; }
      }
    }
    const pace = p.speed * (1 + G.weather.rain * 0.35) * (p.slow || 1); // people walk faster in the rain
    p.s += p.dir * pace * dt;
    if (Math.random() < dt * 0.012) {
      p.state = "idle"; p.timer = rand(2, 6);
      const b = p.buddy; if (b && b.state === "walk" && !b.remove && dist(b.x, b.y, p.x, p.y) < 30) { b.state = "idle"; b.timer = p.timer; }
    }
    const [tx, ty, segA] = ringPos(p);
    if (p.state === "rejoin") {
      const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
      if (d < 8) p.state = "walk"; else { p.x += (dx / d) * p.speed * dt; p.y += (dy / d) * p.speed * dt; p.a = Math.atan2(dy, dx); p.walk += dt * 9; return; }
    }
    p.x = tx; p.y = ty; p.walk += dt * pace * 0.17;
    p.a += angDiff(p.a, segA + (p.dir < 0 ? Math.PI : 0)) * Math.min(1, dt * 7); // turn the corner, don't snap round it
    const after = Math.floor(p.s / (9 * T));
    if (before !== after && Math.random() < 0.22) { // at a corner: maybe cross the road
      const r = ringBounds(p.bx, p.by);
      const cx = Math.abs(p.x - r.x0) < Math.abs(p.x - r.x1) ? -1 : 1, cy = Math.abs(p.y - r.y0) < Math.abs(p.y - r.y1) ? -1 : 1;
      const horiz = Math.random() < 0.5;
      const nbx = p.bx + (horiz ? cx : 0), nby = p.by + (horiz ? 0 : cy);
      if (isBlock(nbx, nby)) {
        const nr = ringBounds(nbx, nby);
        p.state = "curb"; p.timer = rand(0.6, 1.6); p.nbx = nbx; p.nby = nby;
        p.tx = horiz ? (cx < 0 ? nr.x1 : nr.x0) : p.x; p.ty = horiz ? p.y : cy < 0 ? nr.y1 : nr.y0;
      }
    }
  };
  // ---- the real UK map: people walk the pavements of real streets (W.pavementIn / pavementNear in js/ukworld.js) ----
  // A person is on the pavement of edge A -> B (node objects), u units from A, on side +1 / -1 of the road, and keeps
  // a little to their left (kl) so people walking the other way pass them.
  function ukPlace(p, e) { p.A = e.A; p.B = e.B; p.pw = e.w; p.u = e.u; p.side = e.side; p.N = e.N; p.crossAt = null; if (p.kl == null) p.kl = rand(1, 7); if (p.seed == null) p.seed = rand(1000); }
  function ukSnap(p) { const e = W.pavementNear && W.pavementNear(p.x, p.y); if (e) { ukPlace(p, e); p.state = "rejoin"; } else p.remove = true; }
  function ukTarget(p) {
    const A = p.A, B = p.B, ex = B.x - A.x, ey = B.y - A.y, l = Math.hypot(ex, ey) || 1, dx = ex / l, dy = ey / l, o = p.pw * p.side + p.kl;
    return [A.x + dx * p.u - dy * o, A.y + dy * p.u + dx * o, Math.atan2(dy, dx), l];
  }
  function ukMake(e) {
    const p = makePed(0, 0, 0); ukPlace(p, e); const [x, y, a] = ukTarget(p); p.x = x; p.y = y; p.a = a;
    if (Math.random() < 0.22) { const q = makePed(0, 0, 0); q.seed = p.seed; ukPlace(q, e); q.kl = p.kl - 8; q.speed = p.speed; q.buddy = p; p.buddy = q; const [qx, qy] = ukTarget(q); q.x = qx; q.y = qy; q.a = a; return [p, q]; }
    return [p];
  }
  function ukWalk(p, dt) {
    if (!p.A || p.N !== W.nodes) { ukSnap(p); if (p.remove) return; } // new person, or the road graph was rebuilt
    p.gapT = (p.gapT || 0) - dt;
    if (p.gapT <= 0) { // someone slower just ahead on the same stretch of pavement: fall in behind them
      p.gapT = 0.3; p.slow = 1;
      for (const q of G.peds) {
        if (q === p || q === p.buddy || q.A !== p.A || q.B !== p.B || q.side !== p.side || Math.abs(q.kl - p.kl) > 7) continue;
        const gap = q.u - p.u;
        if (gap > 0 && gap < 26) { p.slow = q.state === "walk" ? Math.min(1, (q.speed / p.speed) * (0.55 + gap / 58)) : 0.25; break; }
      }
    }
    const pace = p.speed * (1 + G.weather.rain * 0.35) * (p.slow || 1);
    if (p.state === "walk") {
      p.u += pace * dt;
      if (Math.random() < dt * 0.012) {
        p.state = "idle"; p.timer = rand(2, 6);
        const b = p.buddy; if (b && b.state === "walk" && !b.remove && dist(b.x, b.y, p.x, p.y) < 30) { b.state = "idle"; b.timer = p.timer; }
      }
      if (p.crossAt != null && p.u >= p.crossAt) { // at the kerb: look both ways, then cross to the far pavement
        p.crossAt = null; const was = p.side; p.side = -was;
        const [tx, ty] = ukTarget(p);
        if (W.pointBlocked(tx, ty, 4)) p.side = was; else { p.state = "curb"; p.timer = rand(0.6, 1.6); p.tx = tx; p.ty = ty; return; }
      }
      const N = W.nodes, len = Math.hypot(p.B.x - p.A.x, p.B.y - p.A.y);
      if (p.u >= len) { // the corner: on along another street (straight on most often), back only at a dead end
        const A = p.A, B = p.B, ax = (B.x - A.x) / (len || 1), ay = (B.y - A.y) / (len || 1);
        let k = -1, best = -2;
        for (let i = 0; i < B.un.length; i++) {
          const C = N[B.un[i]]; if (!C || C === A) continue;
          const l = Math.hypot(C.x - B.x, C.y - B.y) || 1, h = Math.sin(B.id * 12.9898 + i * 78.233 + p.seed) * 43758.5453, sc = ((C.x - B.x) * ax + (C.y - B.y) * ay) / l + (h - Math.floor(h)) * 1.6; // the same choice for two people walking together
          if (sc > best) { best = sc; k = i; }
        }
        const turnBack = k < 0; if (turnBack) k = B.un.indexOf(A.id);
        if (k < 0) { ukSnap(p); return; }
        const C = N[B.un[k]], nl = Math.hypot(C.x - B.x, C.y - B.y);
        p.u = turnBack ? 0 : Math.min(p.u - len, nl * 0.5); p.A = B; p.B = C; p.pw = B.uw[k];
        if (turnBack) p.side = -p.side; // same pavement, facing the other way
        else if (B.un.length >= 3 && nl > 60 && !p.buddy && Math.random() < 0.3) p.crossAt = Math.min(nl * 0.4, p.pw + 30); // cross the side street just past the junction
      }
    }
    const [tx, ty, segA] = ukTarget(p);
    if (p.state === "rejoin") {
      const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
      if (d < 8) p.state = "walk"; else { p.x += (dx / d) * p.speed * dt; p.y += (dy / d) * p.speed * dt; p.a = Math.atan2(dy, dx); p.walk += dt * 9; }
      return;
    }
    const k = Math.min(1, dt * 8); p.x += (tx - p.x) * k; p.y += (ty - p.y) * k; // corners are rounded, not snapped
    p.walk += dt * pace * 0.17;
    p.a += angDiff(p.a, segA) * Math.min(1, dt * 7);
  }
  // is a moving car going to pass through this person's crossing in the next few seconds?
  function carComing(p, range = 420) {
    const mx = (p.x + p.tx) / 2, my = (p.y + p.ty) / 2;
    for (const c of G.activeCars || []) {
      if (c.speed < 25 || Math.abs(c.x - mx) > range || Math.abs(c.y - my) > range) continue;
      const rx = mx - c.x, ry = my - c.y, along = (rx * c.vx + ry * c.vy) / c.speed;
      if (along < -20 || along > range) continue;
      if (Math.abs((-rx * c.vy + ry * c.vx) / c.speed) < 90 && along / c.speed < 3.5) return c;
    }
    return null;
  }
  G.scarePed = function (p, fromX, fromY, sec = 1.6) {
    if (p.state === "down" || p.crew) return;
    const dx = p.x - fromX, dy = p.y - fromY, d = Math.hypot(dx, dy) || 1;
    p.state = "flee"; p.timer = sec; p.vx = (dx / d) * 170; p.vy = (dy / d) * 170; p.bubble = 1.2;
  };

  // ---------------- traffic AI ----------------
  function chooseNext(fromId, toId) {
    const to = W.nodes[toId], from = W.nodes[fromId];
    if (!to || !from || !to.nb.length) return fromId;
    let opts = to.nb.filter((n) => n !== fromId);
    if (!opts.length) opts = to.nb;
    // "straight on" = the option closest to the current heading (roads meet at any angle on the real map)
    const ex = to.x - from.x, ey = to.y - from.y, el = Math.hypot(ex, ey) || 1;
    let straight, bestDot = 0.8;
    for (const n of opts) { const m = W.nodes[n], mx = m.x - to.x, my = m.y - to.y, d = (mx * ex + my * ey) / ((Math.hypot(mx, my) || 1) * el); if (d > bestDot) { bestDot = d; straight = n; } }
    if (straight !== undefined && Math.random() < 0.5) return straight;
    return pick(opts);
  }
  G.chooseNext = chooseNext;
  G.initTrafficAI = function (car, from, to) {
    car.driver = "ai";
    // each driver has a personality: cruising speed, following gap (seconds), how quickly they react to a green light
    const calm = Math.random();
    car.ai = { from, to, next: chooseNext(from, to), cruise: rand(150, 225) * (0.9 + (1 - calm) * 0.2), gap: 0.45 + calm * 0.5, react: 0.25 + calm * 0.9, go: 0, stuck: 0, rev: 0, honk: 0 };
  };
  function obstacleAhead(car, range) {
    const fx = Math.cos(car.a), fy = Math.sin(car.a);
    let best = null, bd = Infinity;
    const check = (o, ox, oy) => {
      const rx = ox - car.x, ry = oy - car.y, f = rx * fx + ry * fy;
      if (f <= 0 || f > range || f >= bd) return;
      if (Math.abs(-rx * fy + ry * fx) < 24) { best = o; bd = f; }
    };
    for (const o of G.activeCars) if (o !== car) check(o, o.x, o.y);
    if (!P.car && !P.ride) check(P, P.x, P.y);
    for (const p of G.peds) if (p.state === "cross" || p.state === "flee" || p.state === "down" || p.crew) check(p, p.x, p.y); // incl. people hurt in the road and emergency crews: traffic queues at an accident
    obstacleAhead.d = bd;
    return best;
  }
  G.trafficAI = function (car, dt, depth = 0) {
    const ai = car.ai, c = car.ctrl;
    if (car.wrecked) return;
    if (ai.rev > 0) { ai.rev -= dt; c.t = -1; c.s = ai.revSteer; c.hb = false; return; }
    const from = W.nodes[ai.from], to = W.nodes[ai.to];
    if (!from || !to || !W.nodes[ai.next]) { c.t = car.vF > 5 ? -0.6 : 0; c.s = 0; return; } // road graph reloading (real UK map): wait
    ai.yield = G.ems ? G.ems.yieldFor(car, ai.yield || 0, dt) : 0;
    // unit direction of the road (on the grid city this equals the old sign() axes; real roads run at any angle).
    // W.LANE_SIDE: 1 = keep right (Neon Bay), -1 = keep left (UK). Nodes may carry their own lane offset (lw).
    const ex = to.x - from.x, ey = to.y - from.y, segLen = Math.hypot(ex, ey) || 1, dx = ex / segLen, dy = ey / segLen;
    const side = W.LANE_SIDE || 1, rx = -dy * side, ry = dx * side;
    const lane = (from.lw !== undefined && to.lw !== undefined ? Math.min(from.lw, to.lw) : 34) + ai.yield * 16;
    const along = (car.x - from.x) * dx + (car.y - from.y) * dy;
    const remaining = segLen - along;
    if (remaining < 62 && depth < 3) { ai.from = ai.to; ai.to = ai.next; ai.next = chooseNext(ai.from, ai.to); return G.trafficAI(car, dt, depth + 1); }
    if (depth >= 3 || Math.abs((car.x - from.x) * rx + (car.y - from.y) * ry) > (W.LOST_D || 300) || along < -(W.LOST_D || 300)) { // lost: re-anchor on the nearest road
      const n = W.nearestNode(car.x, car.y); ai.from = n.id; ai.to = n.nb[0];
      let bd = -2; // the road out of that junction that points the way the car is facing
      for (const id of n.nb) { const m = W.nodes[id], d = (Math.cos(car.a) * (m.x - n.x) + Math.sin(car.a) * (m.y - n.y)) / (Math.hypot(m.x - n.x, m.y - n.y) || 1); if (d > bd) { bd = d; ai.to = id; } }
      ai.next = chooseNext(ai.from, ai.to); // steers from the new road next frame
    }
    const look = Math.min(along + Math.max(35, Math.min(80, car.speed * 0.4)), segLen + 20); // a nearer aim at low speed: out of a turn the car is back in its lane sooner
    const ax = from.x + dx * look + rx * lane, ay = from.y + dy * look + ry * lane;
    c.s = clamp(angDiff(car.a, Math.atan2(ay - car.y, ax - car.x)) * 2.4, -1, 1);
    const nx = W.nodes[ai.next];
    const nex = nx.x - to.x, ney = nx.y - to.y, nl = Math.hypot(nex, ney) || 1, tdx = nex / nl, tdy = ney / nl;
    const turning = dx * tdx + dy * tdy < 0.9; // a bend of more than ~25 degrees
    // indicate ~4 s before the turn (sign of the cross product = which side), and while pulled over for a siren
    car.blink = ai.yield > 0.3 ? 1 : turning && remaining < 340 ? (dx * tdy - dy * tdx > 0 ? 1 : -1) : 0;
    let want = ai.cruise;
    if (turning) want = Math.min(want, 95 + Math.max(0, remaining - 120) * 0.55); // slow down progressively for the corner
    if (ai.yield > 0.3) want = Math.min(want, 40); // pulled over for an emergency vehicle
    // traffic lights: brake smoothly to the stop line on red (or on amber when there's room to stop); never stop inside the junction
    if (to.sig && remaining < 260 && remaining > T + 30) { // only before the stop line: once past it, clear the junction
      const st = W.signalState(to, Math.abs(dx) > Math.abs(dy), G.time), stopAt = remaining - (T + 34);
      const stop = st === "r" || (st === "y" && stopAt > 45);
      if (stop) want = Math.min(want, Math.max(0, stopAt * 1.7));
      ai.atLight = want === 0;
      // when the light changes, drivers take a moment to notice and pull away
      if (stop) ai.go = ai.react; else if (ai.go > 0 && car.speed < 10) { ai.go -= dt; want = 0; ai.atLight = true; }
    } else { ai.atLight = false; ai.go = 0; }
    const ob = obstacleAhead(car, 46 + car.speed * (0.5 + ai.gap));
    if (ob) {
      // follow the car in front at this driver's time gap, matching its speed instead of slamming to a stop
      const od = obstacleAhead.d, ov = ob.vx !== undefined && ob !== P ? Math.max(0, (ob.vx * Math.cos(car.a) + ob.vy * Math.sin(car.a))) : 0;
      const safe = 40 + car.speed * ai.gap;
      want = Math.min(want, Math.max(0, ov + (od - safe) * 1.4));
      if (od < 44) want = 0;
      if (ob === P || ob === P.car) ai.honk += dt;
    } else ai.honk = 0;
    if (ai.honk > 1.6) { ai.honk = -3; G.events.push({ type: "honk", x: car.x, y: car.y }); }
    const v = car.vF;
    // smooth pedal work: throttle and brake in proportion to the speed error
    const err = want - v;
    c.t = err > 0 ? clamp(err / 45, 0.08, 1) : err < -14 ? clamp(err / 60, -1, -0.15) : 0.08;
    if (want === 0) c.t = v > 8 ? clamp(-v / 60, -1, -0.35) : 0;
    c.hb = false;
    // stuck = flooring it but crawling (pressed on a wall, an arch over the road, a kerb corner): back off and steer
    // away; stuck again on the same stretch = this way is blocked, so turn round onto the road we came from
    if (want > 40 && c.t > 0.6 && car.speed < 20 && !ai.atLight) {
      ai.stuck += dt;
      if (ai.stuck > 2.4) {
        ai.stuck = 0; ai.rev = 1.1; ai.revSteer = -c.s || 1;
        // pushed into a building (a crash, a tight real-world corner): reversing can't get it out, so it goes back to its
        // road, at the nearer end of the edge it was on, facing along it
        if (W.pointBlocked && W.pointBlocked(car.x, car.y) && W.nodes[ai.from]) {
          const f = W.nodes[ai.from], t2 = W.nodes[ai.to], ex2 = t2.x - f.x, ey2 = t2.y - f.y, l2 = Math.hypot(ex2, ey2) || 1, sd = W.LANE_SIDE || 1, lw = f.lw || 20;
          car.x = f.x + (ex2 / l2) * Math.min(40, l2 / 2) - (ey2 / l2) * sd * lw; car.y = f.y + (ey2 / l2) * Math.min(40, l2 / 2) + (ex2 / l2) * sd * lw; car.a = Math.atan2(ey2, ex2);
          if (car.vx !== undefined) car.vx = car.vy = 0; car.speed = 0; ai.rev = 0;
        }
        ai.stuckN = ai.stuckEdge === ai.to ? (ai.stuckN || 0) + 1 : 1; ai.stuckEdge = ai.to;
        if (ai.stuckN >= 2 && W.nodes[ai.from] && W.nodes[ai.to].nb.includes(ai.from)) { const f = ai.from; ai.from = ai.to; ai.to = f; ai.next = chooseNext(ai.from, ai.to); ai.stuckN = 0; }
      }
    } else ai.stuck = 0;
  };

  // ---------------- police AI ----------------
  G.policeAI = function (car, dt) {
    const ai = car.ai, c = car.ctrl;
    if (car.wrecked) return;
    if (ai.rev > 0) { ai.rev -= dt; c.t = -1; c.s = ai.revSteer; c.hb = false; return; }
    // out of sight, cruisers head for where you were last seen and search around it (js/police.js)
    const sp = G.police && G.police.searchPoint(car);
    const tgt = sp || P.car || P, tvx = sp ? 0 : P.car ? P.car.vx : P.vx, tvy = sp ? 0 : P.car ? P.car.vy : P.vy;
    let ax = tgt.x + tvx * 0.45, ay = tgt.y + tvy * 0.45;
    const d = dist(car.x, car.y, tgt.x, tgt.y);
    if (d > 520) {
      ai.repath -= dt;
      if (ai.repath <= 0 || !ai.path || !ai.path.length) { ai.repath = 1.5; ai.path = W.nodePath(W.nearestNode(car.x, car.y).id, W.nearestNode(tgt.x, tgt.y).id); }
      while (ai.path.length > 1 && dist(car.x, car.y, W.nodes[ai.path[0]].x, W.nodes[ai.path[0]].y) < 90) ai.path.shift();
      const n = W.nodes[ai.path[0]]; ax = n.x; ay = n.y;
    }
    const want = Math.atan2(ay - car.y, ax - car.x), diff = angDiff(car.a, want);
    let steer = diff * 2.6;
    const probe = (ang, len) => !!W.pointBlocked(car.x + Math.cos(car.a + ang) * len, car.y + Math.sin(car.a + ang) * len, 4);
    if (probe(0, 55)) steer += probe(-0.6, 60) ? 1.2 : -1.2;
    else { if (probe(-0.5, 50)) steer += 0.7; if (probe(0.5, 50)) steer -= 0.7; }
    c.s = clamp(steer, -1, 1);
    c.t = 1; c.hb = false; c.boost = d > 700;
    if (Math.abs(diff) > 1.25 && car.speed > 230) { c.t = -0.6; c.hb = car.speed > 280; }
    if (d < 85 && (P.car ? P.car.speed : 0) < 60) c.t = car.vF > 40 ? -1 : 0.2;
    if (car.speed < 6 && d > 90) { ai.stuck += dt; if (ai.stuck > 1.6) { ai.stuck = 0; ai.rev = 1; ai.revSteer = diff > 0 ? -1 : 1; } } else ai.stuck = 0;
  };

  // ---------------- racers ----------------
  G.racerAI = function (car, dt) {
    const ai = car.ai, c = car.ctrl;
    if (car.wrecked || ai.done) { c.t = car.vF > 5 ? -1 : 0; c.s = 0; return; }
    if (ai.rev > 0) { ai.rev -= dt; c.t = -1; c.s = ai.revSteer; return; }
    const cps = ai.cps, cp = cps[ai.idx];
    if (dist(car.x, car.y, cp.x, cp.y) < 100) { ai.idx++; if (ai.idx >= cps.length) { ai.done = true; G.events.push({ type: "racerFinish", car }); return; } }
    const nxt = cps[Math.min(ai.idx + 1, cps.length - 1)];
    const cur = cps[ai.idx];
    const dcur = dist(car.x, car.y, cur.x, cur.y);
    const ax = dcur < 160 ? lerp(cur.x, nxt.x, 0.35) : cur.x + ai.lane * 0, ay = dcur < 160 ? lerp(cur.y, nxt.y, 0.35) : cur.y;
    const diff = angDiff(car.a, Math.atan2(ay - car.y, ax - car.x));
    let steer = diff * 2.8;
    if (W.pointBlocked(car.x + Math.cos(car.a) * 55, car.y + Math.sin(car.a) * 55, 4)) steer += diff > 0 ? 0.8 : -0.8;
    c.s = clamp(steer, -1, 1);
    const turnAng = Math.abs(angDiff(Math.atan2(cur.y - car.y, cur.x - car.x), Math.atan2(nxt.y - cur.y, nxt.x - cur.x)));
    const want = dcur < 260 && turnAng > 0.8 ? 250 * ai.skill : 999;
    c.t = car.vF > want ? -0.8 : 1; c.boost = false; c.hb = Math.abs(diff) > 1.0 && car.speed > 260;
    if (car.speed < 8 && ai.started) { ai.stuck += dt; if (ai.stuck > 1.5) { ai.stuck = 0; ai.rev = 0.9; ai.revSteer = diff > 0 ? -1 : 1; } } else ai.stuck = 0;
  };

  // ---------------- wanted system ----------------
  G.crime = function (stars, reason, cap = 5) {
    if (G.state.noCops) return;
    const before = WANT.stars;
    WANT.stars = clamp(Math.max(WANT.stars, Math.min(cap, WANT.stars + stars)), 0, 5);
    WANT.cool = 0; WANT.reason = reason; WANT.lastCrime = G.time;
    if (WANT.stars > before) { G.ui.toast(`★ WANTED: ${reason}`, "#ff4d6d"); G.audio.sfx("alert"); }
  };
  G.clearWanted = function () {
    WANT.stars = 0; WANT.cool = 0; WANT.bust = 0;
    for (const c of G.cars) if (c.driver === "police") { c.siren = false; G.initTrafficAI(c, W.nearestNode(c.x, c.y).id, pick(W.nearestNode(c.x, c.y).nb)); c.copLeaving = true; }
    G.heli = null;
  };
  G.updateWanted = function (dt) {
    const tgt = P.car || P;
    let near = Infinity, cops = 0;
    for (const c of G.cars) if (c.driver === "police" && !c.wrecked) { cops++; near = Math.min(near, dist(c.x, c.y, tgt.x, tgt.y)); }
    if (WANT.stars === 0) { WANT.bust = 0; return; }
    const heliSee = G.heli && dist(G.heli.x, G.heli.y, tgt.x, tgt.y) < 420;
    WANT.seen = near < 620 || heliSee;
    if (!WANT.seen) { WANT.cool += dt * (G.property ? G.property.copMul() : 1); if (WANT.cool > 7 + WANT.stars * 2.2) { WANT.stars--; WANT.cool = 0; if (WANT.stars === 0) { WANT.evadedAt = G.time; G.clearWanted(); G.ui.toast("You lost the cops", "#19f5a0"); G.events.push({ type: "evaded" }); } } }
    else WANT.cool = 0;
    const slow = P.car ? P.car.speed < 40 : true;
    if (near < (P.car ? 78 : 66) && slow) { WANT.bust += dt; if (WANT.bust > 2.2) G.busted(); }
    else WANT.bust = Math.max(0, WANT.bust - dt * 0.7);
    // helicopter
    if (WANT.stars >= 3 && !G.heli) G.heli = { x: tgt.x + 900, y: tgt.y - 700, a: 0, rot: 0 };
    if (G.heli) {
      const h = G.heli, ox = Math.cos(G.time * 0.4) * 140, oy = Math.sin(G.time * 0.4) * 140;
      const dx = tgt.x + ox - h.x, dy = tgt.y + oy - h.y, d = Math.hypot(dx, dy) || 1;
      const sp = Math.min(330, d * 1.5);
      h.x += (dx / d) * sp * dt; h.y += (dy / d) * sp * dt; h.a = Math.atan2(dy, dx); h.rot += dt * 30;
    }
  };

  // ---------------- spawning ----------------
  G.copTarget = () => [0, 1, 2, 3, 5, 6][WANT.stars];
  G.manageSpawns = function () {
    if (G.UK && !(G.ukWorld && G.ukWorld.hasRoads())) return; // real UK map: wait for its road graph (js/ukworld.js)
    const tgt = P.car || P;
    // despawn far stuff
    for (const c of G.cars) {
      if (c === P.car || c.keep) continue;
      const d = dist(c.x, c.y, tgt.x, tgt.y);
      if (d > 2000 || (c.copLeaving && d > 1100) || (c.wrecked && c.wreckT > 25 && d > 900)) c.remove = true;
    }
    for (const p of G.peds) if (dist(p.x, p.y, tgt.x, tgt.y) > 1700) p.remove = true;
    G.cars = G.cars.filter((c) => !c.remove);
    G.peds = G.peds.filter((p) => !p.remove);
    // traffic
    const traffic = G.cars.filter((c) => c.driver === "ai").length;
    if (traffic < G.settings.traffic && Math.random() < 0.5) {
      const lp = W.randomLanePoint(tgt.x, tgt.y, 800, 1500);
      if (lp && !G.cars.some((c) => dist(c.x, c.y, lp.x, lp.y) < 80)) {
        const car = new G.Car(pick(G.TRAFFIC_MIX), lp.x, lp.y, lp.a);
        G.initTrafficAI(car, lp.from, lp.to);
        car.vx = Math.cos(lp.a) * 120; car.vy = Math.sin(lp.a) * 120;
        G.cars.push(car);
      }
    }
    // police
    const cops = G.cars.filter((c) => c.driver === "police").length;
    if (cops < G.copTarget() && Math.random() < 0.08) {
      const lp = W.randomLanePoint(tgt.x, tgt.y, 750, 1250);
      if (lp) {
        const car = new G.Car("police", lp.x, lp.y, lp.a);
        car.driver = "police"; car.siren = true; car.ai = { stuck: 0, rev: 0, repath: 0, path: null };
        G.cars.push(car);
      }
    }
    // pedestrians: on the real UK map, on the pavements of real streets (closer in while the streets are still empty)
    if (G.UK) {
      if (G.peds.length < G.settings.peds) { const e = W.pavementIn(tgt.x, tgt.y, G.peds.length < G.settings.peds / 2 ? 250 : 600, 1500); if (e) G.peds.push(...ukMake(e)); }
      return;
    }
    if (G.peds.length < G.settings.peds) {
      const [pbx, pby] = blockOfPoint(tgt.x, tgt.y);
      const bx = pbx + randi(-2, 2), by = pby + randi(-2, 2);
      if (!isBlock(bx, by)) return;
      const p = makePed(bx, by, rand(4 * 9 * T));
      const [x, y] = ringPos(p); p.x = x; p.y = y;
      const d = dist(x, y, tgt.x, tgt.y);
      if (d > 600 && d < 1500) { p.a = ringPos(p)[2] + (p.dir < 0 ? Math.PI : 0); G.peds.push(p); const q = addCompanion(p); if (q) { q.a = p.a; G.peds.push(q); } }
    }
  };
  G.populateInitial = function () {
    if (G.UK) return;
    const tgt = P.car || P;
    for (let i = 0; i < 60; i++) {
      const [pbx, pby] = blockOfPoint(tgt.x, tgt.y), bx = pbx + randi(-2, 2), by = pby + randi(-2, 2);
      if (!isBlock(bx, by)) continue;
      const p = makePed(bx, by, rand(4 * 9 * T));
      const [x, y] = ringPos(p); p.x = x; p.y = y;
      if (dist(x, y, tgt.x, tgt.y) < 1500 && dist(x, y, tgt.x, tgt.y) > 120) { p.a = ringPos(p)[2] + (p.dir < 0 ? Math.PI : 0); G.peds.push(p); const q = addCompanion(p); if (q) { q.a = p.a; G.peds.push(q); } }
    }
    for (let i = 0; i < 40; i++) {
      const lp = W.randomLanePoint(tgt.x, tgt.y, 250, 1500);
      if (lp && !G.cars.some((c) => dist(c.x, c.y, lp.x, lp.y) < 90)) {
        const car = new G.Car(pick(G.TRAFFIC_MIX), lp.x, lp.y, lp.a);
        G.initTrafficAI(car, lp.from, lp.to); G.cars.push(car);
      }
    }
  };

  // ---------------- player ----------------
  G.enterNearestCar = function () {
    if (P.mode !== "ground") return false;
    let best = null, bd = 90;
    for (const c of G.cars) { const d0 = dist(c.x, c.y, P.x, P.y), reach = c.s.air || c.s.boat ? 85 : 64, d = c.mine && d0 < reach ? d0 - 40 : d0; /* your own car first */ if (d0 < reach && d < bd && !c.wrecked && c.driver !== "racer" && Math.abs((P.z || 0) - c.z) < 14) { best = c; bd = d; } }
    if (!best) return false;
    if (best.driver === "ai") {
      const p = makePed(0, 0, 0); p.x = best.x - Math.sin(best.a) * 26; p.y = best.y + Math.cos(best.a) * 26;
      G.peds.push(p); G.scarePed(p, P.x, P.y, 3); p.state = "fleeAway"; p.bubble = 2;
      G.crime(1, "Carjacking", 2); G.audio.sfx("door");
    } else if (best.driver === "police") { G.crime(2, "Stole a police car"); }
    else if (best.driver === "ems") { G.crime(2, `Stole the ${best.s.name}`); G.ems && G.ems.stolen(best); }
    else G.audio.sfx("door");
    best.driver = "player"; best.siren = false; best.ai = null; best.keep = true; best.copLeaving = false;
    best.manual = !!G.settings.manual && !best.s.pedal; best.gear = 1; best.shiftT = 0;
    P.car = best; G.heroes.reset(); G.events.push({ type: "enterCar", car: best });
    if (best.manual && !G.state.manualTip) { G.state.manualTip = true; G.ui.toast(`Manual gearbox: ${G.controls.label("gearUp")} shift up · ${G.controls.label("gearDn")} shift down · go below 1st for N, then R`, "#ffd60a"); }
    return true;
  };
  G.exitCar = function () {
    const c = P.car; if (!c || (c.speed > 90 && !c.s.air)) return;
    const lx = -Math.sin(c.a), ly = Math.cos(c.a);
    let x = c.x - lx * 30, y = c.y - ly * 30;
    if (W.pointBlocked(x, y, 8)) { x = c.x + lx * 30; y = c.y + ly * 30; }
    if (c.s.boat) { // step ashore: nearest dry, open spot
      let spot = null;
      for (let r = 26; r <= 130 && !spot; r += 12) for (let k = 0; k < 16; k++) { const a = (k / 16) * TAU, px = c.x + Math.cos(a) * r, py = c.y + Math.sin(a) * r; if (!W.waterAt(px, py) && !W.pointBlocked(px, py, 8)) { spot = [px, py]; break; } }
      if (!spot) { G.ui.toast("Steer closer to the shore to get out", "#4cc9f0"); return; }
      [x, y] = spot;
    }
    if (c.s.air) { P.z = c.z; P.vz = 0; if (c.z > W.groundAt(c.x, c.y)[0] + 30) G.ui.toast("Bailing out!", "#ffd60a"); }
    P.x = x; P.y = y; c.driver = null; c.ctrl = { t: 0, s: 0, hb: true, boost: false, lift: 0 }; c.manual = false; c.sim = false; P.car = null; G.heroes.reset(); P.vx = P.vy = 0;
    G.audio.sfx("door"); G.events.push({ type: "exitCar", car: c });
  };
  G.updatePlayer = function (dt) {
    P.hitCd = Math.max(0, P.hitCd - dt);
    if (P.ride) { P.anim = { mode: "sit", speed: 0 }; return; } // passenger in a friend's car: net.js moves us
    if (P.car) {
      const c = P.car, k = c.ctrl;
      if (c.wrecked) { G.exitCarForce(); return; }
      k.t = Input.down("KeyW", "ArrowUp") ? 1 : Input.down("KeyS", "ArrowDown") ? -1 : 0;
      k.s = (Input.down("KeyD", "ArrowRight") ? 1 : 0) - (Input.down("KeyA", "ArrowLeft") ? 1 : 0);
      k.hb = Input.down("Space");
      const T2 = G.touch; // phone tilt steering (gyroscope), analog
      if (T2 && T2.gyro && T2.tilt !== null && !Input.down("KeyA", "ArrowLeft", "KeyD", "ArrowRight")) k.s = T2.tilt;
      c.sim = G.settings.handling !== "arcade" && !c.s.bike && !c.s.boat && !c.s.air;
      if (c.s.air) { // helicopter: W/S pitch forward/back, A/D yaw, Space climb, Shift descend
        k.lift = Input.down("Space") ? 1 : Input.down("ShiftLeft", "ShiftRight") ? -1 : 0; k.hb = false; k.boost = false;
        if (T2 && T2.gyro && T2.pitch !== null && !Input.down("KeyW", "ArrowUp", "KeyS", "ArrowDown")) k.t = T2.pitch;
        P.x = c.x; P.y = c.y; P.a = c.a; P.z = c.z;
        return;
      }
      k.boost = Input.down("ShiftLeft", "ShiftRight") && P.nitro > 0.02 && k.t > 0 && !c.s.pedal;
      c.manual = !!G.settings.manual && !c.s.pedal;
      if (c.manual) {
        const up = Input.hit("A_gearUp"), dn = Input.hit("A_gearDn");
        if (up || dn) {
          const r = c.shift(up ? 1 : -1);
          if (r === true) G.audio.sfx("shift");
          else if (r === "overrev") { G.audio.sfx("fail"); G.ui.toast("Too fast for that gear: it would over-rev", "#ff4d6d"); }
          else if (r === "moving") G.ui.toast("Stop before selecting reverse", "#ff4d6d");
        }
      }
      P.nitro = clamp(P.nitro + (k.boost ? -0.38 : 0.07) * dt, 0, 1);
      P.x = c.x; P.y = c.y; P.a = c.a;
      if (Input.hit("KeyH")) { G.audio.sfx("horn"); for (const p of G.peds) if (dist(p.x, p.y, c.x, c.y) < 160) G.scarePed(p, c.x, c.y); }
      return;
    }
    G.heroes.foot(dt);
  };
  G.exitCarForce = function () {
    const c = P.car; if (!c) return;
    P.x = c.x - Math.sin(c.a) * 34; P.y = c.y + Math.cos(c.a) * 34; c.driver = null; c.manual = false; P.car = null; G.heroes.reset(); P.vx = P.vy = 0;
    P.hp -= 20; G.shake(14);
  };
})();
