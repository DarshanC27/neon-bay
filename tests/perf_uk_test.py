"""Frame budget on the real London map (the default map). Plays fixed scenes at Trafalgar Square at the quality the game
picks for built-in graphics (level 2): on foot and driving at night in rain, then a fast 3.6 km run east that streams new
tiles and crosses a recentre. Per scene: fps, median / 99th-percentile / worst frame, frames over 50 ms, draw calls and
triangles summed over every render pass, JS heap, and which work the long frames held (the per-tile realism pass).

  python tests/perf_uk_test.py            measure, print the budget verdict, compare with tests/perf_uk_baseline.json
  python tests/perf_uk_test.py --update   measure and save as the new baseline

Fails on a regression against the baseline: fps more than 15% lower, or worst streaming frame more than 50% longer.
The budget lines (60 fps target, 45 floor, no frame over 50 ms, draw calls <= 700, triangles <= 2 M) are reported, not
enforced, until the build meets them. Laptop graphics slow down as they warm up: compare runs made in the same state.
Writes screenshots/perf_uk.json and screenshots/perf_uk_*.png."""
import json, os, sys, time, pathlib, threading, functools
from playwright.sync_api import sync_playwright
import testserver

ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = ROOT / "screenshots"; OUT.mkdir(exist_ok=True)
BASE = pathlib.Path(os.environ.get("PERF_UK_BASELINE", ROOT / "tests" / "perf_uk_baseline.json"))
LEVEL = int(os.environ.get("PERF_UK_LEVEL", "2"))
srv = testserver.Server(("127.0.0.1", 0), functools.partial(testserver.Quiet, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_address[1]}/index.html"

# per frame: frame time, draw calls and triangles over all passes, ms in the per-tile realism pass
PROBE = """(() => { const r = G.render.renderer, info = r.info; info.autoReset = false;
  window.__A = { ft: [], calls: [], tris: [], long: [], last: performance.now(), on: false, tAcc: 0, tN: 0 };
  const U = G.ukRealism; if (U && U.tile) { const ot = U.tile.bind(U); U.tile = (t, x) => { const s = performance.now(); ot(t, x); __A.tAcc += performance.now() - s; __A.tN++; }; }
  const f = () => { const A = __A, now = performance.now(), ms = now - A.last;
    if (A.on) { A.ft.push(ms); A.calls.push(info.render.calls); A.tris.push(info.render.triangles);
      if (ms > 50) A.long.push({ ms: Math.round(ms), realismMs: Math.round(A.pT), tilesBuilt: A.pN }); }
    A.pT = A.tAcc; A.pN = A.tN; A.tAcc = 0; A.tN = 0; A.last = now; info.reset(); requestAnimationFrame(f); }; requestAnimationFrame(f); })()"""
START = "__A.ft = []; __A.calls = []; __A.tris = []; __A.long = []; __A.on = true"
STOP = """(() => { const A = __A; A.on = false; const ft = A.ft.slice().sort((a, b) => a - b), n = ft.length, sum = A.ft.reduce((a, b) => a + b, 0);
  const avg = (a) => Math.round(a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)), m = performance.memory || {};
  return { fps: Math.round(n / (sum / 1000) * 10) / 10, p50: +ft[Math.floor(n * 0.5)].toFixed(1), p99: +ft[Math.floor(n * 0.99)].toFixed(1),
    worst: +ft[n - 1].toFixed(1), over50: A.ft.filter((x) => x > 50).length, calls: avg(A.calls), maxCalls: Math.max(...A.calls),
    tris: avg(A.tris), maxTris: Math.max(...A.tris), heapMB: Math.round((m.usedJSHeapSize || 0) / 1048576),
    textures: G.render.renderer.info.memory.textures, geometries: G.render.renderer.info.memory.geometries, long: A.long.slice(0, 8) }; })()"""

def settle(pg, secs=60):
    for _ in range(secs):
        time.sleep(1)
        if pg.evaluate("(() => { const s = G.ukWorld.stats(); return s.placed && s.busy === 0; })()"): return

res, errs = {}, []
with sync_playwright() as p:
    # PERF_UK_UNCAPPED=1: no vsync, so fps shows the headroom above 60 (compare builds in the same run, back to back)
    uncapped = ["--disable-gpu-vsync", "--disable-frame-rate-limit"] if os.environ.get("PERF_UK_UNCAPPED") else []
    b = p.chromium.launch(channel="chrome", headless=True, args=["--use-angle=default", "--ignore-gpu-blocklist", "--enable-precise-memory-info"] + uncapped)
    pg = b.new_context(viewport={"width": 1920, "height": 1080}, service_workers="block").new_page()
    pg.on("pageerror", lambda e: errs.append(str(e)[:200]))
    t0 = time.time(); pg.goto(URL); pg.wait_for_selector("text=NEW GAME", timeout=60000); res["title_s"] = round(time.time() - t0, 1)
    t1 = time.time(); pg.click("text=NEW GAME"); pg.wait_for_function("G.ukWorld.stats().placed", timeout=90000); res["playable_s"] = round(time.time() - t1, 1)
    res["gpu"] = pg.evaluate("G.render.gpu"); settle(pg); time.sleep(2)
    pg.evaluate(PROBE); pg.evaluate(f"G.render.setQuality({LEVEL}); G.settings.events = false; G.state.noCops = true; G.state.hour = 23; Object.assign(G.weather, {{ rain: 1, target: 1, t: 9999 }})")
    time.sleep(3)
    pg.evaluate(START); time.sleep(8); res["foot_night_rain"] = pg.evaluate(STOP); pg.screenshot(path=str(OUT / "perf_uk_foot_night_rain.png"))
    for _ in range(20):  # a parked or passing car to drive
        if pg.evaluate("(() => { const P = G.player; let best = null, bd = 1e9; for (const c of G.cars) { if (c.driver) continue; const d = Math.hypot(c.x - P.x, c.y - P.y); if (d < bd) { bd = d; best = c; } } if (!best) return false; P.x = best.x; P.y = best.y + 20; return true; })()"): break
        time.sleep(1)
    time.sleep(0.4); pg.keyboard.press("KeyF"); time.sleep(1); pg.keyboard.down("KeyW"); time.sleep(1.5)
    pg.evaluate(START); time.sleep(8); res["drive_night_rain"] = pg.evaluate(STOP); pg.keyboard.up("KeyW")
    res["drive_night_rain"]["inCar"] = pg.evaluate("!!G.player.car"); pg.screenshot(path=str(OUT / "perf_uk_drive_night_rain.png"))
    # streaming: 300 units every 0.5 s due east (a fast drive), 36 s = 3.6 km: new tiles and a recentre
    pg.evaluate("(() => { const c = G.player.car; if (c) c.vx = c.vy = 0; })()"); sh0 = pg.evaluate("G.ukWorld.stats().shifts || 0")
    pg.evaluate("window.__run = setInterval(() => { const t = G.player.car || G.player; t.x += 300; if (t.vx !== undefined) t.vx = t.vy = 0; }, 500)")
    pg.evaluate(START); time.sleep(36); res["stream_3km"] = pg.evaluate(STOP); pg.evaluate("clearInterval(__run)")
    res["stream_3km"]["recentres"] = pg.evaluate("G.ukWorld.stats().shifts || 0") - sh0; pg.screenshot(path=str(OUT / "perf_uk_stream_end.png"))
    b.close()
srv.shutdown()

(OUT / "perf_uk.json").write_text(json.dumps(res, indent=1))
print(f"GPU: {res['gpu']}\nboot: title {res['title_s']} s, NEW GAME to playable {res['playable_s']} s (quality level {LEVEL})")
for k in ("foot_night_rain", "drive_night_rain", "stream_3km"):
    r = res[k]; print(f"{k:17s} {r['fps']:5.1f} fps  p50 {r['p50']:5.1f}  p99 {r['p99']:5.1f}  worst {r['worst']:6.1f} ms  >50ms {r['over50']:3d}  calls {r['calls']}/{r['maxCalls']}  tris {r['tris'] / 1e6:.2f}/{r['maxTris'] / 1e6:.2f} M  heap {r['heapMB']} MB")
    if r["long"]: print("   long frames:", r["long"])
budget = []
for k in ("foot_night_rain", "drive_night_rain", "stream_3km"):
    r = res[k]
    if r["fps"] < 45: budget.append(f"{k}: {r['fps']} fps is under the 45 fps floor")
    if r["worst"] > 50: budget.append(f"{k}: worst frame {r['worst']} ms (budget 50)")
    if r["maxCalls"] > 700: budget.append(f"{k}: {r['maxCalls']} draw calls (budget 700)")
    if r["maxTris"] > 2e6: budget.append(f"{k}: {r['maxTris'] / 1e6:.2f} M triangles (budget 2 M)")
print("BUDGET OK" if not budget else "BUDGET MISSED:\n  " + "\n  ".join(budget))
bad = []
if errs: bad.append(f"page errors: {errs[:3]}")
if not 1 <= res["stream_3km"]["recentres"] <= 2: bad.append(f"3.6 km run made {res['stream_3km']['recentres']} recentres (want 1 or 2)")
if "--update" in sys.argv:
    BASE.write_text(json.dumps({k: res[k] for k in ("foot_night_rain", "drive_night_rain", "stream_3km")}, indent=1)); print("baseline saved to", BASE)
elif BASE.exists():
    base = json.loads(BASE.read_text())
    for k, b0 in base.items():
        r = res[k]
        if r["fps"] < b0["fps"] * 0.85: bad.append(f"{k}: {r['fps']} fps vs baseline {b0['fps']} (more than 15% slower)")
    if res["stream_3km"]["worst"] > max(60, base["stream_3km"]["worst"] * 1.5): bad.append(f"stream_3km: worst frame {res['stream_3km']['worst']} ms vs baseline {base['stream_3km']['worst']}")
else: print("no baseline yet: run with --update")
for m in bad: print("FAIL", m)
print("PASS no regression" if not bad else f"{len(bad)} problem(s)")
sys.exit(1 if bad else 0)
