# Stage 5 of the real UK map (index.html?world=uk): campaign missions, races and jobs on real London places and roads.
# Needs internet (OpenFreeMap tiles). Reuses the campaign autopilot from campaign_test.py.
import sys, re, time, pathlib, threading, functools, http.server, socketserver
from playwright.sync_api import sync_playwright
import testserver

ROOT = pathlib.Path(__file__).resolve().parent.parent
DRIVER = re.search(r'DRIVER = r"""(.*?)"""', (ROOT / "tests" / "campaign_test.py").read_text(encoding="utf-8"), re.S).group(1)
srv = testserver.Server(("127.0.0.1", 0), functools.partial(testserver.Quiet, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
ok = 0; total = 0
def check(name, cond, info=""):
    global ok, total
    total += 1; ok += bool(cond); print(("PASS " if cond else "FAIL ") + name, info, flush=True)

with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True, args=["--use-angle=default", "--ignore-gpu-blocklist"])
    pg = b.new_page(viewport={"width": 1280, "height": 720})
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(f"http://127.0.0.1:{srv.server_address[1]}/index.html?world=uk"); time.sleep(3)
    pg.click("text=NEW GAME")
    for i in range(60):
        time.sleep(1)
        if pg.evaluate("G.ukWorld.stats().placed && G.ukWorld.stats().busy === 0 && G.ukWorld.hasRoads() && G.world.raceRoutes.length > 0"): break
    time.sleep(2)

    # the opening: your own car at the kerb, one clear goal, and only the story (plus home and hospital) on the map
    o = pg.evaluate("""(() => { const P = G.player, mine = G.cars.filter(c => c.mine);
      return { car: mine.length ? Math.round(Math.hypot(mine[0].x - P.x, mine[0].y - P.y)) : null, obj: document.getElementById('objective').textContent,
        labels: G.missions.markers().map(k => k.label || ''), shops: G.missions.shops().length, hour: G.state.hour, wp: G.state.waypoint }; })()""")
    check("a new game starts with your own car within reach", o["car"] is not None and o["car"] < 64, o["car"])
    check("a new game shows one clear goal", o["obj"].startswith("★") and "Fresh Start" in o["obj"], o["obj"])
    check("before the first story mission the map offers only the story", len(o["labels"]) == 1 and "Story" in o["labels"][0] and o["shops"] == 2, [o["labels"], o["shops"]])
    check("the GPS points at the story goal", o["wp"] and o["wp"].get("auto"), o["wp"])
    check("a new game starts in daylight", 9 <= o["hour"] <= 12, o["hour"])
    pg.evaluate("G.state.story = 2")  # unlock side work and races for the checks below
    time.sleep(0.5)

    # every one of the 100 missions builds onto real roads and places (no grid-city points, nothing inside a building)
    v = pg.evaluate("""(() => { const W = G.world, C = G.campaign, P = G.player, bad = [], kinds = {};
      const far = (q) => q && typeof q.x === 'number' && Math.hypot(q.x - P.x, q.y - P.y) > 60000;
      for (const d of C.list) { const b = C._build(d);
        for (const s of b.steps) { kinds[s.t] = (kinds[s.t] || 0) + 1;
          if (s.t === 'roof' || s.t === 'roofs' || s.t === 'stunts') bad.push(d.n + ':' + s.t);
          for (const q of [s, ...(s.pts || [])]) if (far(q)) { bad.push(d.n + ':' + s.t + ' far'); break; } } }
      return { bad: bad.slice(0, 12), nbad: bad.length, kinds }; })()""")
    check("all 100 missions build on the real map (no rooftop/ramp steps, no far-off points)", v["nbad"] == 0, v)

    hub = pg.evaluate("(() => { const h = G.world.places.hub0, ll = G.ukWorld.placeLatLon('hub0'); return { x: h.x, y: h.y, lat: ll.lat, lon: ll.lon }; })()")
    check("chapter 1 giver stands at the Fitzrovia spot", abs(hub["lat"] - 51.5155) < 0.002 and abs(hub["lon"] + 0.1415) < 0.003, hub)
    mk = pg.evaluate("G.missions.markers().map(k => ({ uk: !!k.uk, label: k.label || '', x: k.x, y: k.y }))")
    check("every marker on the real map is flagged for the minimap", mk and all(k["uk"] for k in mk), len(mk))
    giver = [k for k in mk if k["label"].startswith("E: Mission")]
    check("the next campaign mission is offered at its giver's spot", giver and abs(giver[0]["x"] - hub["x"]) < 1 and abs(giver[0]["y"] - hub["y"]) < 1, giver[:1])
    labels = " | ".join(k["label"] for k in mk)
    check("heli and boat jobs are not offered on the real map (no helipads / harbours yet)", "Sky Courier" not in labels and "Smuggler" not in labels)
    check("shops are flagged for the minimap", pg.evaluate("G.missions.shops().every(k => k.uk)"))

    rr = pg.evaluate("""G.world.raceRoutes.map(r => ({ name: r.name, n: r.checkpoints.length, uk: !!r.uk,
        gap: Math.max(...r.checkpoints.map((c, i) => i ? Math.hypot(c.x - r.checkpoints[i-1].x, c.y - r.checkpoints[i-1].y) : 0)),
        blocked: G.world.pointBlocked(r.start.x, r.start.y, 4) ? 1 : 0 }))""")
    check("street races on real roads (named after the street, 4+ checkpoints)", len(rr) >= 2 and all(r["n"] >= 4 and r["uk"] and not r["blocked"] for r in rr), rr)
    check("race checkpoints follow the roads (no jumps over 1 km)", all(r["gap"] < 1800 for r in rr), [r["gap"] for r in rr])

    # a mission's targets stay at the same real place when the world recentres under the player
    pg.evaluate("G.campaign.start(0)"); time.sleep(2)
    for i in range(40):
        if pg.evaluate("G.state.mode") == "dialog": pg.keyboard.press("Space"); time.sleep(0.05)
        elif pg.evaluate("G.missions.active && G.missions.active.si >= 0"): break
        else: time.sleep(0.1)
    before = pg.evaluate("(() => { const k = G.missions.markers().find(k => k.main); return k ? G.ukWorld.toLatLon(k.x, k.y) : null; })()")
    pg.evaluate("G.ukWorld._shift(4321, -2345)"); time.sleep(0.3)
    after = pg.evaluate("(() => { const k = G.missions.markers().find(k => k.main); return k ? G.ukWorld.toLatLon(k.x, k.y) : null; })()")
    check("mission target keeps its real place through a recentre", before and after and abs(before["lat"] - after["lat"]) < 1e-6 and abs(before["lon"] - after["lon"]) < 1e-6, [before, after])
    pg.evaluate("G.missions.active && G.missions.cancel()"); time.sleep(0.5)

    # autoplay chapter 1 (10 missions) on the real streets
    pg.evaluate(DRIVER); pg.evaluate("G.state.ops = {}; G.state.noCops = false")
    done = 0; fails = []
    for i in range(10):
        pg.evaluate(f"G.campaign.start({i})"); t0 = time.time(); res = None
        while time.time() - t0 < 60:
            mode = pg.evaluate("G.state.mode")
            if mode == "dialog": pg.keyboard.press("Space"); time.sleep(0.03); continue
            if mode != "play": pg.keyboard.press("Escape"); time.sleep(0.1); continue
            if pg.evaluate("autoStep()") == "none": res = pg.evaluate(f"G.campaign.done()[{i}] || 0"); break
            time.sleep(0.15)
        if res: done += 1
        else:
            fails.append((i + 1, pg.evaluate("(() => { const m = G.missions.active; return m && m.steps ? m.steps[m.si].t + ' step ' + m.si : 'ended'; })()")))
            pg.evaluate("G.missions.active && G.missions.cancel()")
        if pg.evaluate("G.wanted.stars"): pg.evaluate("G.clearWanted()")
        pg.evaluate("G.player.hp = 100")
    check("chapter 1 plays through on the real streets", done >= 9, f"{done}/10 {fails}")
    check("no page errors", not errs and not pg.evaluate("G.lastError"), [errs[:3], pg.evaluate("G.lastError ? String(G.lastError.stack || G.lastError).slice(0, 600) : null")])
    b.close()
srv.shutdown()
print(f"{ok}/{total} checks passed")
sys.exit(0 if ok == total else 1)
