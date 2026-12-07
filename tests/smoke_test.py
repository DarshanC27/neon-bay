"""Boot smoke test for CI runners without a GPU (WebGL runs in software there, far too slow for the gameplay suites).
Loads the game, checks every module set itself up without errors, and starts a new game through G.newGame()."""
import pathlib, time
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
results = []
def check(name, ok, info=""): results.append(bool(ok)); print(("PASS " if ok else "FAIL ") + name, info)
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True); pg = b.new_page(viewport={"width": 800, "height": 450})
    pg.set_default_timeout(180000)
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto((ROOT / "index.html").as_uri() + "?world=grid"); pg.wait_for_function("window.G && G.world && G.ui && G.render", timeout=180000)
    mods = pg.evaluate("['police','director','contacts','missions','campaign','audio','controls'].filter(k => !G[k])")
    check("all game modules loaded", not mods, mods)
    check("title screen shown", pg.evaluate("document.getElementById('title').classList.contains('on')"))
    pg.evaluate("localStorage.clear(); G.newGame()"); time.sleep(3)
    check("new game starts", pg.evaluate("G.state.started === true"))
    check("no page errors", not errs, errs[:3])
    b.close()
print(f"{sum(results)}/{len(results)} checks passed")
raise SystemExit(0 if all(results) else 1)
