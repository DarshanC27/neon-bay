"""Frame-rate budget check. Plays fixed scenes (on foot / driving, day / night / night rain) in real Chrome over http (so
the real GLB people load, as on the live site), measures frames per second at fixed quality and writes
screenshots/perf.json.

  python tests/perf_test.py            measure and compare with tests/perf_baseline.json
  python tests/perf_test.py --update   measure and save the result as the new baseline

Fails when any scene is more than 15% slower than the baseline, or below the 40 fps floor where the baseline was above it.
Headless numbers depend on the machine: keep one baseline per machine (CI uses its own, see .github/workflows)."""
import json, os, sys, time, pathlib, threading, functools, http.server, socketserver
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = ROOT / "screenshots"; OUT.mkdir(exist_ok=True)
BASE = pathlib.Path(os.environ.get("PERF_BASELINE", ROOT / "tests" / "perf_baseline.json"))
TOL, FLOOR = 0.15, 40

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_address[1]}/index.html?world=grid"

MEASURE = """(secs) => new Promise((res) => { let n = 0; const t0 = performance.now();
  const f = () => { n++; const t = performance.now() - t0; if (t < secs * 1000) requestAnimationFrame(f); else res(Math.round(n / (t / 1000) * 10) / 10); };
  requestAnimationFrame(f); })"""
SCENES = [("foot_day", 13, 0, False), ("foot_night", 22, 0, False), ("drive_day", 13, 0, True), ("drive_night", 22, 0, True), ("drive_night_rain", 22, 1, True)]

errs, res = [], {}
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True, args=["--use-angle=default", "--ignore-gpu-blocklist"])
    pg = b.new_page(viewport={"width": 1600, "height": 900})
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL); time.sleep(3); pg.click("text=NEW GAME"); time.sleep(4)
    pg.evaluate("G.render.setQuality(0); G.settings.events = false; G.state.noCops = true")
    for name, hour, rain, drive in SCENES:
        pg.evaluate(f"(() => {{ G.state.hour = {hour}; Object.assign(G.weather, {{ rain: {rain}, target: {rain}, t: 9999 }}); }})()")
        if drive and not pg.evaluate("!!G.player.car"):
            pg.evaluate("(() => { const c = G.cars.find(c => c.starter) || G.cars.find(c => !c.driver); G.player.x = c.x; G.player.y = c.y + 30; })()")
            time.sleep(0.3); pg.keyboard.press("KeyF"); time.sleep(0.6)
        if not drive and pg.evaluate("!!G.player.car"): pg.keyboard.press("KeyF"); time.sleep(0.6)
        if drive: pg.keyboard.down("KeyW")
        else: pg.keyboard.down("KeyW"); pg.keyboard.down("ShiftLeft")
        time.sleep(2.5)
        res[name] = pg.evaluate(MEASURE, 5)
        pg.keyboard.up("KeyW"); pg.keyboard.up("ShiftLeft")
        if drive: pg.evaluate("G.player.car && (G.player.car.vx = G.player.car.vy = 0)")
        pg.screenshot(path=str(OUT / f"perf_{name}.png"))
        print(f"{name:18s} {res[name]:6.1f} fps")
    b.close()
srv.shutdown()

(OUT / "perf.json").write_text(json.dumps(res))
if errs: print("JS errors:", errs[:3])
if "--update" in sys.argv:
    BASE.write_text(json.dumps(res, indent=1)); print("baseline saved to", BASE); sys.exit(0)
if not BASE.exists(): print("no baseline yet: run with --update"); sys.exit(0)
base, bad = json.loads(BASE.read_text()), []
for k, v in res.items():
    if k not in base: continue
    if v < base[k] * (1 - TOL): bad.append(f"{k}: {v} fps vs baseline {base[k]} (more than {int(TOL * 100)}% slower)")
    elif v < FLOOR <= base[k]: bad.append(f"{k}: {v} fps is under the {FLOOR} fps floor")
for m in bad: print("FAIL", m)
print(f"{len(res) - len(bad)}/{len(res)} scenes within budget")
sys.exit(1 if bad or errs else 0)
