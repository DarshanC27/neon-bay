// ---------- AI contacts: text the campaign contacts from the phone (Phone -> Contacts) ----------
// The replies come from Claude through the game's own server (mp_server.py /ai/chat), which holds the API key and the
// character prompts. The browser only sends the contact id, the recent chat and a short summary of the game.
// On GitHub Pages (no server) the app explains how to switch it on.
(function () {
  "use strict";
  const W = G.world, P = G.player;
  const K = (G.contacts = { on: false, open: null, chats: {}, busy: {} });
  const LIST = [ // id, name, face, campaign chapter that introduces them
    ["vince", "Vince", "🕴️", 0], ["lola", "Lola", "👩‍🎤", 1], ["marlo", "Marlo", "🦹", 3], ["reyes", "Det. Reyes", "🕵️", 4],
    ["ada", "Dr. Ada Chen", "👩‍🔬", 5], ["jett", "Jett", "🤠", 6], ["shade", "Mr. Shade", "🥷", 7], ["admiral", "The Admiral", "⚓", 8],
  ];
  const opsDone = () => Object.keys((G.campaign && G.campaign.done && G.campaign.done()) || {}).length;
  const unlocked = (ch) => ch === 0 || opsDone() >= ch * 10 - 2; // met them when their chapter comes up

  K.check = function () {
    if (!/^https?:$/.test(location.protocol)) return Promise.resolve(false);
    return fetch("ai/status", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => (K.on = !!(j && j.on))).catch(() => (K.on = false));
  };

  K.phone = function () {
    // checked when the app is opened (not at load), so a plain static host never logs a failed request
    if (!K.checked) { K.checked = true; G.ui.phoneMenu("Contacts", [{ label: "Connecting…", act: () => {} }]); K.check().then(() => K.phone()); return; }
    if (!K.on) {
      G.ui.phoneMenu("Contacts", [
        { label: "Texting contacts needs the game server", act: () => {} },
        { label: "Run: python mp_server.py", act: () => {} },
        { label: "with ANTHROPIC_API_KEY set on that PC", act: () => {} },
        { label: "Check again", act: () => { K.checked = false; K.phone(); } },
      ]);
      return;
    }
    G.ui.phoneMenu("Contacts", LIST.map(([id, name, face, ch]) => unlocked(ch)
      ? { label: `${face} ${name}`, right: (K.chats[id] || []).length ? "💬" : "", act: () => K.openChat(id) }
      : { label: "🔒 ???", right: `chapter ${ch + 1}`, disabled: true }));
  };

  // ---------------- chat panel ----------------
  let el = null;
  function build() {
    el = document.createElement("div"); el.id = "chatPanel";
    el.innerHTML = `<style>
      #chatPanel{position:fixed;right:24px;top:90px;width:min(380px,calc(100vw - 32px));height:min(520px,calc(100vh - 140px));display:none;flex-direction:column;background:rgba(8,10,20,.94);border:1px solid rgba(255,255,255,.14);border-radius:16px;z-index:40;font:15px Bahnschrift,'Segoe UI',sans-serif;color:#fff;box-shadow:0 18px 50px rgba(0,0,0,.6)}
      #chatPanel.on{display:flex}
      #chatPanel .hd{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid rgba(255,255,255,.1);font-weight:700;font-size:17px}
      #chatPanel .hd button{margin-left:auto;background:none;border:0;color:#cfd3e6;font-size:20px;cursor:pointer}
      #chatPanel .log{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px}
      #chatPanel .m{max-width:80%;padding:8px 12px;border-radius:14px;line-height:1.35;white-space:pre-wrap;word-wrap:break-word}
      #chatPanel .me{align-self:flex-end;background:#2b6cf6}
      #chatPanel .them{align-self:flex-start;background:#262a3b}
      #chatPanel .sys{align-self:center;color:#9aa3c7;font-size:13px}
      #chatPanel form{display:flex;gap:8px;padding:10px;border-top:1px solid rgba(255,255,255,.1)}
      #chatPanel input{flex:1;font:inherit;color:#fff;background:#151827;border:1px solid rgba(255,255,255,.16);border-radius:10px;padding:9px 12px;outline:none}
      #chatPanel input:focus{border-color:#7aa2ff}
      #chatPanel form button{font:inherit;font-weight:700;color:#fff;background:#2b6cf6;border:0;border-radius:10px;padding:0 16px;cursor:pointer}
      #chatPanel form button:disabled{opacity:.5}
      body.photo #chatPanel,body.cine #chatPanel{display:none}
    </style><div class="hd"><span class="who"></span><button type="button" aria-label="Close">✕</button></div><div class="log"></div>
    <form><input maxlength="300" placeholder="Type a message…" aria-label="Message"><button>Send</button></form>`;
    document.body.appendChild(el);
    el.querySelector(".hd button").onclick = () => K.closeChat();
    el.querySelector("form").onsubmit = (e) => { e.preventDefault(); send(); };
    el.querySelector("input").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); K.closeChat(); } });
  }
  function bubble(cls, text) { const d = document.createElement("div"); d.className = "m " + cls; d.textContent = text; const log = el.querySelector(".log"); log.appendChild(d); log.scrollTop = log.scrollHeight; return d; }
  function render() {
    const log = el.querySelector(".log"); log.textContent = "";
    const c = LIST.find((x) => x[0] === K.open); el.querySelector(".who").textContent = `${c[2]} ${c[1]}`;
    const h = K.chats[K.open] || [];
    if (!h.length) bubble("sys", "Say hi. Messages are written by Claude, in character.");
    for (const m of h) bubble(m.role === "user" ? "me" : "them", m.text);
  }
  K.openChat = function (id) {
    if (!el) build();
    K.open = id; G.ui.togglePhone(false); G.render.releaseMouse && G.render.releaseMouse();
    el.classList.add("on"); render(); el.querySelector("form button").disabled = !!K.busy[id]; setTimeout(() => el.querySelector("input").focus(), 30);
  };
  K.closeChat = function () { if (!el) return; el.classList.remove("on"); K.open = null; document.activeElement && document.activeElement.blur && document.activeElement.blur(); };

  function context() {
    const tgt = P.car || P, m = G.missions.active, S = G.state;
    const parts = [
      `The player is in ${(W.DISTRICT_NAMES && W.DISTRICT_NAMES[W.districtAt(tgt.x, tgt.y)]) || "the city"}`,
      `time ${String(Math.floor(S.hour)).padStart(2, "0")}:${String(Math.floor((S.hour % 1) * 60)).padStart(2, "0")}`,
      `cash ${fmtMoney(S.money)}`, `${opsDone()} of 100 campaign missions done`,
      G.wanted.stars ? `the police want them (${G.wanted.stars} stars)` : "no police trouble",
      P.car ? `driving a ${P.car.s.name}` : "on foot",
      m ? `currently on a job (${m.def && m.def.name ? m.def.name : m.kind})` : "free roaming",
      G.weather.rain > 0.5 ? "it's raining" : "dry weather",
    ];
    return parts.join("; ");
  }
  function send() {
    const inp = el.querySelector("input"), text = inp.value.trim(), who = K.open;
    if (!text || K.busy[who] || !who) return;
    inp.value = ""; const h = (K.chats[who] = K.chats[who] || []);
    if (!h.length) el.querySelector(".log").textContent = "";
    h.push({ role: "user", text }); bubble("me", text);
    K.busy[who] = true; el.querySelector("form button").disabled = true;
    const typingEl = bubble("them", "…");
    fetch("ai/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ who, history: h.slice(-12), context: context() }) })
      .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        typingEl.remove();
        if (!ok || !j.text) { if (K.open === who) bubble("sys", j.error || "Message failed to send"); h.pop(); return; }
        h.push({ role: "assistant", text: j.text }); if (h.length > 40) h.splice(0, h.length - 40);
        if (K.open === who) bubble("them", j.text); G.audio.sfx("click");
      })
      .catch(() => { typingEl.remove(); if (K.open === who) bubble("sys", "No signal. Is the server still running?"); h.pop(); })
      .finally(() => { K.busy[who] = false; if (K.open === who) { el.querySelector("form button").disabled = false; inp.focus(); } });
  }
})();
