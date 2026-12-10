import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ApiError, api } from "../lib/api";
import { readRememberedName, rememberName, writeSeat } from "../lib/session";
import { Button, CodeCells, Field, Input, Kbd, Label } from "../components/ui/primitives";
import { ThemeToggle } from "../components/shell/ThemeToggle";
import { Wordmark } from "../components/shell/Wordmark";
import "./landing.css";

const CODE_LENGTH = 6;
/* Matches the backend's alphabet in room_service.py: no vowels, no 0/O/1/I,
   so a code read aloud cannot be mistyped. */
const CODE_ALPHABET = /^[BCDFGHJKLMNPQRSTVWXYZ23456789]*$/;

export function LandingPage() {
  const navigate = useNavigate();
  const [name, setName] = useState(readRememberedName);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // Surfaces a dead backend or a stopped container up front, rather than
  // letting the first click fail mysteriously.
  const health = useQuery({
    queryKey: ["health"],
    queryFn: api.health,
    retry: false,
    refetchInterval: 30_000,
  });

  useEffect(() => {
    if (!name) nameRef.current?.focus();
  }, [name]);

  /** Join an existing room, then navigate into it holding the seat. */
  const join = useMutation({
    mutationFn: async ({ roomCode, displayName }: { roomCode: string; displayName: string }) => {
      const seat = await api.joinRoom(roomCode, displayName);
      return seat;
    },
    onSuccess: (seat) => {
      rememberName(name);
      writeSeat({ token: seat.token, participant: seat.participant, roomCode: seat.room_code });
      navigate({ to: "/r/$code", params: { code: seat.room_code } });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Could not join that room."),
  });

  /** Create a room and immediately take the first seat in it. */
  const create = useMutation({
    mutationFn: async (displayName: string) => {
      const room = await api.createRoom();
      const seat = await api.joinRoom(room.code, displayName);
      return seat;
    },
    onSuccess: (seat) => {
      rememberName(name);
      writeSeat({ token: seat.token, participant: seat.participant, roomCode: seat.room_code });
      navigate({ to: "/r/$code", params: { code: seat.room_code } });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Could not create a room."),
  });

  const busy = join.isPending || create.isPending;
  const trimmedName = name.trim();
  const nameValid = trimmedName.length >= 1 && trimmedName.length <= 50;
  const codeComplete = code.length === CODE_LENGTH;

  function onCodeChange(raw: string) {
    const next = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LENGTH);
    if (CODE_ALPHABET.test(next)) {
      setCode(next);
      setError(null);
    }
  }

  function submitJoin() {
    if (!nameValid) return setError("Enter a display name first.");
    if (!codeComplete) return setError("A room code is six characters.");
    setError(null);
    join.mutate({ roomCode: code, displayName: trimmedName });
  }

  function submitCreate() {
    if (!nameValid) return setError("Enter a display name first.");
    setError(null);
    create.mutate(trimmedName);
  }

  const offline = health.isError;
  const degraded = health.data?.status === "degraded";

  return (
    <div className="landing dotgrid">
      <header className="landing__bar hair-b">
        <Wordmark />
        <div className="landing__barright">
          <ServiceDot health={health.data} offline={offline} />
          <ThemeToggle />
        </div>
      </header>

      <main className="landing__main">
        <div className="landing__col">
          {/* ── Pitch ─────────────────────────────────────────────────── */}
          <section className="landing__hero">
            <p className="landing__eyebrow label">Collaborative coding rooms</p>
            <h1 className="landing__title">
              Two people,
              <br />
              one keyboard.
            </h1>
            <p className="landing__lede">
              A shared editor, a shared whiteboard and a sandboxed runner. Open a room, send the code,
              work the problem together. No accounts.
            </p>
            <ul className="landing__facts">
              <li>
                <span className="landing__factnum tnum">4,068</span>
                <Label>problems</Label>
              </li>
              <li>
                <span className="landing__factnum tnum">0</span>
                <Label>sign-ups</Label>
              </li>
              <li>
                <span className="landing__factnum">CRDT</span>
                <Label>conflict-free</Label>
              </li>
            </ul>
          </section>

          {/* ── Form ──────────────────────────────────────────────────── */}
          <section className="landing__panel">
            <div className="landing__panelhead hair-b">
              <Label>Get started</Label>
            </div>

            <div className="landing__form">
              <Field label="Display name" hint="How the room sees you.">
                <Input
                  ref={nameRef}
                  value={name}
                  maxLength={50}
                  placeholder="Ada"
                  autoComplete="nickname"
                  onChange={(e) => {
                    setName(e.target.value);
                    setError(null);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && (codeComplete ? submitJoin() : submitCreate())}
                />
              </Field>

              <Button variant="primary" onClick={submitCreate} loading={create.isPending} disabled={busy || offline}>
                Open a new room
              </Button>

              <div className="landing__or">
                <span className="hair-t" />
                <Label>or join one</Label>
                <span className="hair-t" />
              </div>

              <div className="landing__joinrow">
                <div className="landing__codewrap">
                  <input
                    className="landing__codeinput"
                    value={code}
                    onChange={(e) => onCodeChange(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && submitJoin()}
                    onPaste={(e) => {
                      e.preventDefault();
                      onCodeChange(e.clipboardData.getData("text"));
                    }}
                    inputMode="text"
                    autoCapitalize="characters"
                    spellCheck={false}
                    aria-label="Room code"
                    maxLength={CODE_LENGTH}
                  />
                  <span className="landing__codecells" aria-hidden="true">
                    {Array.from({ length: CODE_LENGTH }).map((_, i) => (
                      <span
                        className="landing__codecell"
                        key={i}
                        data-filled={i < code.length || undefined}
                        data-cursor={i === code.length || undefined}
                      >
                        {code[i] ?? ""}
                      </span>
                    ))}
                  </span>
                </div>
                <Button onClick={submitJoin} loading={join.isPending} disabled={busy || offline || !codeComplete}>
                  Join
                </Button>
              </div>

              <p className="landing__hint">
                <Kbd>Enter</Kbd> to {codeComplete ? "join" : "open a room"}
              </p>

              {error && (
                <p className="landing__error" role="alert">
                  {error}
                </p>
              )}

              {offline && (
                <p className="landing__error" role="alert">
                  Cannot reach the backend at the configured address. Start it with{" "}
                  <code>uvicorn app.main:app</code>.
                </p>
              )}

              {degraded && !offline && (
                <p className="landing__warn" role="status">
                  Some services are down — rooms will open but code may not run.{" "}
                  {Object.entries(health.data!.checks)
                    .filter(([, c]) => !c.ok)
                    .map(([name]) => name)
                    .join(", ")}{" "}
                  unreachable.
                </p>
              )}
            </div>
          </section>
        </div>

        <footer className="landing__foot">
          <Label>How a room works</Label>
          <ol className="landing__steps">
            {[
              ["01", "Open a room", "You get a six-character code. That code is the invitation."],
              ["02", "Pick a problem", "Search 4,068 of them, or roll the dice. Everyone sees it at once."],
              ["03", "Work it together", "One editor, one whiteboard, live cursors. No merge conflicts, ever."],
              ["04", "Run it for real", "Code executes in a sandbox. Results land for the whole room."],
            ].map(([n, title, body]) => (
              <li key={n} className="landing__step">
                <span className="landing__stepnum tnum">{n}</span>
                <h3 className="landing__steptitle">{title}</h3>
                <p className="landing__stepbody">{body}</p>
              </li>
            ))}
          </ol>
        </footer>
      </main>
    </div>
  );
}

/** A square status lamp for backend reachability. */
function ServiceDot({
  health,
  offline,
}: {
  health: { status: string; checks: Record<string, { ok: boolean }> } | undefined;
  offline: boolean;
}) {
  const tone = offline ? "down" : health?.status === "ok" ? "up" : health ? "warn" : "idle";
  const text = offline ? "offline" : health?.status === "ok" ? "all systems" : health ? "degraded" : "checking";

  return (
    <span className="svcdot" data-tone={tone} title={`Backend: ${text}`}>
      <span className="svcdot__lamp" />
      <Label>{text}</Label>
    </span>
  );
}

/** Re-exported so the root route can show the same code-cell treatment. */
export { CodeCells };
