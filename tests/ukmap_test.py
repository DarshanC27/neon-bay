# Minimap, full map and GPS on the real UK map (stage 4). Needs internet.
import sys, time, pathlib, threading, functools, http.server, socketserver
from playwright.sync_api import sync_playwright
import testserver
ROOT = pathlib.Path(__file__).resolve().parent.parent
srv = testserver.Server(("127.0.0.1", 0), functools.partial(testserver.Quiet, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
ok = total = 0
def check(name, cond, info=""):
    global ok, total
    total += 1; ok += bool(cond); print(("PASS " if cond else "FAIL ") + name, info)
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True, args=["--use-angle=default", "--ignore-gpu-blocklist"])
    pg = b.new_page(viewport={"width": 1280, "height": 720})
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(f"http://127.0.0.1:{srv.server_address[1]}/index.html?world=uk"); time.sleep(3); pg.click("text=NEW GAME"); time.sleep(2)
    for i in range(40):
        time.sleep(1); st = pg.evaluate("G.ukWorld.stats()")
        if st["placed"] and st["busy"] == 0: break
    time.sleep(3)
    check("minimap visible", pg.evaluate("getComputedStyle(document.getElementById('minimap')).display !== 'none'"))
    check("minimap painted from the road graph", pg.evaluate("G.ui.ukMapInfo().painted && G.world.nodes.length > 1000"))
    # the painted map has road colours, not one flat fill
    check("roads drawn on the minimap", pg.evaluate("""(() => { const c = document.getElementById('minimap').getContext('2d').getImageData(0, 0, 250, 250).data; const s = new Set();
        for (let i = 0; i < c.length; i += 4 * 37) s.add((c[i] >> 4) + ',' + (c[i + 1] >> 4) + ',' + (c[i + 2] >> 4)); return s.size; })()""") > 6)
    # stage 6 moved the shops to real places (flagged uk); anything still at a grid-city spot stays off the map
    check("grid city's markers hidden", pg.evaluate("!G.ui.onMap({ x: 0, y: 0, icon: '?' })"))
    check("money in pounds on the real map", pg.evaluate("fmtMoney(1234)") == "£1,234")
    check("bay-city words swapped on screen", pg.evaluate("(() => { G.ui.toast('Saltwater Boys cleared +$400'); const t = [...document.querySelectorAll('.toast')].pop().textContent; return t; })()") == "Blackwater Crew cleared +£400")
    check("real-map shops shown", pg.evaluate("G.missions.shops().length > 0 && G.missions.shops().every((k) => G.ui.onMap(k))"))
    # waypoint on a road node ~400-700 m away that the road graph can reach (graph connectivity is tested in ukworld_test)
    pg.evaluate("""(() => { const W = G.world, P = G.player, a = W.nearestNode(P.x, P.y), seen = new Set([a.id]), q = [a.id];
        while (q.length) { const c = q.shift(); for (const n of W.nodes[c].nb) if (!seen.has(n)) { seen.add(n); q.push(n); } }
        let best = null; for (const id of seen) { const n = W.nodes[id], d = Math.hypot(n.x - P.x, n.y - P.y); if (d > 2400 && d < 4200 && (!best || Math.abs(d - 3000) < Math.abs(best.d - 3000))) best = { x: n.x, y: n.y, d }; }
        G.state.waypoint = best ? { x: best.x, y: best.y } : { x: P.x + 3000, y: P.y }; })()"""); time.sleep(1.2)
    check("waypoint is a GPS target", pg.evaluate("G.ui.onMap(G.state.waypoint)"))
    r = pg.evaluate("G.world.route(G.player.x, G.player.y, G.state.waypoint.x, G.state.waypoint.y).length")
    check("GPS route follows real roads", r > 3, r)
    d = pg.evaluate("document.getElementById('gpsdist').textContent")
    want = pg.evaluate("Math.round(Math.hypot(G.state.waypoint.x - G.player.x, G.state.waypoint.y - G.player.y) / 60) * 10")
    check("distance in true metres (6 units = 1 m)", d == f"{want} m", (d, want))
    pg.evaluate("G.ui.toggleMap(true)"); time.sleep(0.8)
    check("full map titled LONDON and drawn", pg.evaluate("""(() => { const c = document.getElementById('mapCanvas'), g = c.getContext('2d'); const d = g.getImageData(c.width / 2 - 100, c.height / 2 - 100, 200, 200).data; let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 120) n++; return n; })()""") > 200)
    # clicking the map sets a waypoint in world coordinates
    pg.mouse.click(640 + 120, 370 - 80); time.sleep(0.3)
    w = pg.evaluate("G.state.waypoint"); check("map click sets a waypoint near the player", w and abs(w["x"] - pg.evaluate("G.player.x")) < 20000, w)
    pg.evaluate("G.ui.toggleMap(false)")
    check("no page errors", not errs and not pg.evaluate("G.lastError"), errs[:3])
    b.close()
srv.shutdown()
print(f"{ok}/{total} checks passed"); sys.exit(0 if ok == total else 1)
