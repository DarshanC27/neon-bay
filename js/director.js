// ---------- Director AI and Bay News ----------
// The director watches how intense the game is (wanted level, missions, fights). After a quiet spell in free roam it
// starts a street event near you: a mugging to stop, someone who collapsed and needs first aid, or a crash that brings
// out the emergency services. Events end cleanly when a mission starts.
// Bay News is a headline feed that reacts to what you do (crimes, escapes, arrests, good deeds, weather). Headlines
// slide in at the top of the screen, and Phone -> News keeps the last few.
(function () {
  "use strict";
  const W = G.world, P = G.player;
  const D = (G.director = { quiet: 0, next: 90, event: null, news: [], done: 0 });
  let crewId = 9100;
  const district = (x, y) => (W.DISTRICT_NAMES && W.DISTRICT_NAMES[W.districtAt(x, y)]) || "the Bay";
  const enabled = () => G.settings.events !== false;

  // ---------------- news feed ----------------
  let tickEl = null, tickT = 0, lastNewsAt = -99;
  D.headline = function (text, urgent) {
    text = ukText(text);
    D.news.unshift({ text, hour: G.state.hour });
    if (D.news.length > 12) D.news.pop();
    if (!urgent && G.time - lastNewsAt < 25) return; // the ticker doesn't spam; the phone still keeps everything
    lastNewsAt = G.time;
    if (!tickEl) {
      tickEl = document.createElement("div"); tickEl.id = "newsTicker";
      tickEl.style.cssText = "position:fixed;left:50%;top:14px;transform:translate(-50%,-140%);max-width:min(640px,60vw);padding:6px 14px;background:rgba(5,6,14,.82);border-left:3px solid #ff3df2;border-radius:6px;font:600 14px Bahnschrift,'Segoe UI',sans-serif;color:#fff;z-index:25;pointer-events:none;transition:transform .45s ease;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
      document.body.appendChild(tickEl);
      const st = document.createElement("style"); st.textContent = "body.photo #newsTicker,body.cine #newsTicker{visibility:hidden}"; document.head.appendChild(st);
    }
    tickEl.innerHTML = `<span style="color:#ff3df2;letter-spacing:2px;margin-right:8px">${ukText("BAY NEWS")}</span>`; tickEl.appendChild(document.createTextNode(text));
    tickEl.style.transform = "translate(-50%,0)"; tickT = 8;
  };
  D.phone = function () {
    const items = D.news.length ? D.news.map((n) => ({ label: n.text, right: `${String(Math.floor(n.hour)).padStart(2, "0")}:${String(Math.floor((n.hour % 1) * 60)).padStart(2, "0")}`, act: () => {} }))
      : [{ label: "No news yet. Go make some.", act: () => {} }];
    G.ui.phoneMenu("Bay News", items);
  };
  // watch the game for newsworthy changes
  const seen = { stars: 0, busted: 0, rain: false, fw: false, helped: 0 };
  function watch() {
    const WT = G.wanted, tgt = P.car || P, where = district(tgt.x, tgt.y);
    if (WT.stars > 0 && seen.stars === 0) D.headline(`Police hunt a suspect in ${where} after: ${(WT.reason || "a disturbance").toLowerCase()}`);
    if (WT.stars >= 4 && seen.stars < 4) D.headline(`Roadblocks going up around ${where} as the chase escalates`, true);
    if (WT.stars === 0 && seen.stars > 0 && WT.evadedAt != null && G.time - WT.evadedAt < 1) D.headline(`Suspect gives police the slip near ${where}`);
    if (G.stats.busted > seen.busted) D.headline(`Arrest made in ${where} after a ${seen.stars}-star pursuit`);
    seen.stars = WT.stars; seen.busted = G.stats.busted || 0;
    const rain = G.weather.rain > 0.5; if (rain && !seen.rain) D.headline("Storm rolling over the bay: roads are slick, take it easy"); seen.rain = rain;
    const fw = G.state.hour >= 21 && G.state.hour < 21.2; if (fw && !seen.fw) D.headline("Fireworks over the bay tonight from 21:00. Best view: Sunset Beach"); seen.fw = fw;
    const helped = G.stats.helped || 0; if (helped > seen.helped) D.headline(`Good Samaritan gives first aid to a stranger in ${where}`); seen.helped = helped;
  }

  // ---------------- street events ----------------
  function nearPed(minD, maxD) {
    // anyone calmly on the pavement: walking, waiting or chatting (not fleeing, crossing, hurt or part of a crew)
    const tgt = P.car || P, BUSY = new Set(["down", "flee", "fleeAway", "cross"]);
    const ok = (p, lo, hi) => { if (p.crew || p.injured || p.remove || BUSY.has(p.state)) return false; const d = dist(p.x, p.y, tgt.x, tgt.y); return d > lo && d < hi && !!W.cityAt(p.x, p.y); };
    let pool = G.peds.filter((p) => ok(p, minD, maxD));
    if (!pool.length) pool = G.peds.filter((p) => ok(p, minD * 0.5, maxD * 1.5));
    return pool.length ? pick(pool) : null;
  }
  const STARTS = {
    mugging() {
      const v = nearPed(260, 650); if (!v) return null;
      const crew = crewId++, thugs = [];
      for (let i = 0; i < 2; i++) {
        const a = rand(TAU);
        const e = { x: v.x + Math.cos(a) * 16, y: v.y + Math.sin(a) * 16, z: 0, vx: 0, vy: 0, vz: 0, a: a + Math.PI, hp: 70, state: "idle", t: rand(0, 2), crew, aware: false, cd: rand(0.6, 1.2), windup: 0,
          outfit: { style: "gang", skin: pick(["#f1c27d", "#c68642", "#8d5524", "#e0ac69"]), shirt: "#262630", pants: "#2b2d42", accent: "#ffb703", hair: "#111", bat: i === 0 }, home: { x: v.x, y: v.y }, anim: { mode: "idle" }, director: true };
        G.gang.push(e); thugs.push(e);
      }
      G.scarePed(v, thugs[0].x, thugs[0].y, 5);
      G.ui.toast(`📻 Mugging in progress in ${district(v.x, v.y)}. Stop the thugs!`, "#ffb703");
      return { kind: "mugging", thugs, t: 0, limit: 100, x: v.x, y: v.y };
    },
    collapse() {
      const v = nearPed(220, 600); if (!v) return null;
      v.state = "down"; v.injured = true; v.timer = 70; v.bubble = 2;
      G.ui.toast(`✚ Someone collapsed in ${district(v.x, v.y)}. Reach them before the ambulance does`, "#19f5a0");
      return { kind: "collapse", ped: v, t: 0, limit: 75, x: v.x, y: v.y };
    },
    crash() {
      const tgt = P.car || P;
      const c = G.cars.find((k) => k.driver === "ai" && !k.wrecked && W.cityAt(k.x, k.y) && W.isRoad(k.x, k.y) && dist(k.x, k.y, tgt.x, tgt.y) > 300 && dist(k.x, k.y, tgt.x, tgt.y) < 750);
      if (!c) return null;
      c.damage(c.hp + 5); // wrecks it: the emergency services take it from here
      G.ui.toast(`📻 Crash reported in ${district(c.x, c.y)}. Emergency services are on their way`, "#22d3ee");
      D.headline(`Two-car crash in ${district(c.x, c.y)}: fire, ambulance and tow crews respond`);
      return null; // nothing left for the player to do
    },
  };
  function end(ev, outcome) {
    D.event = null; D.quiet = 0;
    if (ev.kind === "mugging") {
      if (outcome === "won") {
        G.addMoney(500); G.stats.muggingsStopped = (G.stats.muggingsStopped || 0) + 1; G.audio.sfx("success");
        G.ui.banner("MUGGING STOPPED", "+$500 · the victim's wallet is back where it belongs", "#ffb703");
        D.headline(`Vigilante stops a street mugging in ${district(ev.x, ev.y)}`, true);
      } else for (const e of ev.thugs) if (e.state !== "down") e.remove = true;
      if (outcome === "timeout") G.ui.toast("The muggers got away", "#9aa3c7");
    }
  }
  function tick(dt) {
    const ev = D.event; ev.t += dt;
    if (G.missions.active || !enabled()) return end(ev, "cancel");
    if (ev.kind === "mugging") {
      const alive = ev.thugs.filter((e) => e.state !== "down" && !e.remove && G.gang.includes(e));
      if (alive.length) { ev.x = alive[0].x; ev.y = alive[0].y; }
      if (!alive.length) return end(ev, ev.thugs.some((e) => e.state === "down") ? "won" : "cancel");
      if (ev.t > ev.limit) return end(ev, "timeout");
    } else if (ev.kind === "collapse") {
      if (!ev.ped.injured || !G.peds.includes(ev.ped) || ev.t > ev.limit) return end(ev, "over");
    }
  }
  D.start = function (kind) { // also used by the tests
    if (D.event) end(D.event, "cancel");
    const ev = STARTS[kind] && STARTS[kind]();
    if (ev) D.event = ev; D.done++;
    return !!ev || kind === "crash";
  };
  // a marker for the minimap / world while an event is running
  D.available = function () {
    const ev = D.event; if (!ev) return [];
    if (ev.kind === "mugging") return [{ x: ev.x, y: ev.y, color: "#ffb703", r: 40, icon: "⚠", urgent: true, label: "Knock out the muggers!", act: () => {} }];
    if (ev.kind === "collapse") return [{ x: ev.x, y: ev.y, color: "#19f5a0", r: 1, icon: "✚", urgent: true }];
    return [];
  };

  D.update = function (dt) {
    if (!G.state.started || G.state.mode !== "play") return;
    if (tickEl && tickT > 0) { tickT -= dt; if (tickT <= 0) tickEl.style.transform = "translate(-50%,-140%)"; }
    watch();
    if (D.event) return tick(dt);
    const busy = G.wanted.stars > 0 || G.missions.active || (G.gang || []).some((e) => e.aware && e.state !== "down") || document.body.classList.contains("cine");
    if (busy || !enabled()) { D.quiet = Math.min(D.quiet, D.next * 0.5); return; }
    D.quiet += dt; if (D.quiet < D.next) return;
    const tgt = P.car || P;
    if (!W.cityAt(tgt.x, tgt.y) || (P.car && (P.car.s.air || P.car.s.boat))) return;
    D.quiet = 0; D.next = rand(80, 150);
    // weight towards things the player can actually take part in
    D.start(Math.random() < 0.45 ? "mugging" : Math.random() < 0.6 ? "collapse" : "crash");
  };
})();
