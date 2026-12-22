// ---------- shared helpers (classic script: top-level consts are visible to all game scripts) ----------
const G = (window.G = {});
G.TILE = 64;

const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const randi = (a, b) => Math.floor(rand(a, b + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const TAU = Math.PI * 2;
function angDiff(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const moneyCache = new Map(); // toLocaleString is slow, and the HUD asks for the same few amounts every frame
// pounds on the real UK map, dollars in the made-up grid city (G.UK is set by js/ukworld.js once the map is picked)
const fmtMoney = (n) => { n = Math.floor(n); const cur = G.UK ? "£" : "$"; let s = moneyCache.get(n); if (s === undefined || s[0] !== cur) { if (moneyCache.size > 400) moneyCache.clear(); s = cur + n.toLocaleString("en-GB"); moneyCache.set(n, s); } return s; };
// On the real UK map, words written for the made-up bay city are swapped as they reach the screen (toasts, banners,
// dialog, prompts, news), so missions and story text keep one source
const UK_WORDS = [[/Saltwater Boys/g, "Blackwater Crew"], [/Saltwater War/g, "Blackwater War"], [/Saltwater/g, "Blackwater"], [/\$(?=\d)/g, "£"], [/over the bay/g, "over the river"], [/Bay News/g, "City Wire"], [/BAY NEWS/g, "CITY WIRE"], [/\bBAY PD\b/g, "Met Police"], [/Sierra Vista desert/g, "Docklands"], [/Sierra Vista: /g, "East London: "], [/Sierra Vista/g, "East London"]];
const ukText = (s) => { if (!G.UK || typeof s !== "string") return s; for (const [re, to] of UK_WORDS) s = s.replace(re, to); return s; };

// ---------- input ----------
const Input = { keys: {}, pressed: {}, mouse: { x: 0, y: 0, down: false, clicked: false, rclicked: false } };
const BLOCK_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", "Tab"]);
Input.route = (code) => [code]; // replaced by controls.js (rebindable keys)
const typing = (e) => { const t = e.target; return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA"); };
addEventListener("keydown", (e) => {
  if (typing(e)) return;
  if (Input.capture) { e.preventDefault(); e.stopPropagation(); Input.capture(e); return; }
  if (BLOCK_KEYS.has(e.code)) e.preventDefault();
  for (const c of Input.route(e.code)) { Input.keys[c] = true; if (!e.repeat) Input.pressed[c] = true; }
}, true);
addEventListener("keyup", (e) => { for (const c of Input.route(e.code)) Input.keys[c] = false; });
addEventListener("blur", () => { Input.keys = {}; });
addEventListener("mousemove", (e) => { Input.mouse.x = e.clientX; Input.mouse.y = e.clientY; });
addEventListener("mousedown", (e) => { if (e.button === 0) { Input.mouse.down = true; Input.mouse.clicked = true; } if (e.button === 2) Input.mouse.rclicked = true; });
addEventListener("mouseup", () => { Input.mouse.down = false; });
addEventListener("contextmenu", (e) => e.preventDefault());
Input.down = (...c) => c.some((k) => Input.keys[k]);
Input.hit = (...c) => c.some((k) => Input.pressed[k]);
Input.endFrame = () => { Input.pressed = {}; Input.mouse.clicked = false; Input.mouse.rclicked = false; };
