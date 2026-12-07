# Realism layer on the real UK map (js/ukrealism.js): facades, ground grain, street lamps, night windows. Needs internet.
import sys, time, pathlib, threading, functools, http.server, socketserver
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Q, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
ok = total = 0
def check(name, cond, info=""):
    global ok, total
    total += 1; ok += bool(cond); print(("PASS " if cond else "FAIL ") + name, info)
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True, args=["--use-angle=default", "--ignore-gpu-blocklist"])
    pg = b.new_page(viewport={"width": 1280, "height": 720})
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    shader = []; pg.on("console", lambda m: "THREE.WebGLProgram" in m.text and shader.append(m.text[:300]))
    pg.goto(f"http://127.0.0.1:{srv.server_address[1]}/index.html?world=uk"); time.sleep(3); pg.click("text=NEW GAME"); time.sleep(2)
    for i in range(40):
        time.sleep(1); st = pg.evaluate("G.ukWorld.stats()")
        if st["placed"] and st["busy"] == 0: break
    time.sleep(2)
    check("facade atlas on building material", pg.evaluate("G.ukRealism.facadePatched() && G.ukWorld.mats.bld.map.image.width === 1024"))
    check("street lamps placed", pg.evaluate("G.ukRealism.lampTotal") > 200, pg.evaluate("G.ukRealism.lampTotal"))
    check("kerbs along real roads", pg.evaluate("G.ukRealism.kerbTris") > 10000, pg.evaluate("G.ukRealism.kerbTris"))
    pr = pg.evaluate("G.ukRealism.props")
    check("bus shelters at real bus stops", pr["shelter"] > 10, pr)
    check("phone boxes and pillar boxes on pavements", pr["phone"] > 10 and pr["post"] > 10, pr)
    lm = pg.evaluate("""(() => { const pos = (id) => { const o = G.ukLandmarks.find(id); if (!o) return null; const v = new THREE.Vector3(); o.getWorldPosition(v); return G.ukWorld.toLatLon(v.x, v.z); };
        return { nelson: pos('nelson'), w: pos('fountainW'), e: pos('fountainE'), hidden: G.ukLandmarks.hiddenBy.nelson || 0 }; })()""")
    n = lm["nelson"] or {"lat": 0, "lon": 0}
    check("Nelson's Column model at its real spot", abs(n["lat"] - 51.50774) < 0.0002 and abs(n["lon"] + 0.128022) < 0.0003, lm)
    check("map's brick block under the column hidden", lm["hidden"] > 20, lm["hidden"])
    check("both Trafalgar fountains built", bool(lm["w"] and lm["e"]), lm)
    aa = pg.evaluate("(() => { const o = G.ukLandmarks.find('admiraltyArch'); return { placed: !!o, hidden: G.ukLandmarks.hiddenBy.admiraltyArch || 0 }; })()")
    check("Admiralty Arch built at the end of The Mall", aa["placed"] and aa["hidden"] > 0, aa)
    bad = pg.evaluate("""G.ukLandmarks.spots.map(s => { try { const g = G.ukLandmarks.build(s.id); return g.stone && g.stone.attributes.position.count > 100 ? null : s.id; } catch (e) { return s.id + ': ' + e.message; } }).filter(Boolean)""")
    check("every London landmark model builds (Big Ben, Tower Bridge, St Paul's, Palace...)", not bad, bad)
    check("ground grain shader on tiles", pg.evaluate("(() => { let n = 0; G.render.scene.traverse(o => { if (o.material && o.material.userData && o.material.userData.uk) n++; }); return n; })()") >= 9)
    pg.evaluate("G.state.hour = 13"); time.sleep(5)
    check("day: no night glow", pg.evaluate("G.ukRealism.uniforms.night.value") == 0)
    fd = pg.evaluate("G.fps"); check("day fps >= 40", fd >= 40, fd)
    pg.evaluate("G.state.hour = 23"); time.sleep(5)
    check("night: windows and lamps glow", pg.evaluate("G.ukRealism.uniforms.night.value") > 0.8)
    fn = pg.evaluate("G.fps"); check("night fps >= 40", fn >= 40, fn)
    check("shaders compile", not shader, shader[:2])
    check("no page errors", not errs and not pg.evaluate("G.lastError"), errs[:3])
    b.close()
srv.shutdown()
print(f"{ok}/{total} checks passed"); sys.exit(0 if ok == total else 1)
