# Real UK map inside the main game (index.html?world=uk). Needs internet (OpenFreeMap tiles).
import sys, time, pathlib, threading, functools, http.server, socketserver
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Q, directory=str(ROOT)))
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
    check("grid city's cars and people cleared", pg.evaluate("G.cars.filter(c => c !== G.player.car).length === 0 && G.peds.length === 0"))
    check("street name shown", bool(pg.evaluate("G.world.districtAt(G.player.x, G.player.y)")))
    check("walls block (pointBlocked finds a wall)", pg.evaluate("""(() => { for (let r = 30; r < 3000; r += 30) for (let a = 0; a < 6.28; a += 0.4)
        if (G.world.pointBlocked(G.player.x + Math.cos(a) * r, G.player.y + Math.sin(a) * r)) return true; return false; })()"""))
    y0 = pg.evaluate("G.player.y")
    pg.keyboard.down("KeyW"); time.sleep(2); pg.keyboard.up("KeyW")
    check("player moves", pg.evaluate(f"Math.hypot(G.player.x, G.player.y - ({y0})) > 20"))
    # a teleport (like a hospital respawn) re-anchors the map instead of being treated as travel
    pg.evaluate("G.player.x += 5e6; G.player.y += 5e6"); time.sleep(4)
    check("teleport re-anchors near origin", pg.evaluate("Math.hypot(G.player.x, G.player.y) < 3000"), pg.evaluate("[G.player.x, G.player.y]"))
    ll2 = pg.evaluate("G.ukWorld.toLatLon(G.player.x, G.player.y)")
    check("teleport keeps the real place", abs(ll2["lat"] - ll["lat"]) < 0.01 and abs(ll2["lon"] - ll["lon"]) < 0.01, ll2)
    time.sleep(4); st2 = pg.evaluate("G.ukWorld.stats()"); check("tiles rebuilt after teleport", st2["tiles"] >= 9 and st2["placed"], st2)
    fps = pg.evaluate("G.fps"); check("fps >= 40", fps >= 40, fps)
    check("no page errors", not errs and not pg.evaluate("G.lastError"), errs[:3])
    b.close()
srv.shutdown()
print(f"{ok}/{total} checks passed")
sys.exit(0 if ok == total else 1)
