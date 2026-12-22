# Real UK map inside the main game (index.html?world=uk). Needs internet (OpenFreeMap tiles).
import sys, time, pathlib, threading, functools, http.server, socketserver
from playwright.sync_api import sync_playwright
import testserver

ROOT = pathlib.Path(__file__).resolve().parent.parent
srv = testserver.Server(("127.0.0.1", 0), functools.partial(testserver.Quiet, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
ok = 0; total = 0
def check(name, cond, info=""):
    global ok, total
    total += 1; ok += bool(cond); print(("PASS " if cond else "FAIL ") + name, info)

with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True, args=["--use-angle=default", "--ignore-gpu-blocklist"])
    pg = b.new_page(viewport={"width": 1280, "height": 720})
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(f"http://127.0.0.1:{srv.server_address[1]}/index.html?world=uk"); time.sleep(3)
    pg.click("text=NEW GAME"); time.sleep(2)
    for i in range(40):
        time.sleep(1); st = pg.evaluate("G.ukWorld.stats()")
        if st["placed"] and st["busy"] == 0: break
    check("UK tiles load", st["tiles"] >= 9 and st["segs"] > 1000, st)
    ll = pg.evaluate("G.ukWorld.toLatLon(G.player.x, G.player.y)")
    check("new game starts at Trafalgar Square", abs(ll["lat"] - 51.508) < 0.003 and abs(ll["lon"] + 0.1281) < 0.004, ll)
    check("player near the origin (float precision)", pg.evaluate("Math.hypot(G.player.x, G.player.y) < 3000"))
    check("grid city's cars and people cleared", pg.evaluate("G.peds.every(p => p.A) && G.cars.every(c => c === G.player.car || c.mine || c.driver === 'ai' || c.driver === 'police')"))
    check("a new game loads the map once", pg.evaluate("G.ukWorld.stats().anchors") == 1, pg.evaluate("G.ukWorld.stats().anchors"))
    check("street name shown", bool(pg.evaluate("G.world.districtAt(G.player.x, G.player.y)")))
    check("walls block (pointBlocked finds a wall)", pg.evaluate("""(() => { for (let r = 30; r < 3000; r += 30) for (let a = 0; a < 6.28; a += 0.4)
        if (G.world.pointBlocked(G.player.x + Math.cos(a) * r, G.player.y + Math.sin(a) * r)) return true; return false; })()"""))
    y0 = pg.evaluate("G.player.y")
    pg.keyboard.down("KeyW"); time.sleep(2); pg.keyboard.up("KeyW")
    check("player moves", pg.evaluate(f"Math.hypot(G.player.x, G.player.y - ({y0})) > 20"))
    # ---- stage 2: road graph + traffic on real roads ----
    try: pg.wait_for_function("G.ukWorld.roads().nodes > 300", timeout=30000)  # built in the background, a slice per frame
    except Exception: pass
    rg = pg.evaluate("G.ukWorld.roads()")
    check("road graph built from real roads", rg["nodes"] > 300 and rg["signals"] > 0 and rg["oneWayEdges"] > 0, rg)
    rt = pg.evaluate("(() => { const W = G.world, a = W.nearestNode(G.player.x, G.player.y); for (const n of W.nodes) if (Math.hypot(n.x - a.x, n.y - a.y) > 1500) { const p = W.nodePath(a.id, n.id); if (p.length > 3) return p.length; } return 0; })()")
    check("routes follow the real roads", rt > 3, rt)
    for i in range(20):
        time.sleep(1)
        if pg.evaluate("G.cars.filter(c => c.driver === 'ai').length") >= 4: break
    n_ai = pg.evaluate("G.cars.filter(c => c.driver === 'ai').length")
    check("traffic spawns on real roads", n_ai >= 4, n_ai)
    time.sleep(6)
    TRJS = """(() => { const W = G.world, cars = G.cars.filter(c => c.driver === 'ai' && !c.wrecked); let moving = 0, left = 0, judged = 0, off = 0, inWall = 0;
        for (const c of cars) { if (c.speed > 20) moving++;
          if (W.pointBlocked(c.x, c.y)) { /* a real road can pass under a building (an archway): only off its road counts */ const a = W.nodes[c.ai.from], z = W.nodes[c.ai.to];
            let d = 1e9; if (a && z) { const bx = z.x - a.x, by = z.y - a.y, L2 = bx * bx + by * by || 1; let u = ((c.x - a.x) * bx + (c.y - a.y) * by) / L2; u = Math.max(0, Math.min(1, u)); d = Math.hypot(c.x - a.x - bx * u, c.y - a.y - by * u); }
            if (d > Math.max(a && a.lw || 0, z && z.lw || 0) / 2 + 12) inWall++; }
          const f = W.nodes[c.ai.from], t = W.nodes[c.ai.to]; if (!f || !t || !(Math.min(f.lw, t.lw) > 0) || !t.nb.includes(f.id)) continue; /* one-way streets are driven down the middle */ const ex = t.x - f.x, ey = t.y - f.y, l = Math.hypot(ex, ey);
          const al = ((c.x - f.x) * ex + (c.y - f.y) * ey) / l; // judge mid-road only: near a junction cars are turning
          if (l < 120 || c.ai.rev > 0 || al < 70 || al > l - 70) continue; const side = (ex * (c.y - f.y) - ey * (c.x - f.x)) / l, head = (Math.cos(c.a) * ex + Math.sin(c.a) * ey) / l;
          if (Math.abs(side) > 60 || head < 0.9) { off++; continue; } judged++; if (side < -2) left++; }
        return { cars: cars.length, moving, left, judged, off, inWall }; })()"""
    tr = {"cars": 0, "moving": 0, "left": 0, "judged": 0, "off": 0, "inWall": 0}
    for _ in range(12):  # sum over 12 snapshots a second apart: fewer judge too few cars to be reliable
        snap = pg.evaluate(TRJS)
        for k in ("left", "judged", "off", "inWall"): tr[k] += snap[k]
        tr["cars"], tr["moving"] = snap["cars"], snap["moving"]
        time.sleep(1)
    check("traffic is driving", tr["moving"] >= max(2, tr["cars"] // 2), tr)
    check("traffic keeps left (UK)", tr["judged"] == 0 or tr["left"] >= 0.8 * tr["judged"], tr)
    check("traffic stays out of buildings", tr["inWall"] == 0, tr)
    check("most traffic is on its road", tr["off"] <= max(2, (tr["off"] + tr["judged"]) // 3), tr)
    # ---- people on the real pavements ----
    for i in range(15):
        if pg.evaluate("G.peds.length") >= 20: break
        time.sleep(1)
    PEDJS = """(() => { const W = G.world, out = { n: G.peds.length, walking: 0, onPave: 0, inWall: 0, cross: 0, pos: {} };
        for (const p of G.peds) { if (W.pointBlocked(p.x, p.y, 1)) out.inWall++; if (p.state === 'cross' || p.state === 'curb') out.cross++;
          out.pos[G.peds.indexOf(p)] = [p.x, p.y];
          if (p.state !== 'walk' || !p.A) continue; out.walking++;
          const ex = p.B.x - p.A.x, ey = p.B.y - p.A.y, l = Math.hypot(ex, ey) || 1, side = Math.abs((ex * (p.y - p.A.y) - ey * (p.x - p.A.x)) / l);
          if (side > p.pw - 14 && side < p.pw + 14) out.onPave++; }
        return out; })()"""
    p1 = pg.evaluate(PEDJS); time.sleep(3); p2 = pg.evaluate(PEDJS)
    moved = sum(1 for k, v in p1["pos"].items() if k in p2["pos"] and ((v[0] - p2["pos"][k][0]) ** 2 + (v[1] - p2["pos"][k][1]) ** 2) ** 0.5 > 40)
    info = {k: p2[k] for k in ("n", "walking", "onPave", "inWall", "cross")}; info["moved"] = moved
    check("people walk the real streets", p2["n"] >= 20 and moved >= p2["n"] // 3, info)
    check("walkers are on the pavement beside the road, not in it", p2["onPave"] >= 0.85 * p2["walking"], info)
    check("people stay out of buildings (almost all)", p2["inWall"] <= max(2, p2["n"] // 12), info)
    cn = pg.evaluate("""(() => { const N = G.world.nodes, s = G.world.nearestNode(G.player.x, G.player.y).id, seen = new Uint8Array(N.length), q = [s]; seen[s] = 1;
        for (let i = 0; i < q.length; i++) for (const m of N[q[i]].nb) if (!seen[m]) { seen[m] = 1; q.push(m); }
        let ok = 0, tries = 0; for (let k = 0; k < 400 && tries < 60; k++) { const t = N[(k * 7919) % N.length]; if (Math.hypot(t.x - N[s].x, t.y - N[s].y) < 1500 || t.rank < 3) continue; tries++; if (G.world.nodePath(s, t.id).length > 1) ok++; }
        const t0 = performance.now(); G.ukWorld._rebuild(); const ms = performance.now() - t0;
        return { reach: q.length / N.length, routes: ok / Math.max(1, tries), ms }; })()""")
    check("road network is joined across tile seams (85%+ reachable)", cn["reach"] >= 0.85 and cn["routes"] >= 0.85, cn)
    check("full road graph rebuild (tests only) under 250 ms", cn["ms"] < 250, cn)
    sl = pg.evaluate("G.ukWorld._slice()")
    check("graph building in play never takes > 16 ms of one frame (no stutter)", 0 < sl < 16, sl)
    # ---- stage 3: places at real spots ----
    print("  poi classes:", {k: v for k, v in sorted(pg.evaluate("G.ukWorld.poiCounts()").items(), key=lambda kv: -kv[1])[:12]})
    pl = pg.evaluate("G.ukWorld.places()")
    check("game places are on the real map", len(pl) >= 10 and all(abs(q["x"]) < 1e6 for q in pl), [q["kind"] for q in pl])
    sh = pg.evaluate("(() => { const ll = G.ukWorld.placeLatLon('safehouse'), o = G.world.pois.safehouse; return { lat: ll.lat, lon: ll.lon, blocked: !!G.world.pointBlocked(o.x, o.y, 6) }; })()")
    check("safehouse at its Covent Garden spot, on open ground", abs(sh["lat"] - 51.5122) < 0.002 and abs(sh["lon"] + 0.1229) < 0.003 and not sh["blocked"], sh)
    hp = pg.evaluate("({ real: G.world.pois.hospital.real || '', name: G.world.pois.hospital.name })")
    check("hospital is a real one from the map", bool(hp["real"]), hp)
    check("the real map counts as city (events, emergencies)", pg.evaluate("!!G.world.cityAt(G.player.x, G.player.y)"))
    hll = pg.evaluate("G.ukWorld.placeLatLon('hospital')")
    pg.evaluate("(() => { const h = G.world.pois.hospital; G.player.x = h.x; G.player.y = h.y; })()"); time.sleep(6)
    at = pg.evaluate("G.ukWorld.toLatLon(G.player.x, G.player.y)")
    check("respawn at the hospital lands there (not back where you were)", abs(at["lat"] - hll["lat"]) < 0.003 and abs(at["lon"] - hll["lon"]) < 0.004, [at, hll])
    ll = at
    # a teleport (like a hospital respawn) re-anchors the map instead of being treated as travel
    pg.evaluate("G.player.x += 5e6; G.player.y += 5e6"); time.sleep(4)
    check("teleport re-anchors near origin", pg.evaluate("Math.hypot(G.player.x, G.player.y) < 3000"), pg.evaluate("[G.player.x, G.player.y]"))
    ll2 = pg.evaluate("G.ukWorld.toLatLon(G.player.x, G.player.y)")
    check("teleport keeps the real place", abs(ll2["lat"] - ll["lat"]) < 0.01 and abs(ll2["lon"] - ll["lon"]) < 0.01, ll2)
    time.sleep(4); st2 = pg.evaluate("G.ukWorld.stats()"); check("tiles rebuilt after teleport", st2["tiles"] >= 9 and st2["placed"], st2)
    fps = pg.evaluate("G.fps"); check("fps >= 40", fps >= 40, fps)
    # a recentre (every ~3 km of travel) must keep the loaded map: it is a shift, not a teleport
    before = pg.evaluate("G.ukWorld.stats()"); pg.evaluate("G.ukWorld._shift(18000, -6000)"); time.sleep(1.5)
    after = pg.evaluate("G.ukWorld.stats()")
    check("recentring keeps the loaded map (no re-anchor and reload every 3 km)", after["anchors"] == before["anchors"] and after["tiles"] >= before["tiles"] - 1, [before, after])
    # the game's own recentres move by whole collision cells, which renames the grid instead of rebuilding it: walls
    # must still be exactly where they were (4000 random points, blocked or not, before and after the shift)
    sc = pg.evaluate("""(() => { const W = G.world, P = G.player, pts = [];
      for (let i = 0; i < 4000; i++) { const x = P.x + (Math.random() - 0.5) * 6000, y = P.y + (Math.random() - 0.5) * 6000; pts.push([x, y, !!W.pointBlocked(x, y, 2)]); }
      const t = performance.now(); G.ukWorld._shift(600, -900); const ms = performance.now() - t; let bad = 0, hits = 0;
      for (const [x, y, b] of pts) { if (!!W.pointBlocked(x + 600, y - 900, 2) !== b) bad++; if (b) hits++; }
      return { ms: Math.round(ms), blocked: hits, mismatches: bad }; })()""")
    check("a whole-cell recentre keeps every wall in place, quickly", sc["blocked"] > 50 and sc["mismatches"] == 0 and sc["ms"] < 40, sc)
    # travel 5 km east through the game's own update (not _shift): each ~3 km recentre happens once and keeps the real place
    time.sleep(3)
    s0 = pg.evaluate("({ ll: G.ukWorld.toLatLon(G.player.x, G.player.y), st: G.ukWorld.stats(), x: G.player.x, y: G.player.y })")
    pg.evaluate("window.__go = setInterval(() => { G.player.x += 300; }, 250)"); time.sleep(25); pg.evaluate("clearInterval(__go)")
    s1 = pg.evaluate("({ ll: G.ukWorld.toLatLon(G.player.x, G.player.y), st: G.ukWorld.stats(), x: G.player.x, y: G.player.y })")
    km = (s1["ll"]["lon"] - s0["ll"]["lon"]) * 111.32 * 0.6225  # cos(51.5 deg)
    check("a 5 km drive recentres once or twice, not every frame", 1 <= s1["st"]["shifts"] - s0["st"]["shifts"] <= 2, [s0["st"], s1["st"]])
    check("after 5 km the player was brought back (game units stay small)", abs(s1["x"] - s0["x"]) < 20000 and abs(s1["y"] - s0["y"]) < 20000, [s0["x"], s1["x"]])
    check("after 5 km east the real place is ~5 km east (not across the country)", 3.5 < km < 6 and abs(s1["ll"]["lat"] - s0["ll"]["lat"]) < 0.01, [s0["ll"], s1["ll"], round(km, 2)])
    time.sleep(6); st3 = pg.evaluate("G.ukWorld.stats()")
    check("tiles load around the new place", st3["tiles"] >= 9 and st3["busy"] == 0 and st3["anchors"] == s0["st"]["anchors"], st3)
    check("no page errors", not errs and not pg.evaluate("G.lastError"), errs[:3])
    pg.close()
    # stage 6: the real map is the default; ?world=grid still plays the old city
    for q, want in (("", True), ("?world=grid", False)):
        pg = b.new_page(); pg.goto(f"http://127.0.0.1:{srv.server_address[1]}/index.html{q}"); time.sleep(1.5)
        check(f"index.html{q or ' (no option)'} plays the {'real UK' if want else 'old grid city'}", pg.evaluate("!!G.UK") == want); pg.close()
    b.close()
srv.shutdown()
print(f"{ok}/{total} checks passed")
sys.exit(0 if ok == total else 1)
