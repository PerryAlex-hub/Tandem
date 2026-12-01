# Tandem

Collaborative coding rooms. Create a room, share the code, and work through a
problem together: one shared editor, one shared whiteboard, and sandboxed code
execution whose results everyone sees.

There are no accounts. A room code is the invitation and a signed token is your
identity inside it, the way a video-call link works.

---

## How it fits together

```
  browser ──REST──►  FastAPI  ──►  Postgres     rooms, participants, problems, snapshots
     │                  │
     └──WebSocket───────┤     ──►  Redis        pub/sub fan-out + hot CRDT cache
                        │
                        ├────────►  Piston      sandboxed code execution
                        └────────►  leetcode-api  problem source
```

**Why Redis sits in the middle.** Every room message is published to
`room:{code}:broadcast` rather than pushed straight to the local sockets. That
gets the message to clients attached to other uvicorn workers, and it gives
each room one ordered stream of events.

That stream is also where collaborative document updates are *applied*. If each
worker only folded in the updates arriving on its own sockets, the server-side
editor and whiteboard would silently drift apart as soon as there was more than
one worker. Applying in the subscriber means every worker sees every update, in
the same order. CRDTs converge regardless of order, so the result is identical
everywhere.

**Three storage tiers for documents.** Memory holds the live `pycrdt` doc;
Redis holds a hot copy written on every update and shared across workers;
Postgres holds a snapshot flushed every 30 seconds, on shutdown, and when a
room's last socket closes. A room idle on a worker is released from memory and
rebuilt from Redis or Postgres next time someone connects.

---

## Running it

### 1. Support services

```bash
docker compose up -d
```

That starts Redis, Piston and the LeetCode API.

### 2. Install a language runtime

A fresh Piston container has **no languages installed**, so this step is not
optional — without it, Run and Submit report that no runtime is available.

```bash
cd backend
python -m app.scripts.install_runtimes          # python
python -m app.scripts.install_runtimes python java javascript
```

Check what landed with `GET /languages`.

### 3. Backend

```bash
cd backend
python -m venv .venv && .venv\Scripts\activate   # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env                              # then fill in DATABASE_URL and SECRET_KEY
alembic upgrade head
python -m app.scripts.seed_problem_catalog         # one-off, pulls the problem list
uvicorn app.main:app --reload
```

Interactive API docs: <http://127.0.0.1:8000/docs>

### 4. Check the wiring

`GET /health` reports on each dependency separately, so a blank failure in the
frontend can be traced to whichever container is not up.

```json
{
  "status": "ok",
  "checks": {
    "redis":  { "ok": true },
    "piston": { "ok": true, "languages": ["python"] }
  }
}
```

---

## Configuration

Copy `backend/.env.example` to `backend/.env`.

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | — | Required. Must use the `postgresql+asyncpg://` driver. |
| `SECRET_KEY` | `dev-only-change-me` | Signs participant tokens. **Change it.** |
| `TOKEN_TTL_MINUTES` | `1440` | How long a participant token stays valid. |
| `CORS_ORIGINS` | `http://localhost:3000,...` | Comma-separated frontend origins. |
| `REDIS_URL` | `redis://127.0.0.1:6379/0` | |
| `PISTON_BASE` | `http://127.0.0.1:2000` | |
| `LEETCODE_API_BASE` | `http://127.0.0.1:3001` | |
| `DB_ECHO` | `false` | Log every SQL statement. |
| `EXECUTION_TIMEOUT_MS` | `8000` | Wall-clock limit per run. |

Generate a secret with:

```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

---

## REST API

### Rooms

| | | |
|---|---|---|
| `POST` | `/rooms/` | Create a room. Returns its code. |
| `GET` | `/rooms/{code}` | The whole room in one call: problem, roster, who is online. |
| `POST` | `/rooms/{code}/join` | Join. **Returns your token.** |
| `GET` | `/rooms/{code}/participants` | Everyone who has ever joined. |
| `GET` | `/rooms/{code}/online` | Who has a socket open right now. |
| `POST` | `/rooms/{code}/problem` | Set the room's problem. Broadcasts `set_problem`. |
| `POST` | `/rooms/{code}/run` | Run code with your own stdin. Broadcasts `run_result`. |
| `POST` | `/rooms/{code}/submit` | Grade against the examples. Broadcasts `submission_result`. |

### Problems

| | | |
|---|---|---|
| `GET` | `/problems/search?q=&difficulty=&limit=&offset=` | Search the catalog. |
| `GET` | `/problems/count?q=&difficulty=` | Total matches, for pagination. |
| `GET` | `/problems/random?difficulty=` | A random problem. |
| `GET` | `/problems/{frontend_id}` | Full problem: description, examples, starter code. |

### Meta

`GET /health` · `GET /languages`

---

## The join flow

```js
// 1. Create or join a room
const { token, participant, room_code } =
  await fetch(`${API}/rooms/${code}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ display_name: "Ada" }),
  }).then(r => r.json());

// 2. Keep the token. It is your identity for this room.
sessionStorage.setItem("tandem_token", token);

// 3. Open the socket with it
const ws = new WebSocket(`${WS}/ws/${room_code}?token=${token}`);
```

The token is signed with `SECRET_KEY` and names both the participant and the
room, so it cannot be edited by the client or replayed against another room.

---

## WebSocket protocol

`ws://127.0.0.1:8000/ws/{room_code}?token={token}`

Every frame is `{ "type": ..., "payload": { ... } }`.

### Server → client

| Type | When | Payload |
|---|---|---|
| `connected` | immediately | `room_code`, `participant_id`, `display_name` |
| `editor_sync` | on connect | `update` — base64 CRDT state for the editor |
| `whiteboard_sync` | on connect | `update` — base64 CRDT state for the board |
| `presence_state` | on connect | `participants[]` — who is online now |
| `presence` | someone joins/leaves | `event`, `participant_id`, `display_name`, `participants[]` |
| `editor_update` | someone types | `update`, `from` |
| `whiteboard_update` | someone draws | `update`, `from` |
| `cursor` | someone moves | `participant_id`, `display_name`, `anchor`, `head` |
| `chat` | someone sends | `participant_id`, `display_name`, `text` |
| `set_problem` | problem chosen | the full problem |
| `run_result` | someone runs | `stdout`, `stderr`, `exit_code`, `timed_out` |
| `submission_result` | someone submits | see **Submit** below |
| `pong` | you sent `ping` | `{}` |
| `error` | your message was rejected | `detail` — sent to you alone |

### Client → server

Only these are accepted. Anything else gets an `error` back and is **never**
relayed — the server will not let one client forge a `set_problem` or a
`submission_result` and lie to the room. On `cursor` and `chat`, the server
stamps your identity on the message itself rather than trusting the payload.

| Type | Payload |
|---|---|
| `editor_update` | `{ update }` — base64 CRDT update |
| `whiteboard_update` | `{ update }` — base64 CRDT update |
| `cursor` | `{ anchor, head }` |
| `chat` | `{ text }` — trimmed to 2000 chars |
| `ping` | `{}` |

### Close codes

| Code | Meaning |
|---|---|
| `4401` | Token missing, malformed, forged, expired, or for another room |
| `4403` | Valid token, but that participant does not belong to this room |
| `4404` | No such room |

Opening a second tab does not re-announce you: presence counts sockets per
participant, so a reconnect is silent and `leave` only fires when your last
socket closes.

---

## Run vs Submit

These are two different things, and the difference matters.

**Run** is the dependable one. You supply the code, the language and the stdin;
you get back raw stdout, stderr and the exit code. It needs nothing from the
problem, so it works for every problem and every installed language.

```json
POST /rooms/{code}/run
{ "code": "print(sum([1,2,3]))", "language": "python", "stdin": "" }
```

**Submit** auto-grades against the problem's worked examples — and it cannot
always do that. LeetCode publishes no machine-readable test cases. The inputs
come from `exampleTestcases` (one value per line, with no separator between
cases, so they have to be sliced by parameter count) and the expected outputs
exist only as text inside the description HTML. Parsing prose has a long tail
of failures: design problems, tree and linked-list inputs in LeetCode's own
serialised format, in-place mutation problems, answers valid in any order.

So rather than report those as wrong answers, Tandem decides up front whether a
problem is gradable. Every problem response carries the verdict:

```json
"grading": {
  "supported": false,
  "reason": "Inputs for Binary Tree problems use a serialised format Tandem cannot rebuild yet."
}
```

**Use this in the frontend:** when `supported` is false, hide Submit and point
the user at Run.

A submission comes back as one of three statuses:

| `status` | Meaning |
|---|---|
| `graded` | Ran and every example was compared. Check `passed` and `results[]`. |
| `failed` | Ran but crashed, timed out, or produced unusable output. See `detail`. |
| `unsupported` | Not auto-gradable. `detail` says why. Offer Run instead. |

Each test case is run in isolation, so a crash on case 3 still reports cases 1
and 2. Float answers are compared to a 1e-5 tolerance, matching LeetCode. Any
`print()` you leave in your own code is separated out into `stdout` instead of
corrupting the results.

---

## Project layout

```
backend/app/
  api/routes/      rooms.py, problems.py, ws.py
  core/
    config.py           settings from .env
    security.py         signed participant tokens (HMAC-SHA256)
    presence.py         who is online, in Redis, counted per socket
    connection_manager.py  Redis pub/sub fan-out; applies CRDT updates
    crdt_manager.py     shared memory/Redis/Postgres document tiering
    document_manager.py the editor doc      (pycrdt Text)
    board_manager.py    the whiteboard doc  (pycrdt Map)
    snapshot_flush.py   30-second persistence loop
  db/              engine, session, declarative base
  execution/
    signature.py        find the method to call in the starter code
    testcases.py        read example inputs and expected outputs
    harness.py          wrap submitted code in a runnable script
  models/          Room, Participant, Problem, ProblemCatalog, DocumentSnapshot
  schemas/         Pydantic request/response shapes
  services/        room, participant, problem, catalog, snapshot, submission, piston
  scripts/
    seed_problem_catalog.py   one-off catalog import
    install_runtimes.py       install languages into Piston
```

---

## Not done yet

- **No automated tests.** The logic that most deserves them is
  `execution/` and `submission_service` — pure functions, easy to cover.
- **No rate limiting on Run/Submit.** Both reach Piston on an unauthenticated
  endpoint, so a room could be used to hammer it.
- **Rooms never expire.** Nothing reaps old rooms, participants or snapshots.
- **No backend Dockerfile**, so the app itself is not in compose yet.
- **Submit is Python-only.** The harness generator only emits Python; Run
  handles every installed language.
- **Grading skips whole categories** of problem rather than supporting them.
  Serialising trees and linked lists is the single biggest win available here.
- **Frontend.** Not started.
