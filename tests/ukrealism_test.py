# Realism layer on the real UK map (js/ukrealism.js): facades, ground grain, street lamps, night windows. Needs internet.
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
    shader = []; pg.on("console", lambda m: "THREE.WebGLProgram" in m.text and shader.append(m.text[:300]))
    pg.goto(f"http://127.0.0.1:{srv.server_address[1]}/index.html?world=uk"); time.sleep(3); pg.click("text=NEW GAME"); time.sleep(2)
    for i in range(40):
        time.sleep(1); st = pg.evaluate("G.ukWorld.stats()")
        if st["placed"] and st["busy"] == 0: break
    time.sleep(2)
    check("facade atlas on building material", pg.evaluate("G.ukRealism.facadePatched() && G.ukWorld.mats.bld.map.image.width === 2048 && G.ukWorld.mats.bld.map.image.height === 768"), "8 styles x 3 rows")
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
    sc = pg.evaluate("G.ukRealism.styleCount")
    check("London building styles: at least 6 of 8 in use near Trafalgar Square", sum(1 for v in sc if v > 0) >= 6, sc)
    check("facade style attribute on every building mesh", pg.evaluate("(() => { let n = 0, bad = 0; G.render.scene.traverse(o => { if (o.material === G.ukWorld.mats.bld) { n++; if (!o.geometry.attributes.ukS) bad++; } }); return n > 0 && bad === 0; })()"))
    check("shopfronts on walls facing main roads", pg.evaluate("G.ukRealism.shopWalls") > 200, pg.evaluate("G.ukRealism.shopWalls"))
    us = pg.evaluate("({ m: G.ukStreets.markTris, z: G.ukStreets.zebras, t: G.ukStreets.streetTrees })")
    check("road markings (lines, double yellows / reds, stop lines)", us["m"] > 20000, us)
    check("zebra crossings with Belisha beacons", us["z"] >= 3, us)
    check("plane trees along residential streets", us["t"] > 100, us)
    sun = pg.evaluate("""(() => { const d = new Date(Date.UTC(2026, 11, 7, 12)), noon = G.render.ukSun(12, d).el, eve = G.render.ukSun(16.5, d).el, jun = G.render.ukSun(13.1, new Date(Date.UTC(2026, 5, 21, 12))).el; return [noon, eve, jun]; })()""")
    check("sun at its real London position (Dec noon ~16 deg, dark by 16:30, June ~62 deg)", 13 < sun[0] < 18 and sun[1] < -3 and 59 < sun[2] < 65, sun)
    wx = pg.evaluate("(() => { const s = JSON.stringify(G.weather); const a = G.ukRealism.applyWeather({ precipitation: 1.2, cloud_cover: 100, weather_code: 61 }); const r = { rain: a.rain, over: a.overcast }; Object.assign(G.weather, JSON.parse(s)); return r; })()")
    check("live London weather maps to game rain and overcast", 0.5 < wx["rain"] <= 1 and wx["over"] == 1, wx)
    PLATES = "(() => { let n = 0; G.render.scene.traverse(o => { if (o.material && o.material.map && o.material.map.image && o.material.map.image.width === 256 && o.material.map.image.height === 56) n++; }); return n; })()"
    try: pg.wait_for_function(PLATES + " > 0", timeout=30000)  # cars arrive a few at a time
    except Exception: pass
    check("UK number plates on cars", pg.evaluate("(() => { let n = 0; G.render.scene.traverse(o => { if (o.material && o.material.map && o.material.map.image && o.material.map.image.width === 256 && o.material.map.image.height === 56) n++; }); return n; })()") > 0)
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
