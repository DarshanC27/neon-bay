# Stage 5b of the real UK map: two players on index.html?world=uk see each other at the same real spot, even when
# their maps are centred differently (each recentres under its own player), and a grid-city player in the same room
# does not show up on the real map. Needs internet (map tiles; in P2P mode also the PeerJS broker).
# Default: serves the game itself, so the room runs peer-to-peer. MP_URL=http://localhost:8005 tests mp_server.py.
import os, time, pathlib, threading, functools, http.server, socketserver
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = os.environ.get("MP_URL")
if not URL:
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Q, directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    URL = f"http://127.0.0.1:{srv.server_address[1]}"
ROOM = "ukmp%d" % (time.time() % 100000)
ok = 0; total = 0; errs = []
def check(name, cond, info=""):
    global ok, total
    total += 1; ok += bool(cond); print(("PASS " if cond else "FAIL ") + name, info, flush=True)
def wait(fn, timeout=20):
    t = time.time()
    while time.time() - t < timeout:
        try:
            if fn(): return True
        except Exception: pass
        time.sleep(0.3)
    return False

PEER = "[...G.net.peers.values()].find(p => p.name === '%s')"
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True, args=["--use-angle=default", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"])
    pages = {}
    for name, uk in [("Alice", True), ("Bob", True), ("Gina", False)]:
        pg = b.new_page(viewport={"width": 960, "height": 540})
        pg.on("pageerror", lambda e, n=name: errs.append(f"{n}: {e}"))
        pg.goto(f"{URL}/index.html?{'world=uk' if uk else 'world=grid'}&room={ROOM}&name={name}")
        pages[name] = pg
    A, B, C = pages["Alice"], pages["Bob"], pages["Gina"]
    check("all three connect", wait(lambda: all(pg.evaluate("G.net.on && G.net.peers.size === 2") for pg in pages.values()), 40), A.evaluate("G.net.mode"))
    for pg in pages.values(): pg.click("text=NEW GAME")
    check("both UK players have real roads", wait(lambda: A.evaluate("G.ukWorld.hasRoads()") and B.evaluate("G.ukWorld.hasRoads()"), 60))
    time.sleep(2)

    # Bob's map is centred somewhere else (as after driving off and recentring), then he walks up next to Alice
    a_sh = A.evaluate("G.ukWorld.toShared(G.player.x, G.player.y)")
    B.evaluate(f"(() => {{ const q = G.ukWorld.fromShared({a_sh['x']} + 60, {a_sh['y']}); G.player.x = q.x; G.player.y = q.y; }})()")
    time.sleep(3)  # the jump re-anchors Bob's map; then it is recentred elsewhere (as after a long drive)
    B.evaluate("G.ukWorld._shift(5000, -3000)")
    o = [pg.evaluate("G.ukWorld.toShared(0, 0)") for pg in (A, B)]
    check("the two maps really are centred differently", abs(o[0]["x"] - o[1]["x"]) > 1000, o)
    check("Bob sees Alice on the real map", wait(lambda: B.evaluate(f"!!({PEER % 'Alice'} || {{}}).vis")))
    def gap(viewer, other, who):
        o = other.evaluate("[G.player.x, G.player.y]"); sh = other.evaluate(f"G.ukWorld.toShared({o[0]}, {o[1]})")
        loc = viewer.evaluate(f"G.ukWorld.fromShared({sh['x']}, {sh['y']})"); q = viewer.evaluate(f"(() => {{ const p = {PEER % who}; return [p.x, p.y]; }})()")
        return ((q[0] - loc["x"]) ** 2 + (q[1] - loc["y"]) ** 2) ** 0.5
    wait(lambda: gap(B, A, "Alice") < 30, 6); g1 = gap(B, A, "Alice")
    check("Alice stands where she really is on Bob's map", g1 < 30, f"{g1:.1f} units")
    wait(lambda: gap(A, B, "Bob") < 30, 6); g2 = gap(A, B, "Bob")
    check("and Bob is right beside her on Alice's map (~10 m)", g2 < 30 and abs(A.evaluate(f"(() => {{ const p = {PEER % 'Bob'}; return Math.hypot(p.x - G.player.x, p.y - G.player.y); }})()") - 60) < 30, f"{g2:.1f} units")

    # Alice gets in a car and drives: Bob sees the car move along with her
    A.evaluate("(() => { const P = G.player, c = new G.Car('sports', P.x + 30, P.y, P.a); G.cars.push(c); G.enterNearestCar(); })()")
    check("Bob sees Alice's car", wait(lambda: B.evaluate(f"!!({PEER % 'Alice'} || {{}}).car"), 10))
    A.keyboard.down("KeyW"); time.sleep(2); A.keyboard.up("KeyW"); time.sleep(1)
    wait(lambda: gap(B, A, "Alice") < 40, 6); g3 = gap(B, A, "Alice")
    check("her car is in the same real place after driving", g3 < 40, f"{g3:.1f} units")

    check("a grid-city player is not drawn on the real map", not B.evaluate(f"!!({PEER % 'Gina'} || {{}}).vis"))
    check("and UK players are not drawn in the grid city", not C.evaluate(f"!!({PEER % 'Alice'} || {{}}).vis"))
    check("no page errors", not errs, errs[:3])
    b.close()
print(f"{ok}/{total} checks passed")
