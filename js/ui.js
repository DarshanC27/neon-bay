// ---------- UI: HUD, minimap, speedometer, map, phone, shops, dialog, menus ----------
(function () {
  const W = G.world, T = G.TILE, TT = W.TT, P = G.player;
  const U = (G.ui = {});
  const $ = (id) => document.getElementById(id);
  const MS = 1 / 8; // map image scale
  let mapImg, mm, mmc, sp, spc, routePts = [], routeT = 0;

  U.init = function () {
    // pre-render the city map
    mapImg = document.createElement("canvas"); mapImg.width = mapImg.height = W.SIZE * MS;
    const g = mapImg.getContext("2d");
    const COL = { [TT.WATER]: "#0b3d5c", [TT.SAND]: "#d9c48f", [TT.GRASS]: "#3b6e37", [TT.ROAD]: "#d8dde6", [TT.WALK]: "#6f7480", [TT.LOT]: "#4a4d54", [TT.PARK]: "#2f8f46", [TT.PLAZA]: "#8f8a83", [TT.PARKING]: "#3a3d44", [TT.DIRT]: "#b08a5c" };
    for (let ty = 0; ty < W.N; ty++) for (let tx = 0; tx < W.N; tx++) { g.fillStyle = COL[W.tiles[ty * W.N + tx]]; g.fillRect(tx * T * MS, ty * T * MS, T * MS + 0.5, T * MS + 0.5); }
    for (const b of W.buildings) { g.fillStyle = b.poi ? b.neon : "#2a2f3d"; g.globalAlpha = b.poi ? 0.9 : 0.85; g.fillRect(b.x * MS, b.y * MS, b.w * MS, b.h * MS); }
    g.globalAlpha = 1;
    for (const d of W.decor) if (d.type === "pond") { g.fillStyle = "#1f6f8b"; g.beginPath(); g.ellipse(d.x * MS, d.y * MS, d.rx * MS, d.ry * MS, 0, 0, TAU); g.fill(); }
    mm = $("minimap"); mmc = mm.getContext("2d");
    sp = $("speedo"); spc = sp.getContext("2d");
    $("mapCanvas").addEventListener("mousedown", mapClick);
    buildPhone();
  };

  // ---------- small text widgets ----------
  U.toast = function (text, color = "#fff") {
    const el = document.createElement("div"); el.className = "toast"; el.style.borderLeftColor = color; el.textContent = ukText(text);
    $("toasts").appendChild(el); setTimeout(() => el.classList.add("out"), 3200); setTimeout(() => el.remove(), 3700);
  };
  U.banner = function (title, sub = "", color = "#19f5a0") {
    title = ukText(title); sub = ukText(sub);
    const b = $("banner"); b.innerHTML = `<div class="bt" style="color:${color};text-shadow:0 0 30px ${color}">${title}</div><div class="bs">${sub}</div>`;
    b.classList.remove("show"); void b.offsetWidth; b.classList.add("show");
  };
  U.bigCount = function (t) { const b = $("bigcount"); b.textContent = t; b.classList.remove("show"); void b.offsetWidth; b.classList.add("show"); };
  U.objective = function (t) { t = ukText(t); const o = $("objective"); if (o.textContent !== t) { o.textContent = t; o.classList.toggle("on", !!t); } };
  let promptText = null;
  U.prompt = function (t) { t = ukText(t || ""); if (t === promptText) return; promptText = t; const p = $("prompt"); if (t) { p.textContent = t; p.classList.add("on"); } else p.classList.remove("on"); };
  U.radio = function (name) { const r = $("radio"); r.textContent = name; r.classList.remove("show"); void r.offsetWidth; r.classList.add("show"); };
  let lastDistrict = "";

  // ---------- dialog ----------
  let dlg = null;
  const PORTRAIT = { Vince: "🕴️", Kai: "😎", Marlo: "🦹" };
  U.dialog = function (lines, done) {
    dlg = { lines: lines.map(([who, text]) => [who, ukText(text)]), i: 0, ch: 0, done }; G.state.mode = "dialog";
    $("dialog").classList.add("on"); renderDlg();
  };
  function renderDlg() {
    const [who, text] = dlg.lines[dlg.i];
    $("dlgWho").textContent = who; $("dlgFace").textContent = PORTRAIT[who] || "🙂";
    $("dlgText").textContent = text.slice(0, Math.floor(dlg.ch));
    if (G.settings.voices && dlg.ch === 0 && window.speechSynthesis) {
      speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text);
      u.pitch = who === "Kai" ? 1.1 : who === "Marlo" ? 0.7 : 0.85; u.rate = 1.05; speechSynthesis.speak(u);
    }
  }
  U.updateDialog = function (dt) {
    if (!dlg) return;
    const text = dlg.lines[dlg.i][1];
    if (dlg.ch === 0) renderDlg();
    dlg.ch = Math.min(text.length, dlg.ch + dt * 55); $("dlgText").textContent = text.slice(0, Math.floor(dlg.ch));
    if (Input.hit("KeyE", "Space", "Enter") || Input.mouse.clicked) {
      if (dlg.ch < text.length) dlg.ch = text.length;
      else { dlg.i++; dlg.ch = 0; G.audio.sfx("click"); if (dlg.i >= dlg.lines.length) { const d = dlg.done; dlg = null; $("dialog").classList.remove("on"); G.state.mode = "play"; if (window.speechSynthesis) speechSynthesis.cancel(); d && d(); } }
    }
  };

  // ---------- HUD ----------
  let shownMoney = 0, mapT = 0, speedoKey = "", speedoT = -1;
  // The HUD is plain DOM: writing a value that has not changed still costs style and layout work every frame,
  // so each field is only written when its text / style really changes.
  const hudLast = {};
  const setText = (id, v) => { if (hudLast[id] !== v) { hudLast[id] = v; $(id).textContent = v; } };
  const setHtml = (id, v) => { if (hudLast[id] !== v) { hudLast[id] = v; $(id).innerHTML = v; } };
  const setStyle = (id, prop, v) => { const k = id + "." + prop; if (hudLast[k] !== v) { hudLast[k] = v; $(id).style[prop] = v; } };
  const setClass = (id, cls, on) => { const k = id + "#" + cls; if (hudLast[k] !== on) { hudLast[k] = on; $(id).classList.toggle(cls, on); } };
  // ---------- accessibility: colour-blind HUD palettes, HUD text size, reduced flashing ----------
  // Settings live in G.settings (saved with the game); applied whenever they change, including after a save loads.
  let accessKey = "";
  U.applyAccess = function () {
    const S = G.settings, key = `${S.cb || "off"}|${S.uiScale || 1}|${!!S.calm}`; if (key === accessKey) return; accessKey = key;
    const root = document.documentElement, pal = { off: null, deut: ["#3fa9f5", "#ff9f1c", "#8ecbff"], trit: ["#19c3c3", "#ff4d6d", "#9ff0f0"] }[S.cb || "off"];
    if (pal) { root.style.setProperty("--ok", pal[0]); root.style.setProperty("--bad", pal[1]); root.style.setProperty("--money", pal[2]); }
    else ["--ok", "--bad", "--money"].forEach((v) => root.style.removeProperty(v));
    root.style.setProperty("--hudz", S.uiScale || 1);
    root.classList.toggle("calm", !!S.calm);
  };
  U.update = function (dt) {
    const s = G.state;
    U.applyAccess();
    shownMoney += (s.money - shownMoney) * Math.min(1, dt * 6);
    if (Math.abs(s.money - shownMoney) < 1) shownMoney = s.money;
    setText("money", fmtMoney(shownMoney));
    const hh = Math.floor(s.hour), mi = Math.floor((s.hour % 1) * 60);
    setText("clock", `${String(hh).padStart(2, "0")}:${String(mi).padStart(2, "0")}`);
    setText("weather", G.weather.rain > 0.3 ? "🌧️" : s.hour > 20 || s.hour < 5.5 ? "🌙" : s.hour > 17.5 ? "🌇" : "☀️");
    const st = G.wanted.stars, blink = !G.wanted.seen && st > 0 && Math.floor(G.time * 4) % 2;
    setHtml("stars", [0, 1, 2, 3, 4].map((i) => `<span class="${i < st ? (blink ? "blink" : "on") : ""}">★</span>`).join(""));
    const d = W.districtAt(P.x, P.y);
    if (d !== lastDistrict) { lastDistrict = d; const el = $("district"); el.textContent = W.DISTRICT_NAMES[d] || d; el.classList.remove("show"); void el.offsetWidth; el.classList.add("show"); }
    setStyle("hpbar", "width", Math.round((P.car ? (P.car.hp / P.car.s.hp) * 100 : P.hp) * 2) / 2 + "%");
    setStyle("hpbar", "background", P.car ? "#22d3ee" : "var(--ok)");
    setStyle("nitrobar", "width", Math.round(P.nitro * 200) / 2 + "%");
    setText("hplabel", P.car ? "CAR" : "HP");
    const m = G.missions.active;
    setText("timer", m && m.timer != null && m.kind !== "race" ? `⏱ ${Math.max(0, Math.ceil(m.timer))}s` : "");
    setClass("timer", "urgent", !!(m && m.timer != null && m.timer < 15));
    if (!m && !G.state.objectiveHold) { // nothing running: say what to do next (London), instead of an empty screen
      const g = G.UK && G.missions.guide && G.missions.guide();
      if (!g) U.objective("");
      else { const wp = G.state.waypoint; if (wp && wp.auto && (wp.x !== g.x || wp.y !== g.y)) { G.state.waypoint = { x: g.x, y: g.y, auto: true }; routeT = 0; } // the GPS stays on the next goal
        const d = Math.hypot(P.x - g.x, P.y - g.y);
        U.objective(d < 70 * 6 ? `★ ${g.name}: walk into the marker and press E to start` : P.car ? `★ Next: ${g.name}. Follow the purple route (${U.fmtDist(d)})` : `★ Next: ${g.name} (${U.fmtDist(d)}). Get in a car with F, then follow the purple route`); }
    }
    mapT -= dt; if (mapT <= 0) { mapT = 1 / 31; drawMinimap(Math.max(dt, 1 / 31)); } // the minimap repaints at ~30 Hz
    drawSpeedo();
    U.updateDialog(dt);
  };

  // ---------- real UK map (?world=uk): drawn from the live road graph (W.nodes) and building walls ----------
  // The UK is far bigger than any picture, so a 12k-unit square around the player is painted and repainted when the
  // player nears its edge, the world recentres, or more of the road graph has loaded.
  const UKM = { img: null, x0: 0, y0: 0, span: 12288, key: "", t: -9 };
  const ROADCOL = ["#5a5f69", "#5a5f69", "#6b707a", "#8a8f99", "#a9adb5", "#c9b98a", "#d9b56a", "#e3a55a", "#e98f4e"]; // by OSM rank: minor grey to motorway orange
  const ukKey = () => { const n = W.nodes; return n && n.length ? n.length + ":" + Math.round(n[0].x) + ":" + Math.round(n[0].y) : ""; };
  function ukEdges(x0, y0, x1, y1, each) { // every road edge with an end inside the box
    const N = W.nodes; if (!N) return;
    for (const n of N) { if (!n.nb) continue; for (const id of n.nb) { if (id < n.id) continue; const m = N[id]; if (!m) continue;
      if ((n.x < x0 && m.x < x0) || (n.x > x1 && m.x > x1) || (n.y < y0 && m.y < y0) || (n.y > y1 && m.y > y1)) continue;
      each(n, m, Math.max(n.rank || 0, m.rank || 0)); } }
  }
  function ukPaint(g, x0, y0, sc, w, h, walls) {
    g.fillStyle = "#1b1f26"; g.fillRect(0, 0, w, h);
    const x1 = x0 + w / sc, y1 = y0 + h / sc;
    if (walls && W.query) { // building outlines, filled darker grey blocks read like the city map in big open-world games
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2; g.beginPath();
      for (const q of W.query(cx, cy, Math.max(x1 - x0, y1 - y0) / 2)) { g.moveTo((q.x0 - x0) * sc, (q.y0 - y0) * sc); g.lineTo((q.x1 - x0) * sc, (q.y1 - y0) * sc); }
      g.strokeStyle = "#3d4450"; g.lineWidth = 1; g.stroke();
    }
    const byRank = []; ukEdges(x0, y0, x1, y1, (a, b, r) => (byRank[r] = byRank[r] || []).push(a, b));
    g.lineCap = "round"; g.lineJoin = "round";
    for (let r = 0; r < byRank.length; r++) { const L = byRank[r]; if (!L) continue;
      g.beginPath(); for (let i = 0; i < L.length; i += 2) { g.moveTo((L[i].x - x0) * sc, (L[i].y - y0) * sc); g.lineTo((L[i + 1].x - x0) * sc, (L[i + 1].y - y0) * sc); }
      g.strokeStyle = ROADCOL[Math.min(r, ROADCOL.length - 1)]; g.lineWidth = Math.max(1, (walls ? 1.6 + r * 0.75 : 0.5 + r * 0.35) * sc * 8); g.stroke(); }
  }
  function ukPaintJob(x0, y0, key) {
    const gen = (function* () {
      if (!UKM.back) { UKM.back = document.createElement("canvas"); UKM.back.width = UKM.back.height = UKM.img.width; }
      const g = UKM.back.getContext("2d"), N = 4, px = UKM.back.width / N, wu = UKM.span / N;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        g.save(); g.translate(i * px, j * px); g.beginPath(); g.rect(0, 0, px, px); g.clip();
        ukPaint(g, x0 + i * wu, y0 + j * wu, MS, px, px, true); g.restore(); yield;
      }
      [UKM.img, UKM.back] = [UKM.back, UKM.img]; UKM.x0 = x0; UKM.y0 = y0; UKM.key = key; UKM.t = G.time;
    })();
    return { gen, key };
  }
  function ukMapFor(x, y) {
    const half = UKM.span / 2, edge = 3000, N0 = W.nodes && W.nodes[0];
    // a recentre moves every node by the same step: move the picture with them (no repaint, and no 3 km jump meanwhile)
    if (N0 && UKM.img && UKM.n0 && W.nodes.length === UKM.n0.len && (N0.x !== UKM.n0.x || N0.y !== UKM.n0.y)) {
      const dx = N0.x - UKM.n0.x, dy = N0.y - UKM.n0.y; UKM.x0 += dx; UKM.y0 += dy; UKM.key = ukKey(); if (UKM.job) UKM.job = null;
    }
    const k = ukKey();
    if (N0) UKM.n0 = { x: N0.x, y: N0.y, len: W.nodes.length };
    const stale = !UKM.img || x < UKM.x0 + edge || y < UKM.y0 + edge || x > UKM.x0 + UKM.span - edge || y > UKM.y0 + UKM.span - edge || (k !== UKM.key && G.time - UKM.t > 2);
    if (!stale) return UKM;
    if (!UKM.img) { // the first picture is painted at once (behind loading); later ones a sixteenth per call (below)
      UKM.img = document.createElement("canvas"); UKM.img.width = UKM.img.height = UKM.span * MS;
      UKM.x0 = x - half; UKM.y0 = y - half; UKM.key = k; UKM.t = G.time;
      ukPaint(UKM.img.getContext("2d"), UKM.x0, UKM.y0, MS, UKM.img.width, UKM.img.height, true); return UKM;
    }
    // repaint into a second canvas a strip at a time and swap it in when done: the whole picture at once took ~40 ms
    if (UKM.job && UKM.job.key !== k) UKM.job = null; // the map moved (a recentre) part way through: start again
    if (!UKM.job) UKM.job = ukPaintJob(x - half, y - half, k);
    if (UKM.job.gen.next().done) UKM.job = null;
    return UKM;
  }
  // distance text: the real UK map is true scale (6 game units = 1 m); the grid city has always shown units as metres
  U.fmtDist = (d) => { const m = G.UK ? d / 6 : d; return m >= 1000 ? (m / 1000).toFixed(1) + " km" : Math.round(m / 10) * 10 + " m"; };
  U.onMap = (t) => onMap(t);
  U.ukMapInfo = () => ({ x0: UKM.x0, y0: UKM.y0, key: UKM.key, painted: !!UKM.img });

  // ---------- GPS ----------
  // UK mode: only markers placed on the real map (flagged uk: true by stages 3 and 5) and the player's own waypoint;
  // the grid city's missions, races and shops have no meaning on real streets until they are re-anchored
  const onMap = (t) => !!t && (!G.UK || t.uk || t === G.state.waypoint);
  function gpsTarget() {
    const m = G.missions.active;
    if (m) { const mk = G.missions.markers().find((k) => k.main); if (mk && onMap(mk)) return mk; }
    return onMap(G.state.waypoint) ? G.state.waypoint : null;
  }
  function drawMinimap(dt) {
    if (G.UK && mm.style.display === "none") { mm.style.display = ""; const gd = $("gpsdist"); if (gd) gd.style.display = ""; } // stage 1 hid them until this map existed
    const S = mm.width, R = S / 2, scale = 0.13, tgt = gpsTarget();
    routeT -= dt;
    if (tgt && routeT <= 0) { routeT = 0.5; routePts = W.route(P.x, P.y, tgt.x, tgt.y); }
    if (!tgt) routePts = [];
    const rot = -(G.cam3 ? G.cam3.yaw : P.a) - Math.PI / 2;
    mmc.setTransform(1, 0, 0, 1, 0, 0); mmc.clearRect(0, 0, S, S);
    mmc.save(); mmc.beginPath(); mmc.arc(R, R, R - 4, 0, TAU); mmc.clip();
    mmc.fillStyle = "#0b3d5c"; mmc.fillRect(0, 0, S, S);
    mmc.translate(R, R); mmc.rotate(rot); mmc.scale(scale / MS, scale / MS);
    if (G.UK) { const M = ukMapFor(P.x, P.y); mmc.translate(-(P.x - M.x0) * MS, -(P.y - M.y0) * MS); mmc.drawImage(M.img, 0, 0); }
    else { mmc.translate(-P.x * MS, -P.y * MS); mmc.drawImage(mapImg, 0, 0); }
    mmc.setTransform(1, 0, 0, 1, 0, 0);
    const toMM = (x, y) => { const dx = (x - P.x) * scale, dy = (y - P.y) * scale, c = Math.cos(rot), s = Math.sin(rot); return [R + dx * c - dy * s, R + dx * s + dy * c]; };
    if (routePts.length > 1) {
      mmc.lineJoin = "round"; mmc.beginPath(); routePts.forEach((p, i) => { const [x, y] = toMM(p.x, p.y); i ? mmc.lineTo(x, y) : mmc.moveTo(x, y); });
      mmc.strokeStyle = "rgba(199,125,255,0.3)"; mmc.lineWidth = 11; mmc.stroke(); // soft glow: a wider, fainter stroke underneath (a canvas blur is far slower)
      mmc.strokeStyle = "#c77dff"; mmc.lineWidth = 5; mmc.stroke();
    }
    for (const c of G.cars) if (c.driver === "police" && !c.wrecked) { const [x, y] = toMM(c.x, c.y); mmc.fillStyle = Math.floor(G.time * 6) % 2 ? "#ff2040" : "#2080ff"; mmc.beginPath(); mmc.arc(x, y, 4.5, 0, TAU); mmc.fill(); }
    for (const e of G.gang || []) if (e.state !== "down") { const [x, y] = toMM(e.x, e.y); mmc.fillStyle = "#3a86ff"; mmc.strokeStyle = "#fff"; mmc.lineWidth = 1; mmc.beginPath(); mmc.arc(x, y, 3.5, 0, TAU); mmc.fill(); mmc.stroke(); }
    for (const c of G.cars) if (c.driver === "racer") { const [x, y] = toMM(c.x, c.y); mmc.fillStyle = "#ffd60a"; mmc.beginPath(); mmc.arc(x, y, 4, 0, TAU); mmc.fill(); }
    mmc.restore();
    // blips (clamped to edge)
    // Decluttered blips. Important ones (mission target, waypoint) always show and stick to the rim when far away.
    // Shops and job markers only show when they are actually inside the minimap ("smart"), and a blip that would overlap
    // one already drawn is skipped, so the rim never turns into a wall of icons.
    const mode = G.settings.mmIcons || "smart", drawn = [];
    const blip = (x, y, icon, color, big, pin) => {
      let [bx, by] = toMM(x, y); const dx = bx - R, dy = by - R, d = Math.hypot(dx, dy), lim = R - 14;
      if (d > lim) { if (!pin && mode !== "all") return; bx = R + (dx / d) * lim; by = R + (dy / d) * lim; }
      if (!big) for (let i = 0; i < drawn.length; i += 2) if (Math.abs(drawn[i] - bx) < 15 && Math.abs(drawn[i + 1] - by) < 15) return;
      drawn.push(bx, by);
      mmc.fillStyle = "rgba(0,0,0,0.6)"; mmc.beginPath(); mmc.arc(bx, by, big ? 11 : 9, 0, TAU); mmc.fill();
      mmc.strokeStyle = color; mmc.lineWidth = 2; mmc.stroke();
      mmc.font = `${big ? 12 : 10}px 'Segoe UI Emoji', sans-serif`; mmc.textAlign = "center"; mmc.textBaseline = "middle"; mmc.fillStyle = color; mmc.fillText(icon, bx, by + 1);
    };
    // the important blips go first so they claim their spot before the optional ones
    const mk = G.missions.markers();
    for (const k of mk) if (!k.dim && onMap(k) && (k.main || k.urgent)) blip(k.x, k.y, k.icon, k.color, true, true);
    if (G.state.waypoint && !G.missions.active) blip(G.state.waypoint.x, G.state.waypoint.y, "📍", "#c77dff", true, true);
    // in free roam the next campaign mission is the one thing worth pinning to the rim
    const nxt = !G.missions.active && G.campaign && G.campaign.available()[0];
    if (nxt && onMap(nxt)) blip(nxt.x, nxt.y, nxt.icon, nxt.color, true, true);
    if (mode !== "mission") {
      for (const k of mk) if (!k.dim && onMap(k) && !k.main && !k.urgent && !(nxt && k.x === nxt.x && k.y === nxt.y)) blip(k.x, k.y, k.icon, k.color, false, false);
      for (const k of G.missions.shops()) if (onMap(k)) blip(k.x, k.y, k.icon, k.color, false, false);
    }
    if (G.net) G.net.drawMinimap(mmc, toMM, R);
    // player arrow
    mmc.save(); mmc.translate(R, R); mmc.rotate((P.car ? P.car.a : P.a) + rot);
    mmc.beginPath(); mmc.moveTo(10, 0); mmc.lineTo(-7, 7); mmc.lineTo(-3, 0); mmc.lineTo(-7, -7); mmc.closePath();
    mmc.strokeStyle = "rgba(255,255,255,0.35)"; mmc.lineWidth = 5; mmc.lineJoin = "round"; mmc.stroke(); mmc.fillStyle = "#fff"; mmc.fill(); mmc.restore();
    // north marker
    const [nx, ny] = (() => { const c = Math.cos(rot), s = Math.sin(rot); return [R + (-(R - 12)) * -s, R + (-(R - 12)) * c]; })();
    mmc.fillStyle = "#ff4d6d"; mmc.font = "bold 12px Bahnschrift"; mmc.textAlign = "center"; mmc.textBaseline = "middle"; mmc.fillText("N", nx, ny);
    mmc.strokeStyle = "rgba(255,255,255,0.35)"; mmc.lineWidth = 3; mmc.beginPath(); mmc.arc(R, R, R - 4, 0, TAU); mmc.stroke();
    setText("gpsdist", tgt ? U.fmtDist(dist(P.x, P.y, tgt.x, tgt.y)) : "");
  }
  function drawSpeedo() {
    const c = P.car; setClass("speedoWrap", "on", !!c);
    if (!c) { speedoKey = ""; speedoT = -1; return; }
    const S = sp.width, R = S / 2, kmh = Math.round(c.speed * 0.6), max = 400;
    // repaint the dial only when something on it changed (speed, gear, revs, shift light)
    const box = c.manual || c.autoBox, key = c.id + "|" + kmh + "|" + (c.s.air ? Math.round(c.z / 6) : box ? c.gear + "|" + Math.round(c.rpm / 60) + "|" + (c.rpm > 6570 ? Math.floor(G.time * 14) % 2 : 0) : (c.vF < -5 ? "R" : Math.floor(Math.abs(c.vF) / 110)));
    if (key === speedoKey || G.time - speedoT < 1 / 31) return; speedoKey = key; speedoT = G.time; // at most ~30 repaints a second
    spc.clearRect(0, 0, S, S);
    const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25, frac = clamp(kmh / max, 0, 1);
    spc.lineCap = "round"; spc.lineWidth = 12;
    spc.strokeStyle = "rgba(255,255,255,0.08)"; spc.beginPath(); spc.arc(R, R, R - 16, a0, a1); spc.stroke();
    const g = spc.createLinearGradient(0, S, S, 0); g.addColorStop(0, "#22d3ee"); g.addColorStop(0.6, "#c77dff"); g.addColorStop(1, "#ff3df2");
    spc.beginPath(); spc.arc(R, R, R - 16, a0, a0 + (a1 - a0) * frac);
    spc.strokeStyle = "rgba(199,125,255,0.22)"; spc.lineWidth = 22; spc.stroke(); spc.strokeStyle = g; spc.lineWidth = 12; spc.stroke(); // glow without a canvas blur
    spc.fillStyle = "rgba(255,255,255,0.5)"; spc.font = "11px Bahnschrift"; spc.textAlign = "center"; spc.textBaseline = "middle";
    for (let v = 0; v <= max; v += 80) { const a = a0 + (a1 - a0) * (v / max); spc.fillText(v, R + Math.cos(a) * (R - 36), R + Math.sin(a) * (R - 36)); }
    spc.fillStyle = "#fff"; spc.font = "bold 44px Bahnschrift"; spc.fillText(kmh, R, R - 4);
    spc.font = "12px Bahnschrift"; spc.fillStyle = "#aab"; spc.fillText("KM/H", R, R + 24);
    if (c.s.air) { // helicopter: altitude above the ground instead of a gear
      const alt = Math.max(0, Math.round((c.z - W.groundAt(c.x, c.y)[0]) / 6));
      spc.font = "bold 18px Bahnschrift"; spc.fillStyle = "#22d3ee"; spc.fillText(`ALT ${alt} m`, R, R + 48);
    } else if (box) { // rev counter ring + shift light + big gear letter (the automatic shows which gear it picked)
      const r01 = clamp((c.rpm - 900) / 6300, 0, 1), b0 = Math.PI * 0.8, b1 = Math.PI * 2.2;
      spc.lineWidth = 5; spc.strokeStyle = "rgba(255,255,255,0.1)"; spc.beginPath(); spc.arc(R, R, R - 30, b0, b1); spc.stroke();
      spc.strokeStyle = r01 > 0.86 ? "#ff3048" : r01 > 0.7 ? "#ffd60a" : "#19f5a0"; spc.beginPath(); spc.arc(R, R, R - 30, b0, b0 + (b1 - b0) * r01); spc.stroke();
      const g = c.gear < 0 ? "R" : c.gear === 0 ? "N" : String(c.gear), flash = r01 > 0.9 && Math.floor(G.time * 14) % 2;
      spc.font = "bold 26px Bahnschrift"; spc.fillStyle = flash ? "#ff3048" : "#ffd60a"; spc.fillText(g, R, R + 50);
      spc.font = "10px Bahnschrift"; spc.fillStyle = "#aab"; spc.fillText(`${(c.rpm / 1000).toFixed(1)}k RPM · ${c.manual ? "M" : "A"}`, R, R + 70);
    } else {
      const gear = c.vF < -5 ? "R" : Math.max(1, Math.min(6, 1 + Math.floor(Math.abs(c.vF) / 110)));
      spc.font = "bold 16px Bahnschrift"; spc.fillStyle = "#ffd60a"; spc.fillText(gear, R, R + 46);
    }
    setText("carname", c.s.name);
  }

  // ---------- full map ----------
  U.toggleMap = function (on = !$("map").classList.contains("on")) {
    $("map").classList.toggle("on", on); G.state.mode = on ? "map" : "play";
    if (on) drawMap();
  };
  let mapView = null;
  function drawMap() {
    const cvs = $("mapCanvas"), Wd = innerWidth, Hd = innerHeight;
    cvs.width = Wd; cvs.height = Hd;
    const g = cvs.getContext("2d"), size = Math.min(Wd, Hd) - 80, ox = (Wd - size) / 2, oy = (Hd - size) / 2 + 10;
    // UK: the loaded part of the real map (a ~4 km square of road graph) around the player; grid city: the whole city
    let bx = 0, by = 0, span = W.SIZE;
    if (G.UK) { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const n of W.nodes || []) { if (n.x < a) a = n.x; if (n.x > c) c = n.x; if (n.y < b) b = n.y; if (n.y > d) d = n.y; }
      span = isFinite(a) ? Math.max(c - a, d - b, 3000) : 12000; bx = isFinite(a) ? (a + c) / 2 - span / 2 : P.x - span / 2; by = isFinite(b) ? (b + d) / 2 - span / 2 : P.y - span / 2; }
    const sc = size / span;
    mapView = { ox, oy, sc, bx, by, span };
    g.fillStyle = "rgba(4,6,14,0.92)"; g.fillRect(0, 0, Wd, Hd);
    if (G.UK) { g.save(); g.translate(ox, oy); g.beginPath(); g.rect(0, 0, size, size); g.clip(); ukPaint(g, bx, by, sc, size, size, false); g.restore(); }
    else g.drawImage(mapImg, ox, oy, size, size);
    const toS = (x, y) => [ox + (x - bx) * sc, oy + (y - by) * sc];
    const tgt = gpsTarget();
    if (tgt) { const pts = W.route(P.x, P.y, tgt.x, tgt.y); g.strokeStyle = "#c77dff"; g.lineWidth = 4; g.beginPath(); pts.forEach((p, i) => { const [x, y] = toS(p.x, p.y); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke(); }
    g.textAlign = "center"; g.textBaseline = "middle";
    const label = (x, y, icon, color, text) => {
      const [sx, sy] = toS(x, y);
      g.fillStyle = "rgba(0,0,0,0.7)"; g.beginPath(); g.arc(sx, sy, 13, 0, TAU); g.fill(); g.strokeStyle = color; g.lineWidth = 2; g.stroke();
      g.font = "14px 'Segoe UI Emoji'"; g.fillStyle = color; g.fillText(icon, sx, sy + 1);
      if (text) { g.font = "bold 12px Bahnschrift"; g.fillStyle = "#fff"; g.fillText(text, sx, sy + 24); }
    };
    for (const k of G.missions.shops()) if (onMap(k)) label(k.x, k.y, k.icon, k.color, k.label.replace(/^E: /, "").split(" (")[0]);
    for (const k of G.missions.markers()) if (!k.dim && onMap(k)) label(k.x, k.y, k.icon, k.color, k.label ? k.label.replace(/^E: /, "").split(" (")[0] : "");
    if (onMap(G.state.waypoint)) label(G.state.waypoint.x, G.state.waypoint.y, "📍", "#c77dff", "Waypoint");
    const got = W.tokens.filter((t) => t.got).length;
    const [px, py] = toS(P.x, P.y);
    g.save(); g.translate(px, py); g.rotate(P.a); g.fillStyle = "#fff"; g.shadowColor = "#fff"; g.shadowBlur = 10; g.beginPath(); g.moveTo(12, 0); g.lineTo(-8, 8); g.lineTo(-4, 0); g.lineTo(-8, -8); g.fill(); g.restore();
    g.textAlign = "center";
    if (!G.UK) for (const c of W.CITIES) { const [x, y] = toS(c.cx, c.y0 - 120); g.font = "bold 18px Bahnschrift"; g.lineWidth = 4; g.strokeStyle = "rgba(0,0,0,0.85)"; g.strokeText(c.name.toUpperCase(), x, y); g.fillStyle = c.color; g.fillText(c.name.toUpperCase(), x, y); }
    g.font = "bold 30px Bahnschrift"; g.fillStyle = "#fff"; g.textAlign = "left"; g.fillText(G.UK ? "LONDON" : "THE BAY REGION", ox, oy - 26);
    g.font = "14px Bahnschrift"; g.fillStyle = "#9aa3c7"; g.textAlign = "right";
    g.fillText(`Left-click: set waypoint · Right-click: clear · M / Esc: close ${G.UK ? "" : ` · Neon tokens: ${got}/25`}`, ox + size, oy - 26);
  }
  function mapClick(e) {
    if (!mapView) return;
    const x = mapView.bx + (e.clientX - mapView.ox) / mapView.sc, y = mapView.by + (e.clientY - mapView.oy) / mapView.sc;
    if (e.button === 2) G.state.waypoint = null;
    else if (x > mapView.bx && y > mapView.by && x < mapView.bx + mapView.span && y < mapView.by + mapView.span) { G.state.waypoint = { x, y }; G.audio.sfx("click"); }
    routeT = 0; drawMap();
  }

  // ---------- list menus (phone screens + shops) ----------
  let menu = null;
  function openMenu(el, title, items, onBack) {
    menu = { el, items, sel: 0, onBack };
    el.querySelector(".mtitle").textContent = title;
    renderMenu();
  }
  function renderMenu() {
    const box = menu.el.querySelector(".mlist");
    box.innerHTML = "";
    menu.items.forEach((it, i) => {
      const d = document.createElement("div"); d.className = "mitem" + (i === menu.sel ? " sel" : "") + (it.disabled ? " dis" : "");
      d.innerHTML = `<span>${it.label}</span><span class="mr">${it.right || ""}</span>`;
      d.onmouseenter = () => { menu.sel = i; renderMenu(); };
      d.onclick = () => { menu.sel = i; activate(); };
      box.appendChild(d);
    });
  }
  function activate() { const it = menu.items[menu.sel]; if (!it || it.disabled) { G.audio.sfx("fail"); return; } G.audio.sfx("click"); it.act && it.act(); }
  U.updateMenu = function () {
    if (!menu) return;
    if (Input.hit("ArrowDown", "KeyS")) { menu.sel = (menu.sel + 1) % menu.items.length; renderMenu(); G.audio.sfx("click"); }
    if (Input.hit("ArrowUp", "KeyW")) { menu.sel = (menu.sel - 1 + menu.items.length) % menu.items.length; renderMenu(); G.audio.sfx("click"); }
    if (Input.hit("Enter", "KeyE", "Space")) activate();
    if (Input.hit("Backspace", "Escape")) menu.onBack && menu.onBack();
  };

  // ---------- phone ----------
  function buildPhone() {
    const apps = [
      ["🚕", "RideBay", () => phoneRide()], ["📦", "Courier", () => { setWP(W.pois.depot); }], ["🏁", "Races", () => phoneRaces()],
      ["🎯", "Missions", () => G.campaign.phone()], ["🏢", "Empire", () => G.property.phone()], ["🦸", "Agents", () => { U.togglePhone(false); G.agents.openSelect(); }], ["🏆", "Progress", () => G.finale.phone()], ["★", "Story", () => phoneStory()], ["🚗", "Garage", () => phoneGarage()], ["📊", "Stats", () => phoneStats()],
      ["💾", "Save", () => { G.save(); U.toast("Game saved", "#19f5a0"); }], ["⚙️", "Settings", () => phoneSettings()], ["❓", "Controls", () => U.showHelp(true)], ["📰", "News", () => G.director.phone()], ["💬", "Contacts", () => G.contacts.phone()],
    ];
    const grid = $("phoneApps");
    apps.forEach(([ic, name, fn], i) => {
      const d = document.createElement("div"); d.className = "app"; d.innerHTML = `<div class="ai">${ic}</div><div>${name}</div>`;
      d.onclick = () => { G.audio.sfx("click"); fn(); }; grid.appendChild(d);
    });
    U.phoneApps = apps;
    U.phoneMenu = (t, items) => phoneMenu(ukText(t), items.map((it) => (G.UK && typeof it.label === "string" ? Object.assign({}, it, { label: ukText(it.label) }) : it)));
  }
  let phoneSel = 0;
  U.togglePhone = function (on = !$("phone").classList.contains("on")) {
    $("phone").classList.toggle("on", on); G.state.mode = on ? "phone" : "play";
    phoneHome(); G.audio.sfx("whoosh");
  };
  function phoneHome() { menu = null; $("phoneHome").style.display = ""; $("phoneMenu").style.display = "none"; highlightApp(); }
  function highlightApp() { [...$("phoneApps").children].forEach((c, i) => { c.classList.toggle("sel", i === phoneSel); if (i === phoneSel) c.scrollIntoView({ block: "nearest" }); }); }
  U.updatePhone = function () {
    if (menu) return U.updateMenu();
    const n = U.phoneApps.length;
    if (Input.hit("ArrowRight", "KeyD")) { phoneSel = (phoneSel + 1) % n; highlightApp(); }
    if (Input.hit("ArrowLeft", "KeyA")) { phoneSel = (phoneSel - 1 + n) % n; highlightApp(); }
    if (Input.hit("ArrowDown", "KeyS")) { phoneSel = (phoneSel + 3) % n; highlightApp(); }
    if (Input.hit("ArrowUp", "KeyW")) { phoneSel = (phoneSel - 3 + n) % n; highlightApp(); }
    if (Input.hit("Enter", "KeyE", "Space")) { G.audio.sfx("click"); U.phoneApps[phoneSel][2](); }
    if (Input.hit("Escape", "Backspace")) U.togglePhone(false);
  };
  function phoneMenu(title, items) { $("phoneHome").style.display = "none"; $("phoneMenu").style.display = ""; openMenu($("phoneMenu"), title, [...items, { label: "← Back", act: phoneHome }], phoneHome); }
  function setWP(p) { G.state.waypoint = { x: p.x, y: p.y }; routeT = 0; U.toast("Waypoint set on your GPS", "#c77dff"); U.togglePhone(false); }
  function phoneRide() {
    const m = G.missions.active;
    if (m && m.kind === "ride") phoneMenu("RideBay", [{ label: `Shift: ${m.fares} fares · ${fmtMoney(m.earned)}`, disabled: true }, { label: "End shift", act: () => { G.missions.active = null; U.toast(`Shift over. Earned ${fmtMoney(m.earned)}`, "#19f5a0"); U.togglePhone(false); } }]);
    else phoneMenu("RideBay", [{ label: "Start driving (needs a car)", act: () => { U.togglePhone(false); G.missions.startRideshare(); } }, { label: `Fares completed: ${G.stats.fares}`, disabled: true }]);
  }
  function phoneRaces() { phoneMenu("Street Races", W.raceRoutes.map((r) => ({ label: `🏁 ${r.name}`, right: fmtMoney(r.reward), act: () => setWP(r.start) }))); }
  function phoneStory() {
    const st = G.missions.STORY, i = G.state.story;
    phoneMenu("Story", [...st.map((s, k) => ({ label: `${k < i ? "✅" : k === i ? "★" : "🔒"} ${s.name}`, right: fmtMoney(s.reward), disabled: k !== i, act: () => setWP(W.pois.velvet) }))]);
  }
  function phoneGarage() {
    const owned = Object.keys(G.state.owned).filter((k) => G.state.owned[k]);
    phoneMenu("My Garage", owned.length ? owned.map((t) => ({ label: `${G.CAR_TYPES[t].name}`, right: "deliver $100", act: () => deliverCar(t) })) : [{ label: "No cars yet. Buy one at Turbo Motors", disabled: true }]);
  }
  // boats are delivered to the nearest marina, a little along the jetty
  const boatSpot = () => { const mr = Object.values(W.marinas).sort((a, b) => dist(a.x, a.y, P.x, P.y) - dist(b.x, b.y, P.x, P.y))[0]; return { x: mr.x + (mr.a === 0 ? 140 : 0), y: mr.y + (mr.a === 0 ? 0 : 140), a: mr.a }; };
  function deliverCar(type) {
    if (G.state.money < 100) return U.toast("Not enough money", "#ff4d6d");
    const lp = type === "boat" ? boatSpot() : W.randomLanePoint(P.x, P.y, 120, 420); if (!lp) return U.toast("No road nearby", "#ff4d6d");
    G.addMoney(-100); const c = new G.Car(type, lp.x, lp.y, lp.a, G.state.colors[type]); c.keep = true; G.cars.push(c);
    G.state.waypoint = { x: lp.x, y: lp.y }; routeT = 0; U.toast(`Your ${c.s.name} has been delivered nearby`, "#22d3ee"); U.togglePhone(false);
  }
  function phoneStats() {
    const s = G.stats, got = W.tokens.filter((t) => t.got).length;
    phoneMenu("Stats", [
      { label: "Money", right: fmtMoney(G.state.money), disabled: true }, { label: "Story progress", right: `${G.state.story}/4`, disabled: true },
      { label: "Jobs completed", right: s.jobs, disabled: true }, { label: "Races won", right: `${s.raceWins}/${s.races}`, disabled: true },
      { label: "Stunts", right: s.stunts, disabled: true }, { label: "Best airtime", right: s.bestAir.toFixed(2) + "s", disabled: true },
      { label: "Neon tokens", right: `${got}/25`, disabled: true }, { label: "Top speed", right: Math.round(s.topSpeed * 0.6) + " km/h", disabled: true },
      { label: "Distance driven", right: (s.distance / 1000).toFixed(1) + " km", disabled: true }, { label: "Times caught", right: s.busted, disabled: true },
    ]);
  }
  function phoneSettings() {
    const S = G.settings;
    const items = () => [
      { label: "Music volume", right: Math.round(G.audio.musicVol * 100) + "%", act: () => { G.audio.setMusic(G.audio.musicVol >= 1 ? 0 : Math.round((G.audio.musicVol + 0.25) * 100) / 100); refresh(); } },
      { label: "Master volume", right: Math.round(G.audio.vol * 100) + "%", act: () => { G.audio.setVolume(G.audio.vol >= 1 ? 0 : Math.round((G.audio.vol + 0.2) * 100) / 100); refresh(); } },
      { label: "Traffic density", right: S.traffic, act: () => { S.traffic = S.traffic >= 45 ? 10 : S.traffic + 10; refresh(); } },
      { label: "Pedestrians", right: S.peds, act: () => { S.peds = S.peds >= 70 ? 10 : S.peds + 15; refresh(); } },
      { label: "Character voices (TTS)", right: S.voices ? "ON" : "OFF", act: () => { S.voices = !S.voices; refresh(); } },
      { label: "Gearbox", right: S.manual ? "MANUAL" : "AUTOMATIC", act: () => { S.manual = !S.manual; if (P.car) { P.car.gear = 1; P.car.shiftT = 0; } refresh(); } },
      { label: "Graphics: bloom + film look", right: S.post === false ? "OFF" : "ON", act: () => { G.render.setPost(S.post === false); refresh(); } },
      { label: "Graphics: adaptive quality", right: S.autoQuality === false ? "OFF" : "AUTO", act: () => { G.render.setQuality(S.autoQuality === false ? "auto" : 0); refresh(); } },
      { label: "Car handling", right: S.handling === "arcade" ? "ARCADE" : "REALISTIC", act: () => { S.handling = S.handling === "arcade" ? "realistic" : "arcade"; refresh(); } },
      { label: "Minimap icons", right: ({ smart: "NEARBY", all: "ALL", mission: "MISSION ONLY" })[S.mmIcons || "smart"], act: () => { S.mmIcons = ({ smart: "all", all: "mission", mission: "smart" })[S.mmIcons || "smart"]; refresh(); } },
      { label: "Random street events", right: S.events === false ? "OFF" : "ON", act: () => { S.events = S.events === false; refresh(); } },
      { label: "Reduce flashing", right: S.calm ? "ON" : "OFF", act: () => { S.calm = !S.calm; G.ui.applyAccess(); refresh(); } },
      { label: "Colour-blind HUD", right: ({ off: "OFF", deut: "RED-GREEN", trit: "BLUE-YELLOW" })[S.cb || "off"], act: () => { S.cb = ({ off: "deut", deut: "trit", trit: "off" })[S.cb || "off"]; G.ui.applyAccess(); refresh(); } },
      { label: "HUD text size", right: Math.round((S.uiScale || 1) * 100) + "%", act: () => { S.uiScale = (S.uiScale || 1) >= 1.3 ? 0.9 : Math.round(((S.uiScale || 1) + 0.1) * 10) / 10; G.ui.applyAccess(); refresh(); } },
      { label: "Graphics preset", right: ({ low: "LOW", med: "MEDIUM", high: "HIGH", ultra: "ULTRA" })[S.preset || "high"], act: () => { G.render.setPreset(({ low: "med", med: "high", high: "ultra", ultra: "low" })[S.preset || "high"]); refresh(); } },
    ];
    const refresh = () => { const sel = menu ? menu.sel : 0; phoneMenu("Settings", items()); menu.sel = sel; renderMenu(); };
    phoneMenu("Settings", items());
  }

  // ---------- shops ----------
  U.customShop = function (title, items) { // generic shop-style menu: items {label,right,disabled,act}; act may return true to keep it open
    const el = $("shop"); el.classList.add("on"); G.state.mode = "shop";
    const close = () => { el.classList.remove("on"); menu = null; G.state.mode = "play"; };
    const wrap = (list) => list.map((it) => Object.assign({}, it, { act: it.act && (() => { const keep = it.act(close, U.customShop); if (!keep) close(); }) }));
    openMenu(el, title, [...wrap(items), { label: "Leave", act: close }], close);
    return close;
  };
  U.shop = function (id) {
    const el = $("shop"); el.classList.add("on"); G.state.mode = "shop";
    const close = () => { el.classList.remove("on"); menu = null; G.state.mode = "play"; };
    const S = G.state, buy = (cost, fn) => () => { if (S.money < cost) { U.toast("Not enough money", "#ff4d6d"); G.audio.sfx("fail"); return; } G.addMoney(-cost); G.audio.sfx("cash"); fn(); };
    let title = "", items = [];
    if (id === "spray") {
      title = "🎨 SPRAY SHACK";
      if (!P.car) items = [{ label: "Bring a car in here first", disabled: true }];
      else {
        const copsNear = G.cars.some((c) => c.driver === "police" && dist(c.x, c.y, P.x, P.y) < 380);
        const cols = [["Neon pink", "#ff3df2"], ["Electric cyan", "#22d3ee"], ["Sunset orange", "#ff7b00"], ["Toxic green", "#7cff4f"], ["Midnight black", "#111111"], ["Pearl white", "#f1faee"], ["Royal purple", "#7b2cbf"], ["Gold", "#d4af37"]];
        items = cols.map(([n, c]) => ({ label: `<span style="color:${c}">■</span> Respray: ${n}`, right: "$250", disabled: copsNear, act: buy(250, () => {
          P.car.color = c; P.car.hp = P.car.s.hp; P.car.dents = []; P.car.crush = null; G.state.colors[P.car.type] = c;
          if (G.wanted.stars) { G.clearWanted(); U.toast("New paint. The cops lost track of you", "#19f5a0"); }
          U.banner("FRESH PAINT", "Repaired and resprayed", c); close();
        }) }));
        if (copsNear) items.unshift({ label: "🚨 Cops are watching! Lose them first.", disabled: true });
      }
    } else if (id === "dealer") {
      title = "🚗 TURBO MOTORS";
      items = ["bicycle", "compact", "hatch", "sedan", "sportbike", "van", "pickup", "suv", "muscle", "boat", "sports", "super", "heli"].map((t) => {
        const c = G.CAR_TYPES[t], own = S.owned[t];
        return { label: `${c.name}  <small>${Math.round(c.max * 0.6)} km/h · grip ${c.grip}</small>`, right: own ? "OWNED" : fmtMoney(c.price), disabled: own, act: buy(c.price, () => {
          S.owned[t] = true; const lp = t === "boat" ? boatSpot() : W.randomLanePoint(P.x, P.y, 80, 380);
          const car = new G.Car(t, lp.x, lp.y, lp.a); car.keep = true; G.cars.push(car);
          S.colors[t] = car.color; U.banner("NEW RIDE", `${c.name} is parked outside. It's also in your garage.`, "#22d3ee"); G.save(); close();
        }) };
      });
    } else if (id === "safehouse") {
      title = "🏠 YOUR CRIB";
      items = [
        { label: "💾 Save game", act: () => { G.save(); U.toast("Game saved", "#19f5a0"); close(); } },
        { label: "😴 Sleep until morning (heal + save)", act: () => { S.hour = 8; P.hp = 100; G.clearWanted(); G.save(); U.banner("GOOD MORNING", "08:00 · Health restored", "#ffd60a"); close(); } },
        { label: "🌙 Sleep until night", act: () => { S.hour = 21; P.hp = 100; G.save(); U.banner("NIGHTFALL", "21:00 · The city lights up", "#c77dff"); close(); } },
        { label: "🚗 Open garage", act: () => { close(); U.togglePhone(true); phoneGarage(); } },
      ];
    } else if (id === "burger") {
      title = "🍔 NEON BITES";
      items = [
        { label: "Neon Burger (+40 HP)", right: "$15", act: buy(15, () => { P.hp = Math.min(100, P.hp + 40); U.toast("Delicious. +40 HP", "#19f5a0"); }) },
        { label: "Mango Smoothie (+20 HP, nitro refill)", right: "$8", act: buy(8, () => { P.hp = Math.min(100, P.hp + 20); P.nitro = 1; U.toast("Refreshing!", "#19f5a0"); }) },
        { label: "Mega Combo (full HP)", right: "$30", act: buy(30, () => { P.hp = 100; U.toast("You feel unstoppable", "#19f5a0"); }) },
      ];
    } else if (id === "hospital") {
      title = "✚ ST. MARIS HOSPITAL";
      items = [{ label: "Full check-up (full HP)", right: "$100", act: buy(100, () => { P.hp = 100; U.toast("Patched up", "#19f5a0"); close(); }) }];
    }
    items.push({ label: "✕ Leave", act: close });
    openMenu(el, title, items, close);
  };

  // ---------- help / title / pause ----------
  U.showHelp = function (on) { $("help").classList.toggle("on", on); if (on) { $("phone").classList.remove("on"); G.state.mode = "help"; } else G.state.mode = G.state.started ? "play" : "title"; };
  U.togglePause = function (on) { $("pause").classList.toggle("on", on); G.state.mode = on ? "pause" : "play"; if (on) $("pauseSave").textContent = "Save game"; };
})();
