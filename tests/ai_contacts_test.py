"""AI contacts endpoint (mp_server.py /ai/*) with a stub Claude client: no network, no API key, no cost.
Checks the status route, input validation, the persona/system prompt, reply parsing, refusals and the rate limit."""
import sys, types, pathlib, asyncio
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
from fastapi.testclient import TestClient
import mp_server as S

results = []
def check(name, ok, info=""): results.append(bool(ok)); print(("PASS " if ok else "FAIL ") + name, info)

calls = []
class StubMessages:
    def __init__(self): self.reply, self.stop = "Hey kid. Keep your engine warm.", "end_turn"
    async def create(self, **kw):
        calls.append(kw)
        block = types.SimpleNamespace(type="text", text=self.reply)
        return types.SimpleNamespace(stop_reason=self.stop, content=[types.SimpleNamespace(type="thinking", thinking=""), block])
stub = StubMessages()
S.ai_client = types.SimpleNamespace(beta=types.SimpleNamespace(messages=stub))
c = TestClient(S.app)

st = c.get("/ai/status").json()
check("status reports on with the contact list", st["on"] and "vince" in st["contacts"], st)
r = c.post("/ai/chat", json={"who": "vince", "history": [{"role": "user", "text": "hey vince <script>"}], "context": "cash $500"})
check("chat returns the in-character reply", r.status_code == 200 and r.json()["text"].startswith("Hey kid"), r.text)
kw = calls[-1]
check("persona and game facts go in the system prompt", "Vince" in kw["system"] and "cash $500" in kw["system"])
check("player text is cleaned before sending", "<" not in kw["messages"][-1]["content"], kw["messages"])
check("uses the Opus 5.5 default with low effort and fallbacks", kw["model"] == "claude-opus-5-5" and kw["extra_body"]["output_config"]["effort"] == "low" and kw["extra_body"]["fallbacks"] == "default")
check("unknown contact rejected", c.post("/ai/chat", json={"who": "nobody", "history": [{"role": "user", "text": "hi"}]}).status_code == 400)
check("last message must be the player's", c.post("/ai/chat", json={"who": "lola", "history": [{"role": "assistant", "text": "hi"}]}).status_code == 400)
stub.stop = "refusal"
check("a refusal becomes a polite in-character deflection", "something else" in c.post("/ai/chat", json={"who": "lola", "history": [{"role": "user", "text": "x"}]}).json()["text"])
stub.stop = "end_turn"
codes = [c.post("/ai/chat", json={"who": "jett", "history": [{"role": "user", "text": "yo"}]}).status_code for _ in range(14)]
check("rate limit kicks in", 429 in codes, codes)
S.ai_hits.clear()
bad = [c.post("/ai/chat", json=b).status_code for b in ([], {"who": "vince", "history": "hi"}, {"who": "vince", "history": ["x", {"role": "user", "text": "ok"}]})]
check("malformed bodies get a 400, not a 500 (junk items are skipped)", bad[:2] == [400, 400] and bad[2] == 200, bad)
check("public internet addresses are refused", not S.ai_allowed_ip("8.8.8.8") and S.ai_allowed_ip("192.168.1.20") and S.ai_allowed_ip("127.0.0.1"))
check("idle clients are forgotten", (S.ai_hits.update({"10.0.0.9": [0.0]}) or True) and (c.post("/ai/chat", json={"who": "vince", "history": [{"role": "user", "text": "x"}]}) is not None) and "10.0.0.9" not in S.ai_hits)
check("replies are capped to a small max_tokens", calls[-1]["max_tokens"] <= 4000)
S.ai_client = None
check("off without credentials", c.get("/ai/status").json()["on"] is False and c.post("/ai/chat", json={}).status_code == 503)
print(f"{sum(results)}/{len(results)} checks passed")
raise SystemExit(0 if all(results) else 1)
