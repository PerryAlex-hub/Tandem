# Tests

`e2e.py` exercises the whole backend against a **live stack** — it is not a unit
test suite and needs Redis, Piston and the LeetCode API running, plus a seeded
problem catalog.

```bash
docker compose up -d
cd backend
python -m app.scripts.install_runtimes      # once, installs Python into Piston
uvicorn app.main:app                        # in another terminal
python tests/e2e.py
```

It covers room creation, join and token issuing, token forgery and replay,
the websocket handshake, forged-message rejection, identity stamping, CRDT
editor and whiteboard convergence, multi-tab presence, problem search and
grading verdicts, Run (stdin, stderr, timeouts, bad languages) and Submit
(correct, wrong, crashing, stray prints, syntax errors, timeouts, ungradable
problems), plus persistence across a full disconnect.

Exit code is non-zero if anything fails.
