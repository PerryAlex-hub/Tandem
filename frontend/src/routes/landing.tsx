"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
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
  const router = useRouter();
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

  /* The catalogue size, read from the backend rather than written into the
     page. It was hard-coded at 4,068 and had been wrong ever since the
     premium-only problems were dropped from the catalogue; a number on a
     landing page that nobody owns is a number that quietly goes stale. */
  const catalogue = useQuery({
    queryKey: ["problem-count"],
    queryFn: async () => {
      // Two catalogues, one number: interview problems and contest problems
      // are both pickable from the same place, so both are counted here.
      const [interview, contest] = await Promise.all([api.countProblems({}), api.countContests({})]);
      return { total: interview.total + contest.total };
    },
    staleTime: 60 * 60 * 1000,
    retry: false,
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
      router.push(`/r/${seat.room_code}`);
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
      router.push(`/r/${seat.room_code}`);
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

  /* Until the count arrives the sentence reads without it, rather than
     flashing a placeholder number that is wrong for a moment. */
  const problemCount = catalogue.data?.total;
  const problemsPhrase = problemCount ? `${problemCount.toLocaleString()} problems` : "the catalogue";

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
              Share a room,
              <br />
              not a screen.
            </h1>
            <p className="landing__lede">
              Send the six-character code. Everyone lands in the same editor, the same board and the
              same call. Nothing to install, nothing to sign up for.
            </p>
          </section>

          {/* What is actually in a room, named plainly. A sibling of the hero
              rather than part of it, so that on a narrow screen the form can
              come first and the features read underneath it. */}
          <section className="landing__spec">
            <ul className="landing__kit">
              <li>
                <span className="landing__kittag">editor</span>
                <span>One document, live cursors, and any of thirteen languages.</span>
              </li>
              <li>
                <span className="landing__kittag">voice</span>
                <span>Talk it through. Your browser’s microphone, peer to peer.</span>
              </li>
              <li>
                <span className="landing__kittag">board</span>
                <span>Trees, graphs, DP tables and call stacks, from notation.</span>
              </li>
              <li>
                <span className="landing__kittag">runner</span>
                <span>Run against the real test set, not just the examples.</span>
              </li>
              <li>
                <span className="landing__kittag">catalogue</span>
                {/* Reads as a sentence either way. A placeholder dash where a
                    number belongs just looks like something failed. */}
                <span>
                  {problemCount ? (
                    <>
                      <span className="tnum">{problemCount.toLocaleString()}</span> problems,
                      searchable, or roll the dice.
                    </>
                  ) : (
                    "Searchable by title, or roll the dice for one."
                  )}
                </span>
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
                  Cannot reach the server right now. It may be waking up — give it a minute and try
                  again.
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
              ["02", "Pick a problem", `Search ${problemsPhrase}, or roll the dice. Everyone lands on it at once.`],
              ["03", "Work it together", "One editor, live cursors, voice, and a board for the diagram."],
              ["04", "Run it for real", "Code runs in a sandbox against the real tests, for the whole room."],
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
