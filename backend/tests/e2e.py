"""End-to-end check of the Tandem backend against the live stack.

Messages are collected per socket in the background rather than read in a
fixed order: personal replies are written straight to the socket while
broadcasts round-trip through Redis, so the two interleave nondeterministically.
Assertions therefore wait for "a frame of this type satisfying this predicate".
"""
import asyncio, base64, json, sys
import httpx, websockets
from pycrdt import Doc, Text

API = "http://127.0.0.1:8000"
WS = "ws://127.0.0.1:8000"
ok = fail = skipped = 0
failures = []

def check(label, cond, extra=""):
    global ok, fail
    if cond:
        ok += 1; print(f"  PASS  {label}" + (f"  [{extra}]" if extra else ""))
    else:
        fail += 1; failures.append(label); print(f"  FAIL  {label}  [{extra}]")

def skip(label, why):
    """A case that cannot arise against this stack.

    Not a pass: nothing was proved. Counted separately so the summary stays
    honest about what actually ran.
    """
    global skipped
    skipped += 1; print(f"  SKIP  {label}  [{why}]")


class Sock:
    """A websocket whose frames are drained into a list as they arrive."""
    def __init__(self, ws, name):
        self.ws, self.name, self.frames = ws, name, []
        self._task = asyncio.create_task(self._drain())

    async def _drain(self):
        try:
            async for raw in self.ws:
                self.frames.append(json.loads(raw))
        except Exception:
            pass

    async def send(self, obj):
        await self.ws.send(obj if isinstance(obj, str) else json.dumps(obj))

    async def wait(self, mtype, pred=None, timeout=20):
        """Wait for a frame of mtype (optionally matching pred) and return it."""
        deadline = asyncio.get_event_loop().time() + timeout
        seen = 0
        while asyncio.get_event_loop().time() < deadline:
            while seen < len(self.frames):
                f = self.frames[seen]; seen += 1
                if f.get("type") == mtype and (pred is None or pred(f)):
                    return f
            await asyncio.sleep(0.05)
        return None

    def types(self):
        return [f["type"] for f in self.frames]

    async def editor_text(self, settle=1.2):
        """The shared editor's contents, rebuilt from every update seen.

        A CRDT document is the sum of its updates, not the last one, so this
        replays all of them into a fresh Doc. `settle` gives a broadcast that
        was triggered by the request just made time to arrive first.
        """
        await asyncio.sleep(settle)
        doc = Doc(); doc.get("content", type=Text)
        for f in self.frames:
            if f.get("type") in ("editor_sync", "editor_update"):
                update = (f.get("payload") or {}).get("update")
                if update:
                    doc.apply_update(base64.b64decode(update))
        return str(doc["content"])

    def close(self):
        self._task.cancel()


async def open_sock(code, token, name):
    ws = await websockets.connect(f"{WS}/ws/{code}?token={token}")
    s = Sock(ws, name)
    await s.wait("presence_state", timeout=15)
    return ws, s


async def main():
    async with httpx.AsyncClient(timeout=120.0) as c:
        print("\n== rooms ==")
        r = await c.post(f"{API}/rooms/")
        check("create room", r.status_code == 201, f"{r.status_code} {r.json().get('code')}")
        code = r.json()["code"]
        check("code uses unambiguous charset", all(ch in "BCDFGHJKLMNPQRSTVWXYZ23456789" for ch in code), code)
        check("lookup is case-insensitive", (await c.get(f"{API}/rooms/{code.lower()}")).status_code == 200)
        check("unknown room 404s", (await c.get(f"{API}/rooms/ZZZZZZ")).status_code == 404)

        r = await c.get(f"{API}/rooms/{code}")
        d = r.json()
        check("room detail shape", {"participants","online","current_problem"} <= set(d), sorted(d)[:6])

        print("\n== join ==")
        ada = (await c.post(f"{API}/rooms/{code}/join", json={"display_name":"Ada"})).json()
        grace = (await c.post(f"{API}/rooms/{code}/join", json={"display_name":"Grace"})).json()
        tok_a, tok_g = ada["token"], grace["token"]
        check("join returns a token", bool(tok_a) and bool(tok_g))
        check("empty name rejected", (await c.post(f"{API}/rooms/{code}/join", json={"display_name":""})).status_code == 422)
        check("50+ char name rejected", (await c.post(f"{API}/rooms/{code}/join", json={"display_name":"x"*51})).status_code == 422)

        print("\n== token security ==")
        other = (await c.post(f"{API}/rooms/")).json()["code"]
        async def refused(url):
            """True when the socket is turned away, whichever way the server does it.

            A socket with no token at all never reaches the route, so the
            handshake itself fails. A socket with a bad token is accepted and
            then closed with an application code: the server accepts first so
            the browser actually receives that code rather than a generic 1006.
            Either way the client does not get a usable connection."""
            try:
                async with websockets.connect(url) as ws:
                    try:
                        await asyncio.wait_for(ws.recv(), timeout=5)
                    except websockets.exceptions.ConnectionClosed:
                        pass
                    else:
                        return False
                    return ws.close_code == 4401
            except Exception:
                return True

        async def closed_with(url, expected):
            try:
                async with websockets.connect(url) as ws:
                    try:
                        await asyncio.wait_for(ws.recv(), timeout=5)
                    except websockets.exceptions.ConnectionClosed:
                        pass
                    return ws.close_code == expected
            except Exception:
                return False

        check("no token refused", await refused(f"{WS}/ws/{code}"))
        check("garbage token refused", await refused(f"{WS}/ws/{code}?token=abc.def"))
        check("tampered signature refused", await refused(f"{WS}/ws/{code}?token={tok_a[:-3]}xyz"))
        check("token replayed on another room refused", await refused(f"{WS}/ws/{other}?token={tok_a}"))
        # The close code has to survive the trip, or the client cannot tell a
        # dead seat from a dropped network and will retry a hopeless socket.
        check("bad token closes with 4401", await closed_with(f"{WS}/ws/{code}?token=abc.def", 4401))
        # 4404 is not reachable from a client: a token names its own room, so
        # a room that does not exist fails the signature check first.
        check("cross-room token closes with 4401", await closed_with(f"{WS}/ws/{other}?token={tok_a}", 4401))

        print("\n== websocket handshake ==")
        wsa, A = await open_sock(code, tok_a, "Ada")
        check("handshake frames in order", A.types()[:4] == ["connected","editor_sync","whiteboard_sync","presence_state"], A.types()[:4])
        check("identity echoed by server", A.frames[0]["payload"]["display_name"] == "Ada")
        ps = await A.wait("presence_state")
        check("presence_state lists Ada", [p["display_name"] for p in ps["payload"]["participants"]] == ["Ada"])

        wsg, G = await open_sock(code, tok_g, "Grace")
        ev = await A.wait("presence", lambda f: f["payload"]["display_name"] == "Grace")
        check("Ada sees Grace join", ev is not None)
        check("roster has both", ev and len(ev["payload"]["participants"]) == 2,
              ev and [p["display_name"] for p in ev["payload"]["participants"]])

        print("\n== forged messages are never relayed ==")
        for forged in ["set_problem", "submission_result", "run_result", "presence", "editor_sync"]:
            await G.send({"type": forged, "payload": {"title": "HACKED"}})
            e = await G.wait("error", lambda f: forged in f["payload"]["detail"], timeout=10)
            check(f"{forged} forgery rejected", e is not None)
        check("Ada never saw a forged frame",
              not any(f["type"] in ("set_problem","submission_result","run_result") for f in A.frames),
              [t for t in A.types() if t in ("set_problem","submission_result","run_result")])

        print("\n== malformed input ==")
        await G.send({"type":"editor_update","payload":{"update":"!!!not base64!!!"}})
        check("bad base64 rejected", await G.wait("error", lambda f: "base64" in f["payload"]["detail"], timeout=10) is not None)
        await G.send("not json at all")
        check("non-json rejected", await G.wait("error", lambda f: "JSON" in f["payload"]["detail"], timeout=10) is not None)
        await G.send({"type":"chat","payload":{"text":"   "}})
        check("blank chat rejected", await G.wait("error", lambda f: "empty" in f["payload"]["detail"].lower(), timeout=10) is not None)
        await G.send({"type":"chat","payload":"a string"})
        check("non-object payload rejected", await G.wait("error", lambda f: "object" in f["payload"]["detail"], timeout=10) is not None)

        print("\n== identity stamping ==")
        await G.send({"type":"chat","payload":{"text":"hello room","display_name":"IMPOSTOR","participant_id":"fake"}})
        m = await A.wait("chat")
        check("chat relayed to Ada", m is not None and m["payload"]["text"] == "hello room")
        check("server overrode spoofed name", m and m["payload"]["display_name"] == "Grace", m and m["payload"]["display_name"])
        check("server overrode spoofed id", m and m["payload"]["participant_id"] == grace["participant"]["id"])
        await G.send({"type":"cursor","payload":{"anchor":5,"head":9}})
        cur = await A.wait("cursor")
        check("cursor relayed with identity", cur and cur["payload"]["display_name"] == "Grace" and cur["payload"]["anchor"] == 5)

        print("\n== CRDT editor sync ==")
        doc = Doc(); doc.get("content", type=Text)
        doc.apply_update(base64.b64decode(A.frames[1]["payload"]["update"]))
        doc["content"] += "class Solution:\n    pass"
        await G.send({"type":"editor_update","payload":{"update": base64.b64encode(doc.get_update()).decode()}})
        got = await A.wait("editor_update")
        check("editor update relayed", got is not None)
        if got:
            mirror = Doc(); mirror.get("content", type=Text)
            mirror.apply_update(base64.b64decode(got["payload"]["update"]))
            check("text converged on the other client", "class Solution" in str(mirror["content"]), repr(str(mirror["content"]))[:45])
            check("sender attributed", got["payload"]["from"] == grace["participant"]["id"])

        print("\n== CRDT whiteboard sync ==")
        from pycrdt import Map
        bd = Doc(); bd.get("objects", type=Map)
        bd.apply_update(base64.b64decode(A.frames[2]["payload"]["update"]))
        bd["objects"]["shape-1"] = json.dumps({"kind":"rect","x":10})
        await G.send({"type":"whiteboard_update","payload":{"update": base64.b64encode(bd.get_update()).decode()}})
        wb = await A.wait("whiteboard_update")
        check("whiteboard update relayed", wb is not None)
        if wb:
            m2 = Doc(); m2.get("objects", type=Map)
            m2.apply_update(base64.b64decode(wb["payload"]["update"]))
            check("shape converged", "shape-1" in dict(m2["objects"]))

        print("\n== ping ==")
        await G.send({"type":"ping","payload":{}})
        check("pong", await G.wait("pong", timeout=10) is not None)

        print("\n== voice signalling ==")
        ada_id, grace_id = ada["participant"]["id"], grace["participant"]["id"]

        # Announcements go to the whole room, the sender included, so a client
        # can tell its own announcement landed.
        await A.send({"type":"voice","payload":{"kind":"join"}})
        ann = await G.wait("voice_join")
        check("voice join reaches the room",
              ann is not None and ann["payload"]["participant_id"] == ada_id,
              (ann or {}).get("payload"))
        check("voice join is stamped with the real name",
              ann is not None and ann["payload"]["display_name"] == "Ada")

        await G.send({"type":"voice","payload":{"kind":"hello"}})
        check("hello reaches the newcomer",
              (await A.wait("voice_hello"))["payload"]["participant_id"] == grace_id)

        # Addressed steps ride the same broadcast, so the "to" field has to
        # survive intact or no client can filter on it.
        await A.send({"type":"voice","payload":{"kind":"offer","to":grace_id,
                                                "data":{"sdp":"v=0 fake","type":"offer"}}})
        sig = await G.wait("voice_signal")
        check("offer is relayed to its target",
              sig is not None and sig["payload"]["to"] == grace_id
              and sig["payload"]["from"] == ada_id and sig["payload"]["kind"] == "offer",
              (sig or {}).get("payload"))
        check("offer carries its payload through",
              sig is not None and sig["payload"]["data"]["sdp"] == "v=0 fake")

        await G.send({"type":"voice","payload":{"kind":"ice","to":ada_id,
                                                "data":{"candidate":{"candidate":"a=x"}}}})
        ice = await A.wait("voice_signal", lambda f: f["payload"]["kind"] == "ice")
        check("ice is relayed", ice is not None and ice["payload"]["to"] == ada_id)

        await A.send({"type":"voice","payload":{"kind":"stream-everything"}})
        check("unknown voice step refused",
              (await A.wait("error", lambda f: "voice step" in f["payload"]["detail"])) is not None)

        await A.send({"type":"voice","payload":{"kind":"offer","data":{"sdp":"x"}}})
        check("signal without a target refused",
              (await A.wait("error", lambda f: "name the peer" in f["payload"]["detail"])) is not None)

        await A.send({"type":"voice","payload":{"kind":"offer","to":grace_id,"data":"not-an-object"}})
        check("signal with a non-object body refused",
              (await A.wait("error", lambda f: "carry an object" in f["payload"]["detail"])) is not None)

        await A.send({"type":"voice","payload":{"kind":"offer","to":grace_id,
                                                "data":{"sdp":"x" * 70_000}}})
        check("oversized signal refused",
              (await A.wait("error", lambda f: "too large" in f["payload"]["detail"])) is not None)

        await A.send({"type":"voice","payload":{"kind":"leave"}})
        check("voice leave reaches the room",
              (await G.wait("voice_leave"))["payload"]["participant_id"] == ada_id)

        print("\n== multi-tab presence ==")
        wsg2, G2 = await open_sock(code, tok_g, "Grace-tab2")
        online = (await c.get(f"{API}/rooms/{code}/online")).json()
        grace_row = [p for p in online if p["display_name"] == "Grace"]
        check("second tab counted, not duplicated", len(grace_row) == 1 and grace_row[0]["connections"] == 2, grace_row)
        before = len([f for f in A.frames if f["type"]=="presence"])
        await wsg2.close(); G2.close(); await asyncio.sleep(1.5)
        after = [f for f in A.frames if f["type"]=="presence"]
        check("closing one tab fires no leave", len(after) == before, f"{before} -> {len(after)}")
        online = (await c.get(f"{API}/rooms/{code}/online")).json()
        check("Grace still online after tab close", any(p["display_name"]=="Grace" for p in online), [p["display_name"] for p in online])

        await wsg.close(); G.close()
        ev = await A.wait("presence", lambda f: f["payload"]["event"] == "leave")
        check("last tab closing fires leave", ev is not None)
        await asyncio.sleep(0.5)
        online = (await c.get(f"{API}/rooms/{code}/online")).json()
        check("only Ada online now", [p["display_name"] for p in online] == ["Ada"], [p["display_name"] for p in online])

        print("\n== problems ==")
        r = await c.get(f"{API}/problems/search?q=two+sum&limit=3")
        check("search by title", r.status_code==200 and len(r.json())>0, [p["title"] for p in r.json()][:2])
        check("count easy", (await c.get(f"{API}/problems/count?difficulty=Easy")).json()["total"] > 500)
        check("bad difficulty 422", (await c.get(f"{API}/problems/search?difficulty=Spicy")).status_code == 422)
        check("limit capped", (await c.get(f"{API}/problems/search?limit=9999")).status_code == 422)
        rnd = await c.get(f"{API}/problems/random?difficulty=Easy")
        check("random problem", rnd.status_code==200 and rnd.json()["difficulty"]=="Easy", rnd.json().get("title") if rnd.status_code==200 else rnd.status_code)

        p1 = (await c.get(f"{API}/problems/1")).json()
        check("problem 1 is Two Sum", p1["title"] == "Two Sum")
        check("grading verdict present", p1.get("grading") is not None, p1.get("grading"))
        check("Two Sum gradable", p1["grading"]["supported"] is True)
        check("has python3 snippet", any(s["langSlug"]=="python3" for s in p1["code_snippets"]))
        check("has topic tags", len(p1["topic_tags"]) > 0, [t["name"] for t in p1["topic_tags"]][:3])
        check("problem 999999 404s", (await c.get(f"{API}/problems/999999")).status_code == 404)

        print("\n== set problem ==")
        r = await c.post(f"{API}/rooms/{code}/problem", json={"frontend_id": 1})
        check("set problem", r.status_code == 200)
        check("set_problem broadcast", await A.wait("set_problem", lambda f: f["payload"]["title"]=="Two Sum") is not None)
        rd = (await c.get(f"{API}/rooms/{code}")).json()
        check("room detail carries problem", rd["current_problem"] and rd["current_problem"]["title"]=="Two Sum")
        check("room detail carries grading", rd["current_problem"]["grading"]["supported"] is True)
        check("set unknown problem 404s", (await c.post(f"{API}/rooms/{code}/problem", json={"frontend_id": 999999})).status_code == 404)

        print("\n== language ==")
        # Language is room state, and switching it replaces the shared editor
        # with that language's starter code. Both halves matter: a switch that
        # leaves Python in the editor has not switched anything.
        r = await c.post(f"{API}/rooms/{code}/language", json={"language": "java"})
        check("switch language 200", r.status_code == 200 and r.json()["language"] == "java", r.text[:60])
        check("room reports the new language",
              (await c.get(f"{API}/rooms/{code}")).json()["current_language"] == "java")
        check("set_language broadcast", await A.wait("set_language") is not None)
        after = await A.editor_text()
        check("editor holds java starter code", "class Solution {" in after and "public" in after, after[:50])
        r = await c.post(f"{API}/rooms/{code}/language", json={"language": "brainfuck"})
        check("unsupported language 400", r.status_code == 400, r.status_code)
        await c.post(f"{API}/rooms/{code}/language", json={"language": "python"})
        back = await A.editor_text()
        check("switching back restores python", "def " in back and "class Solution:" in back, back[:50])

        print("\n== run ==")
        r = await c.post(f"{API}/rooms/{code}/run", json={"code":"print(sum([1,2,3]))","language":"python"})
        check("run python", r.status_code==200 and r.json()["stdout"].strip()=="6", r.json().get("stdout","").strip())
        check("run_result broadcast", await A.wait("run_result") is not None)
        r = await c.post(f"{API}/rooms/{code}/run", json={"code":"print(input())","stdin":"hi there"})
        check("run with stdin", r.json()["stdout"].strip()=="hi there", r.json()["stdout"].strip())
        r = await c.post(f"{API}/rooms/{code}/run", json={"code":"import sys;sys.stderr.write('oops');exit(3)"})
        check("stderr and exit code surfaced", "oops" in r.json()["stderr"] and r.json()["exit_code"]==3, (r.json()["stderr"][:20], r.json()["exit_code"]))
        check("alias python3 works", (await c.post(f"{API}/rooms/{code}/run", json={"code":"print(1)","language":"python3"})).status_code==200)
        check("unsupported language 400", (await c.post(f"{API}/rooms/{code}/run", json={"code":"x","language":"brainfuck"})).status_code==400)
        # A language Tandem offers but this runner does not have should be a
        # clean 400, not a confusing failure. Which language that is depends on
        # the backend: a Piston container only has what was installed into it,
        # while Paiza's hosted runner has every language Tandem offers, so
        # there is nothing to test and the case is skipped rather than faked.
        offered = {"python","javascript","typescript","java","c","c++","csharp",
                   "go","rust","ruby","kotlin","php","swift"}
        installed = set((await c.get(f"{API}/languages")).json()["languages"])
        absent = sorted(offered - installed)
        if absent:
            r = await c.post(f"{API}/rooms/{code}/run", json={"code":"x","language":absent[0]})
            check("uninstalled language 400", r.status_code==400, f"{absent[0]} -> {r.status_code}")
        else:
            skip("uninstalled language 400", "this runner has every language Tandem offers")
        check("empty code 422", (await c.post(f"{API}/rooms/{code}/run", json={"code":""})).status_code==422)
        r = await c.post(f"{API}/rooms/{code}/run", json={"code":"while True: pass"})
        check("infinite loop times out", r.status_code==200 and r.json()["timed_out"] is True, (r.json()["exit_code"], r.json()["signal"]))

        print("\n== submit ==")
        good = ("class Solution:\n    def twoSum(self, nums, target):\n        seen={}\n"
                "        for i,n in enumerate(nums):\n            if target-n in seen: return [seen[target-n],i]\n"
                "            seen[n]=i")
        res = (await c.post(f"{API}/rooms/{code}/submit", json={"code": good})).json()
        check("correct solution graded+passed", res["status"]=="graded" and res["passed"] is True, res["status"])
        check("every case passed", all(x["passed"] for x in res["results"]), [x["passed"] for x in res["results"]])
        check("results carry input and expected", res["results"][0]["input"] and res["results"][0]["expected"] is not None, res["results"][0])
        check("submission_result broadcast", await A.wait("submission_result") is not None)

        # Run-tests is the same grading over the same cases in the same order,
        # stopped early. So it must agree with Submit on a correct solution and
        # report honestly how much of the set it actually got through.
        good = {"code":"class Solution:\n    def twoSum(self, nums, target):\n        seen={}\n"
                       "        for i,n in enumerate(nums):\n            if target-n in seen: return [seen[target-n],i]\n"
                       "            seen[n]=i"}
        rt = (await c.post(f"{API}/rooms/{code}/run-tests", json=good)).json()
        check("run-tests grades", rt["status"]=="graded" and rt["passed"] is True, rt["status"])
        check("run-tests is labelled a run", rt["kind"]=="run", rt["kind"])
        check("run-tests only samples", 0 < rt["cases_run"] <= rt["cases_available"],
              f'{rt["cases_run"]} of {rt["cases_available"]}')
        check("run-tests results match cases_run", len(rt["results"])==rt["cases_run"])
        sub_full = (await c.post(f"{API}/rooms/{code}/submit", json=good)).json()
        check("submit runs at least as many cases as run-tests",
              sub_full["cases_run"] >= rt["cases_run"], f'{sub_full["cases_run"]} vs {rt["cases_run"]}')
        check("submit is labelled a submit", sub_full["kind"]=="submit", sub_full["kind"])
        check("run-tests prefix matches submit", 
              [r["input"] for r in rt["results"]] == [r["input"] for r in sub_full["results"]][:rt["cases_run"]])

        res = (await c.post(f"{API}/rooms/{code}/submit", json={"code":"class Solution:\n    def twoSum(self, nums, target):\n        return [9,9]"})).json()
        check("wrong answer not passed", res["status"]=="graded" and res["passed"] is False)

        # Correct, except it blows up whenever the first number is 3. Asserted
        # by property rather than by index: Submit runs the imported case set
        # where there is one, so neither how many cases there are nor what
        # order they come in is something this test should know.
        crash = ("class Solution:\n    def twoSum(self, nums, target):\n"
                 "        if nums[0]==3: raise ValueError('boom')\n"
                 "        seen={}\n"
                 "        for i,n in enumerate(nums):\n"
                 "            if target-n in seen: return [seen[target-n],i]\n"
                 "            seen[n]=i")
        res = (await c.post(f"{API}/rooms/{code}/submit", json={"code": crash})).json()
        triggered = [r for r in res["results"] if r["input"][0] and r["input"][0][0] == 3]
        others = [r for r in res["results"] if not (r["input"][0] and r["input"][0][0] == 3)]
        check("crash reported on every case that triggers it",
              bool(triggered) and all("boom" in (r["error"] or "") for r in triggered),
              f"{len(triggered)} triggering case(s)")
        check("crash isolated: other cases still ran and passed",
              bool(others) and any(r["passed"] for r in others),
              f"{sum(1 for r in others if r['passed'])}/{len(others)} other cases passed")

        stray = ("class Solution:\n    def twoSum(self, nums, target):\n        print('debug', nums)\n        seen={}\n"
                 "        for i,n in enumerate(nums):\n            if target-n in seen: return [seen[target-n],i]\n"
                 "            seen[n]=i")
        res = (await c.post(f"{API}/rooms/{code}/submit", json={"code": stray})).json()
        check("stray print does not break grading", res["passed"] is True, res["status"])
        check("stray print captured as stdout", "debug" in (res.get("stdout") or ""), (res.get("stdout") or "")[:30])

        res = (await c.post(f"{API}/rooms/{code}/submit", json={"code":"class Solution:\n    def twoSum(self, nums, target)\n        return 1"})).json()
        check("syntax error -> failed", res["status"]=="failed", res["status"])
        res = (await c.post(f"{API}/rooms/{code}/submit", json={"code":"class Solution:\n    def twoSum(self, nums, target):\n        while True: pass"})).json()
        check("infinite loop -> failed", res["status"]=="failed", str(res.get("detail"))[:50])
        res = (await c.post(f"{API}/rooms/{code}/submit", json={"code":"class Solution:\n    def twoSum(self, n, t):\n        return object()"})).json()
        check("unserialisable return handled", res["status"]=="graded" and not res["passed"], res["results"][0]["error"])

        print("\n== submit guards ==")
        fresh = (await c.post(f"{API}/rooms/")).json()["code"]
        check("submit with no problem 400s", (await c.post(f"{API}/rooms/{fresh}/submit", json={"code":"x"})).status_code == 400)

        print("\n== ungradable problem steers to Run ==")
        lru = await c.get(f"{API}/problems/146")
        if lru.status_code == 200:
            g = lru.json()["grading"]
            check("LRU Cache flagged ungradable", g["supported"] is False, (g["reason"] or "")[:65])
            await c.post(f"{API}/rooms/{code}/problem", json={"frontend_id": 146})
            res = (await c.post(f"{API}/rooms/{code}/submit", json={"code":"class LRUCache: pass"})).json()
            check("submit returns unsupported", res["status"]=="unsupported", res["status"])
            check("unsupported says why", bool(res.get("detail")), (res.get("detail") or "")[:60])
        else:
            check("fetch problem 146", False, lru.status_code)

        print("\n== persistence across reconnect ==")
        # Compared against what was actually on screen, not against a fixed
        # string: picking a problem now replaces the editor, so whichever
        # problem the suite last selected decides the contents. The property
        # worth asserting is that a reconnect returns the same document, not
        # that it contains any particular class name.
        before = await A.editor_text(settle=0.3)
        await wsa.close(); A.close(); await asyncio.sleep(1.5)
        wsa2, A2 = await open_sock(code, tok_a, "Ada-again")
        dd = Doc(); dd.get("content", type=Text)
        dd.apply_update(base64.b64decode(A2.frames[1]["payload"]["update"]))
        check("editor text survived full disconnect", str(dd["content"]) == before,
              repr(str(dd["content"]))[:45])
        bb = Doc(); bb.get("objects", type=Map)
        bb.apply_update(base64.b64decode(A2.frames[2]["payload"]["update"]))
        check("whiteboard survived full disconnect", "shape-1" in dict(bb["objects"]), list(dict(bb["objects"]))[:3])
        await wsa2.close(); A2.close()

        print("\n== contest problems ==")
        total = (await c.get(f"{API}/contests/count")).json()["total"]
        check("contest catalogue is populated", total > 0, total)

        listing = (await c.get(f"{API}/contests/search?limit=3")).json()
        check("contest search returns rows", len(listing) > 0 and "slug" in listing[0],
              listing[:1])

        if listing:
            cslug = listing[0]["slug"]
            detail = (await c.get(f"{API}/contests/{cslug}?language=python")).json()
            check("contest problem carries a statement and cases",
                  bool(detail["statement"]) and detail["case_count"] >= 5,
                  detail.get("case_count"))
            check("contest problem is gradable", detail["grading"]["supported"] is True)
            check("contest problem ships a python stub", "sys" in detail["starter_code"],
                  detail["starter_code"][:30])

            # A fresh room, so this cannot disturb the LeetCode checks above.
            croom = (await c.post(f"{API}/rooms/")).json()["code"]
            ctok = (await c.post(f"{API}/rooms/{croom}/join",
                                 json={"display_name": "Cara"})).json()["token"]
            wsc, C = await open_sock(croom, ctok, "Cara")

            r = await c.post(f"{API}/rooms/{croom}/contest-problem", json={"slug": cslug})
            check("set contest problem 200", r.status_code == 200, r.status_code)
            check("set_contest_problem broadcast", await C.wait("set_contest_problem") is not None)

            room_now = (await c.get(f"{API}/rooms/{croom}")).json()
            check("room reports the contest slug", room_now["current_contest_slug"] == cslug)
            check("room carries the contest problem", bool(room_now.get("current_contest")))
            check("the two problem kinds are exclusive", room_now["current_problem_id"] is None)

            seeded = await C.editor_text()
            check("editor seeded with the stdin stub", "sys" in seeded, seeded[:40])

            # Echo the first line back: wrong for the problem, but it proves
            # the program was run on the case's input rather than nothing.
            echo = "import sys\nprint(sys.stdin.readline().strip())\n"
            r = (await c.post(f"{API}/rooms/{croom}/run-tests", json={"code": echo})).json()
            check("contest Run grades a sample", r["status"] == "graded", r.get("status"))
            check("contest Run checks fewer cases than exist",
                  0 < r["cases_run"] < r["cases_available"],
                  f"{r.get('cases_run')} of {r.get('cases_available')}")
            check("contest Run is labelled run", r["kind"] == "run", r.get("kind"))
            check("contest case input is the stdin text", isinstance(r["results"][0]["input"], str),
                  type(r["results"][0]["input"]).__name__)

            sampled = r["cases_run"]
            r = (await c.post(f"{API}/rooms/{croom}/submit", json={"code": echo})).json()
            check("contest Submit checks more than Run",
                  r["cases_run"] > sampled, f"{r.get('cases_run')} > {sampled}")
            check("contest Submit is labelled submit", r["kind"] == "submit", r.get("kind"))

            # Switching language must swap the stub, or Run would compile the
            # previous language's program as the new one.
            await c.post(f"{API}/rooms/{croom}/language", json={"language": "go"})
            after = await C.editor_text()
            check("language switch swaps the contest stub",
                  "package main" in after, after[:40])
            check("the swapped stub keeps the same shape",
                  "func solve()" in after and "bufio" in after, after[:40])

            # The skeleton is the same three parts in every language: a token
            # reader, a solve to replace, and buffered output.
            from app.execution.stubs import STUBS, is_multi_test, stub_for

            missing = [name for name in STUBS if "solve" not in stub_for(name).lower()]
            check("every language's stub has a solve to fill in", not missing, missing)
            empty = [name for name in STUBS if not stub_for(name).strip()]
            check("every language's stub is non-empty", not empty, empty)
            check("an unknown language gets an empty editor, not a wrong stub",
                  stub_for("brainfuck") == "", repr(stub_for("brainfuck")))

            check("a case count in the statement is read as multi-case",
                  is_multi_test("The first line contains t -- the number of test cases."))
            check("a plain first line is not read as a case count",
                  not is_multi_test("The first line contains n, the length of the array."))

            # A multi-case problem gets the loop; a single-case one does not.
            looped = stub_for("python", multi_test=True)
            once = stub_for("python", multi_test=False)
            check("a multi-case problem gets a loop over the cases",
                  "for _ in range(int(nxt())):" in looped, looped.splitlines()[-3:])
            check("a single-case problem just calls solve once",
                  "for _ in range" not in once and "\nsolve()" in once, once.splitlines()[-3:])

            # Picking a LeetCode problem has to clear the contest one.
            await c.post(f"{API}/rooms/{croom}/problem", json={"frontend_id": 1})
            back = (await c.get(f"{API}/rooms/{croom}")).json()
            check("picking a LeetCode problem clears the contest one",
                  back["current_contest_slug"] is None and back["current_problem_id"] == 1,
                  (back.get("current_contest_slug"), back.get("current_problem_id")))

            await wsc.close(); C.close()

        print("\n== grading in other languages ==")
        # Valid Parentheses: one string in, a boolean out, and a correct
        # solution in four languages that have nothing else in common.
        lroom = (await c.post(f"{API}/rooms/")).json()["code"]
        await c.post(f"{API}/rooms/{lroom}/join", json={"display_name": "Lang"})
        vp = (await c.post(f"{API}/rooms/{lroom}/problem", json={"frontend_id": 20})).json()

        check("a problem lists the languages that can grade it",
              len(vp["gradable_languages"]) >= 8 and "python" in vp["gradable_languages"],
              vp["gradable_languages"])
        check("the list is not just Python",
              {"java", "go", "javascript"} <= set(vp["gradable_languages"]),
              sorted(vp["gradable_languages"]))

        SOLUTIONS = {
            "go": """func isValid(s string) bool {
	st := []byte{}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c == '(' || c == '[' || c == '{' {
			st = append(st, c)
		} else {
			if len(st) == 0 { return false }
			o := st[len(st)-1]; st = st[:len(st)-1]
			if c == ')' && o != '(' { return false }
			if c == ']' && o != '[' { return false }
			if c == '}' && o != '{' { return false }
		}
	}
	return len(st) == 0
}""",
            "javascript": """var isValid = function(s) {
    const st = [], p = {')':'(', ']':'[', '}':'{'};
    for (const c of s) {
        if (c === '(' || c === '[' || c === '{') st.push(c);
        else if (st.pop() !== p[c]) return false;
    }
    return st.length === 0;
};""",
            "ruby": """def is_valid(s)
  st = []
  p = { ')' => '(', ']' => '[', '}' => '{' }
  s.each_char { |c| '([{'.include?(c) ? st.push(c) : (return false if st.pop != p[c]) }
  st.empty?
end""",
        }
        for lang, source in SOLUTIONS.items():
            await c.post(f"{API}/rooms/{lroom}/language", json={"language": lang})
            got = (await c.post(f"{API}/rooms/{lroom}/submit", json={"code": source})).json()
            check(f"a correct {lang} solution passes every case",
                  got["status"] == "graded" and got["passed"],
                  f"{sum(1 for r in got['results'] if r['passed'])}/{len(got['results'])}")

        # A wrong answer has to read as a wrong answer, not as a broken feature.
        await c.post(f"{API}/rooms/{lroom}/language", json={"language": "go"})
        wrong = (await c.post(f"{API}/rooms/{lroom}/submit",
                              json={"code": "func isValid(s string) bool { return len(s)%2 == 0 }"})).json()
        check("a wrong answer in another language is graded, not failed",
              wrong["status"] == "graded" and not wrong["passed"]
              and any(r["passed"] for r in wrong["results"]),
              f"{sum(1 for r in wrong['results'] if r['passed'])}/{len(wrong['results'])}")

        broken = (await c.post(f"{API}/rooms/{lroom}/submit",
                               json={"code": "func isValid(s string) bool { not go }"})).json()
        check("code that will not compile reports the compiler's words",
              broken["status"] == "failed" and bool(broken.get("detail")),
              (broken["status"], (broken.get("detail") or "")[:40]))

        # The starter code LeetCode ships is annotated. Submitting it as-is
        # used to raise NameError on line 1 and grade nothing.
        await c.post(f"{API}/rooms/{lroom}/problem", json={"frontend_id": 1})
        await c.post(f"{API}/rooms/{lroom}/language", json={"language": "python"})
        annotated = (await c.post(f"{API}/rooms/{lroom}/submit", json={"code": (
            "class Solution:\n"
            "    def twoSum(self, nums: List[int], target: int) -> List[int]:\n"
            "        seen = {}\n"
            "        for i, v in enumerate(nums):\n"
            "            if target - v in seen: return [seen[target - v], i]\n"
            "            seen[v] = i\n"
            "        return []\n"
        )})).json()
        check("Python starter annotations do not break the harness",
              annotated["status"] == "graded",
              (annotated["status"], (annotated.get("detail") or "")[:50]))

        # An in-place problem's answer is the mutated argument, which the
        # imported cases record as null -- so everything would "pass".
        inplace = (await c.post(f"{API}/rooms/{lroom}/problem", json={"frontend_id": 75})).json()
        check("an in-place problem is refused rather than passed for free",
              not inplace["grading"]["supported"] and inplace["gradable_languages"] == [],
              (inplace["title"], inplace["grading"]["reason"]))

        print("\n== your own output comes back ==")

        # Whatever the code prints has to survive the run and come back
        # separately from the harness's own result lines, or the Output panel
        # has nothing to show on a problem that grades.
        await c.post(f"{API}/rooms/{lroom}/problem", json={"frontend_id": 20})

        PRINTERS = {
            "python": ("class Solution:\n"
                       "    def isValid(self, s):\n"
                       "        print('MARK', s)\n"
                       "        return False\n"),
            "javascript": ("var isValid = function(s) {\n"
                           "  console.log('MARK', s);\n"
                           "  return false;\n"
                           "};\n"),
            "go": ('func isValid(s string) bool {\n'
                   '\tfmt.Println("MARK", s)\n'
                   '\treturn false\n'
                   '}\n'),
            "java": ("class Solution {\n"
                     "    public boolean isValid(String s) {\n"
                     "        System.out.println(\"MARK \" + s);\n"
                     "        return false;\n"
                     "    }\n"
                     "}\n"),
        }
        for lang, source in PRINTERS.items():
            await c.post(f"{API}/rooms/{lroom}/language", json={"language": lang})
            out = (await c.post(f"{API}/rooms/{lroom}/run-tests", json={"code": source})).json()
            printed = (out.get("stdout") or "")
            check(f"a {lang} print reaches the output panel",
                  "MARK" in printed, printed[:40].replace("\n", " "))
            check(f"the {lang} result lines are not mixed into it",
                  "__TANDEM__" not in printed, printed[:40].replace("\n", " "))

        # Plain Run is the other path: the program gets stdin and whatever it
        # prints comes straight back.
        await c.post(f"{API}/rooms/{lroom}/language", json={"language": "python"})
        plain = (await c.post(f"{API}/rooms/{lroom}/run", json={
            "code": "import sys\nprint('echo:', sys.stdin.read().strip())\n",
            "language": "python",
            "stdin": "Perry",
        })).json()
        check("Run feeds stdin and returns what was printed",
              "echo: Perry" in (plain.get("stdout") or ""),
              (plain.get("stdout") or "")[:40])

        print("\n== what shape of answer a problem accepts ==")
        from app.services.answer_shape import (
            answer_is_ambiguous, answer_order_insensitive, canonical,
        )

        check("an example's wording does not loosen grading",
              not answer_order_insensitive(
                  "<p>Return the total.</p><p>Example 1:</p>"
                  "<p>Dishes can be prepared in any order</p>"))
        check("an order that must satisfy a condition stays order-sensitive",
              not answer_order_insensitive(
                  "<p>You may return the answer in any order that satisfies this.</p>"))
        check("an operation allowed in any order is not the answer",
              not answer_order_insensitive(
                  "<p>You may rearrange the columns in any order.</p>"))
        # Accounts Merge: the previous sentence ends "in sorted order", and
        # reading back past the full stop found "sorted" and called the whole
        # thing an operation.
        check("the sentence before does not decide this one",
              answer_order_insensitive(
                  "<p>The emails are in sorted order. The accounts themselves "
                  "can be returned in any order.</p>"))
        check("with any order you want reads the same as in any order",
              answer_order_insensitive("<p>Return the names with any order you want.</p>"))
        check("an answer allowed in any order is read as such",
              answer_order_insensitive("<p>You may return the answer in any order.</p>"))
        check("several correct answers is read as such",
              answer_is_ambiguous("<p>If there are multiple answers, return any of them.</p>"))
        check("any order is not read as several correct answers",
              not answer_is_ambiguous("<p>You may return the answer in any order.</p>"))
        check("canonical sorts at every depth",
              canonical([[3, 1], [2]]) == [[1, 3], [2]], canonical([[3, 1], [2]]))
        check("canonical orders mixed types without raising",
              canonical([1, "a", True]) is not None, canonical([1, "a", True]))

        # Two Sum says the answer may come back in any order. This solution
        # returns every pair the other way round, which used to fail all of them.
        await c.post(f"{API}/rooms/{lroom}/problem", json={"frontend_id": 1})
        await c.post(f"{API}/rooms/{lroom}/language", json={"language": "python"})
        reversed_pairs = (await c.post(f"{API}/rooms/{lroom}/submit", json={"code": (
            "class Solution:\n"
            "    def twoSum(self, nums, target):\n"
            "        seen = {}\n"
            "        for i, v in enumerate(nums):\n"
            "            if target - v in seen: return [i, seen[target - v]]\n"
            "            seen[v] = i\n"
            "        return []\n"
        )})).json()
        check("an answer built in the other order still passes",
              reversed_pairs["status"] == "graded" and reversed_pairs["passed"],
              f"{sum(1 for r in reversed_pairs['results'] if r['passed'])}"
              f"/{len(reversed_pairs['results'])}")

        # Gray Code accepts any valid sequence, so one stored expectation
        # cannot judge it.
        many = (await c.post(f"{API}/rooms/{lroom}/problem", json={"frontend_id": 89})).json()
        check("a problem with several correct answers is refused",
              not many["grading"]["supported"] and many["gradable_languages"] == [],
              (many["title"], many["grading"]["reason"][:60]))

        print("\n== meta ==")
        h = (await c.get(f"{API}/health")).json()
        check("health ok", h["status"]=="ok", h["checks"])
        check("languages lists python", "python" in (await c.get(f"{API}/languages")).json()["languages"])

    print(f"\n{'='*62}\n  {ok} passed, {fail} failed" + (f", {skipped} skipped" if skipped else ""))
    if failures:
        for f in failures: print(f"    - {f}")
    print('='*62)
    return 1 if fail else 0

sys.exit(asyncio.run(main()))
