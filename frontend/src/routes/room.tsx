"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ApiError, api } from "../lib/api";
import { clearSeat, readRememberedName, readSeat, rememberName, writeSeat } from "../lib/session";
import { useRoomSocket } from "../hooks/useRoomSocket";
import { extensionFor, languageLabel, starterFor } from "../lib/languages";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import type { Problem, RunResult } from "../lib/types";
import { Button, EmptyState, Field, IconButton, Input, Label, Panel, Spinner, Tabs } from "../components/ui/primitives";
import { Split } from "../components/ui/Split";
import {
  BoardIcon,
  BoltIcon,
  CodeIcon,
  CollapseIcon,
  ExpandIcon,
  PlayIcon,
  ProblemIcon,
} from "../components/ui/icons";
import { TopBar } from "../components/shell/TopBar";
import { StatusBar } from "../components/shell/StatusBar";
import { Wordmark } from "../components/shell/Wordmark";
import { ProblemPane } from "../components/problem/ProblemPane";
import { ProblemPicker, type Picked } from "../components/problem/ProblemPicker";
import { CodeEditor } from "../components/workspace/CodeEditor";
import { RunOutput, SubmissionOutput } from "../components/workspace/ConsolePane";
import { Whiteboard } from "../components/board/Whiteboard";
import { ChatPane } from "../components/presence/ChatPane";
import "./room.css";

/* Mirrors RUN_SAMPLE_SIZE in backend/app/services/submission_service.py.
   Only used for wording a tooltip; the server decides the real number and
   reports it back as cases_run. */
const RUN_SAMPLE = 3;

type ConsoleTab = "run" | "tests";
type SideTab = "board" | "chat";

/* The three regions of the workspace. Each can be hidden independently, so
   the rail is a set of switches rather than a single-choice focus mode: you
   can drop the problem text and keep editor and board side by side, which is
   the layout you actually want once you have read the question. */
type Pane = "problem" | "editor" | "board";

const PANES: { id: Pane; label: string; key: string; icon: typeof BoardIcon }[] = [
  { id: "problem", label: "Problem", key: "1", icon: ProblemIcon },
  { id: "editor", label: "Editor", key: "2", icon: CodeIcon },
  { id: "board", label: "Board", key: "3", icon: BoardIcon },
];

const PANE_KEYS: Record<string, Pane | null> = {
  "1": "problem",
  "2": "editor",
  "3": "board",
  "0": null,
};

export function RoomPage({ code }: { code: string }) {
  /* Codes are generated and stored uppercase, but a URL typed or pasted by
     hand may not be, and a room link is meant to be readable down a phone
     line. Normalising here means `/r/abc234` and `/r/ABC234` are one room, in
     the seat lookup and in every request made from this page. */
  const roomCode = decodeURIComponent(code).toUpperCase();
  const [seat, setSeat] = useState(() => readSeat(roomCode));

  // Without a seat for this room, the join gate runs first. This is the case
  // when someone opens a shared link cold.
  if (!seat) {
    return <JoinGate roomCode={roomCode} onSeated={setSeat} />;
  }

  return (
    <RoomWorkspace
      roomCode={roomCode}
      token={seat.token}
      selfId={seat.participant.id}
      onEvicted={() => {
        clearSeat(roomCode);
        setSeat(null);
      }}
    />
  );
}

/* ── Join gate ───────────────────────────────────────────────────────────── */

function JoinGate({
  roomCode,
  onSeated,
}: {
  roomCode: string;
  onSeated: (seat: ReturnType<typeof readSeat>) => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(readRememberedName);
  const [error, setError] = useState<string | null>(null);

  // Confirm the room exists before asking for a name, so a dead link fails
  // immediately rather than after someone has typed.
  const room = useQuery({
    queryKey: ["room", roomCode, "exists"],
    queryFn: () => api.getRoom(roomCode),
    retry: false,
  });

  const join = useMutation({
    mutationFn: (displayName: string) => api.joinRoom(roomCode, displayName),
    onSuccess: (response) => {
      rememberName(name);
      const seat = { token: response.token, participant: response.participant, roomCode: response.room_code };
      writeSeat(seat);
      onSeated(seat);
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Could not join."),
  });

  const missing = room.isError && room.error instanceof ApiError && room.error.status === 404;

  return (
    <div className="gate dotgrid">
      <div className="gate__card">
        <div className="gate__head hair-b">
          <Wordmark />
        </div>

        <div className="gate__body">
          {room.isLoading ? (
            <div className="gate__loading">
              <Spinner />
              <Label>Looking up the room</Label>
            </div>
          ) : missing ? (
            <>
              <p className="gate__eyebrow label">Room not found</p>
              <h1 className="gate__title">{roomCode}</h1>
              <p className="gate__body-text">
                That room does not exist, or it was never created. Check the code and try again.
              </p>
              <Button variant="primary" onClick={() => router.push("/")}>
                Back to start
              </Button>
            </>
          ) : room.isError ? (
            <>
              <p className="gate__eyebrow label">Cannot reach the backend</p>
              <p className="gate__body-text">{(room.error as Error).message}</p>
              <Button onClick={() => room.refetch()}>Try again</Button>
            </>
          ) : (
            <>
              <p className="gate__eyebrow label">Joining room</p>
              <h1 className="gate__title">{roomCode}</h1>
              <p className="gate__body-text">
                {room.data?.online.length
                  ? `${room.data.online.map((p) => p.display_name).join(", ")} ${room.data.online.length === 1 ? "is" : "are"} already here.`
                  : "You will be the first one in."}
              </p>

              <form
                className="gate__form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const trimmed = name.trim();
                  if (!trimmed) return setError("Enter a display name.");
                  setError(null);
                  join.mutate(trimmed);
                }}
              >
                <Field label="Display name" invalid={Boolean(error)} hint={error ?? undefined}>
                  <Input
                    value={name}
                    onChange={(event) => {
                      setName(event.target.value);
                      setError(null);
                    }}
                    maxLength={50}
                    placeholder="Ada"
                    autoFocus
                    autoComplete="nickname"
                  />
                </Field>
                <Button variant="primary" type="submit" loading={join.isPending}>
                  Take a seat
                </Button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── Workspace ───────────────────────────────────────────────────────────── */

function RoomWorkspace({
  roomCode,
  token,
  selfId,
  onEvicted,
}: {
  roomCode: string;
  token: string;
  selfId: string;
  onEvicted: () => void;
}) {
  const {
    socket,
    state,
    latency,
    presence,
    voice,
    cursors,
    chat,
    problem,
    setProblem,
    contestProblem,
    setContestProblem,
    lastRun,
    setLastRun,
    lastSubmission,
    setLastSubmission,
    notices,
    fatal,
    language,
    setLanguage,
  } = useRoomSocket(roomCode, token);

  const [consoleTab, setConsoleTab] = useState<ConsoleTab>("tests");
  const [sideTab, setSideTab] = useState<SideTab>("board");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [stdin, setStdin] = useState("");
  const [showStdin, setShowStdin] = useState(false);
  const [caret, setCaret] = useState<{ line: number; column: number } | null>(null);
  /* Panes currently collapsed to the rail. Never all three — the last one
     standing stays, because a workspace showing nothing is not a state anyone
     is trying to reach. */
  const [hidden, setHidden] = useState<Pane[]>([]);

  const isHidden = useCallback((pane: Pane) => hidden.includes(pane), [hidden]);

  const togglePane = useCallback((pane: Pane) => {
    setHidden((current) =>
      current.includes(pane)
        ? current.filter((id) => id !== pane)
        : current.length >= PANES.length - 1
          ? current
          : [...current, pane],
    );
  }, []);

  /* Solo: everything else to the rail, or back to all three if this pane
     already had the workspace to itself. */
  const soloPane = useCallback((pane: Pane) => {
    setHidden((current) =>
      current.length === PANES.length - 1 && !current.includes(pane)
        ? []
        : PANES.filter((item) => item.id !== pane).map((item) => item.id),
    );
  }, []);

  /* The room's own state: whoever is already in it may have set a problem
     before we connected, so it comes from the REST snapshot, and live changes
     arrive over the socket. */
  const roomQuery = useQuery({
    queryKey: ["room", roomCode],
    queryFn: () => api.getRoom(roomCode),
    retry: false,
  });

  const languages = useQuery({
    queryKey: ["languages"],
    queryFn: api.languages,
    staleTime: 5 * 60_000,
  });

  useEffect(() => {
    if (roomQuery.data?.current_problem && !problem) {
      setProblem(roomQuery.data.current_problem);
    }
  }, [roomQuery.data, problem, setProblem]);

  /* A room is on one or the other, never both, so the contest snapshot is
     adopted the same way. */
  useEffect(() => {
    if (roomQuery.data?.current_contest && !contestProblem) {
      setContestProblem(roomQuery.data.current_contest);
    }
  }, [roomQuery.data, contestProblem, setContestProblem]);

  /* Same reasoning as the problem above: someone may have switched the room
     to Java before we connected, and the socket only carries changes from
     here on, so the current value comes from the REST snapshot. */
  useEffect(() => {
    if (roomQuery.data?.current_language) setLanguage(roomQuery.data.current_language);
  }, [roomQuery.data, setLanguage]);

  // A fatal close code means the seat is no longer usable: drop it and send
  // the user back through the gate rather than retrying forever.
  useEffect(() => {
    if (fatal) {
      const timer = window.setTimeout(onEvicted, 2200);
      return () => window.clearTimeout(timer);
    }
  }, [fatal, onEvicted]);

  /* Starter code is seeded by the server, not here.

     Every client sees a new problem at the same moment, so a client-side
     "insert it if the document is empty" check had every client in the room
     pass that check at once, and the CRDT merged all of their inserts into
     several stacked copies of the signature. POST /rooms/{code}/problem now
     writes the snippet into the shared document once and broadcasts it. */

  const run = useMutation({
    mutationFn: () => api.run(roomCode, { code: socket!.editorText.toString(), language, stdin }),
    onMutate: () => setConsoleTab("run"),
    onSuccess: (result) => setLastRun(result),
  });

  /* Switching language rewrites the shared editor, so it is a room-wide,
     destructive action and the server performs it. Confirmed first when there
     is work to lose -- the other person's work as much as your own. */
  const changeLanguage = useMutation({
    mutationFn: (next: string) => api.setLanguage(roomCode, next),
    // The authoritative value arrives over the socket as `set_language`, so
    // nothing is set here; this only reports a failure.
    onError: () => undefined,
  });

  /* The language waiting on a confirmation, or null when nothing is pending.
     Held here rather than asked for inline, because the question is now drawn
     by the app instead of blocking the tab. */
  const [pendingLanguage, setPendingLanguage] = useState<string | null>(null);

  const onLanguage = useCallback(
    (next: string) => {
      if (next === language) return;
      const current = socket?.editorText.toString() ?? "";
      const starter = problem
        ? starterFor(problem, language)
        : (contestProblem?.starter_code ?? "");
      const hasWork = current.trim().length > 0 && current.trim() !== starter.trim();
      if (hasWork) {
        setPendingLanguage(next);
        return;
      }
      changeLanguage.mutate(next);
    },
    [language, problem, contestProblem, socket, changeLanguage],
  );

  const confirmLanguage = useCallback(() => {
    if (pendingLanguage) changeLanguage.mutate(pendingLanguage);
    setPendingLanguage(null);
  }, [pendingLanguage, changeLanguage]);

  /* Run: the same cases Submit uses, stopped after the first few. */
  const runTests = useMutation({
    mutationFn: () => api.runTests(roomCode, socket!.editorText.toString()),
    onMutate: () => setConsoleTab("tests"),
    onSuccess: (result) => setLastSubmission(result),
  });

  const submit = useMutation({
    mutationFn: () => api.submit(roomCode, socket!.editorText.toString()),
    onMutate: () => setConsoleTab("tests"),
    onSuccess: (result) => setLastSubmission(result),
  });

  const onCursor = useCallback(
    (anchor: number | null, head: number | null) => {
      socket?.sendCursor(anchor, head);
      if (head != null && socket) {
        // Translate the flat offset into line:column for the status bar.
        const text = socket.editorText.toString().slice(0, head);
        const lines = text.split("\n");
        setCaret({ line: lines.length, column: (lines[lines.length - 1]?.length ?? 0) + 1 });
      }
    },
    [socket],
  );

  /* The picker already told the backend, which broadcasts to the room, and it
     hands back the problem the backend returned -- so the person who chose
     does not wait on their own broadcast coming back. */
  const onChosen = useCallback(
    (picked: Picked) => {
      if (picked.kind === "leetcode") {
        setProblem(picked.problem);
        setContestProblem(null);
      } else {
        setContestProblem(picked.problem);
        setProblem(null);
      }
      setLastSubmission(null);
      setLastRun(null);
    },
    [setProblem, setContestProblem, setLastSubmission, setLastRun],
  );

  /* Is the room on anything gradable at all? */
  const hasTask = Boolean(problem || contestProblem);
  const grading = contestProblem?.grading ?? problem?.grading ?? null;

  /* Which languages can grade the problem the room is on. A contest problem
     is judged on what the program prints, so all thirteen can; an interview
     problem is driven through a generated harness, so it is however many
     Tandem can build that problem's arguments in -- nine, less the handful of
     problems whose inputs only Python can express. */
  const gradableLanguages = contestProblem?.gradable_languages
    ?? problem?.gradable_languages
    ?? null;
  const wrongLanguage = Boolean(
    gradableLanguages && gradableLanguages.length > 0 && !gradableLanguages.includes(language),
  );
  const gradable = hasTask && (grading?.supported ?? true) && !wrongLanguage;
  const notGradableReason = wrongLanguage
    ? `Submit cannot grade ${languageLabel(language)} on this problem — use Run, or switch the room to a language it does grade.`
    : (grading?.reason ?? null);

  /* Keyboard shortcuts: the ones a coding tool is expected to have. */
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key === "Enter") {
        event.preventDefault();
        if (event.shiftKey) submit.mutate();
        else if (gradable) runTests.mutate();
        else run.mutate();
      } else if (mod && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPickerOpen(true);
      } else if (mod && event.key in PANE_KEYS) {
        // Ctrl/Cmd+1-3 collapses a pane to the rail and brings it back; 0
        // shows every pane. `in`, not a truthiness check: "0" maps to null,
        // which would otherwise read as no match.
        event.preventDefault();
        const pane = PANE_KEYS[event.key] ?? null;
        if (pane === null) setHidden([]);
        else togglePane(pane);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [run, runTests, submit, togglePane, gradable]);

  const offline = state !== "live";
  /* Only offer languages that can grade what the room is on. Offering one
     that cannot is how you get a dead Submit button and no explanation. The
     language the room is already in stays in the list whatever happens, so
     the control is never left showing a blank. */
  const availableLanguages = useMemo(() => {
    const names = languages.data?.languages ?? [];
    const all = names.length ? names : ["python"];
    if (!gradableLanguages || gradableLanguages.length === 0) return all;

    const allowed = new Set(gradableLanguages);
    const offered = all.filter((name) => allowed.has(name) || name === language);
    return offered.length ? offered : all;
  }, [languages.data, gradableLanguages, language]);

  const failedCount = lastSubmission?.results.filter((r) => !r.passed).length ?? 0;

  /* What the program itself printed, from whichever run produced it last.

     Running the test cases executes the code just as plain Run does, so it
     captures print, console.log and the rest the same way. Showing only plain
     Run's output meant that on any gradable problem -- which is most of them
     -- the Output tab stayed empty however much the code printed, because the
     Run button runs the cases instead. Both results are broadcast, so
     following the newer one keeps the panel the same for everyone. */
  const [outputFrom, setOutputFrom] = useState<"run" | "tests">("run");
  useEffect(() => {
    if (lastRun) setOutputFrom("run");
  }, [lastRun]);
  useEffect(() => {
    if (lastSubmission) setOutputFrom("tests");
  }, [lastSubmission]);

  const programOutput = useMemo<RunResult | null>(() => {
    if (outputFrom === "run" || !lastSubmission) return lastRun;
    return {
      language,
      stdout: lastSubmission.stdout ?? "",
      stderr: lastSubmission.stderr ?? "",
      // The harness owns the exit, not the submitted code, so there is no
      // exit code here that would mean anything.
      exit_code: null,
      signal: null,
      timed_out: false,
    };
  }, [outputFrom, lastRun, lastSubmission, language]);

  const outputHeading =
    outputFrom === "tests" && lastSubmission
      ? `While ${lastSubmission.kind === "submit" ? "submitting" : "running the tests"}`
      : null;

  const hasOutput = Boolean(
    programOutput && (programOutput.stdout.trim() || programOutput.stderr.trim()),
  );

  return (
    <div className="room">
      <TopBar
        roomCode={roomCode}
        presence={presence}
        selfId={selfId}
        onPickProblem={() => setPickerOpen(true)}
        voice={voice}
        onJoinVoice={() => void socket?.voice.join()}
        onLeaveVoice={() => socket?.voice.leave()}
        onToggleMute={() => void socket?.voice.setMuted(!voice.muted)}
      />

      {fatal && (
        <div className="room__fatal" role="alert">
          {fatal} Taking you back to the join screen…
        </div>
      )}

      <main className="room__main">
        {!socket ? (
          <div className="room__booting">
            <Spinner />
            <Label>Connecting to the room</Label>
          </div>
        ) : (
          <>
            {/* The rail is the way back from focus mode: a collapsed pane is
                never gone, it is one click away on the left edge. */}
            <nav className="room__rail hair-r" aria-label="Panes">
              {PANES.map((pane) => (
                <button
                  key={pane.id}
                  type="button"
                  className="room__railbtn"
                  data-off={isHidden(pane.id)}
                  onClick={() => togglePane(pane.id)}
                  title={`${isHidden(pane.id) ? "Show" : "Hide"} ${pane.label} — ⌘/Ctrl ${pane.key}`}
                  aria-pressed={!isHidden(pane.id)}
                >
                  <pane.icon />
                </button>
              ))}
              {hidden.length > 0 && (
                <button
                  type="button"
                  className="room__railreset"
                  onClick={() => setHidden([])}
                  title="Show every pane — ⌘/Ctrl 0"
                >
                  <CollapseIcon />
                </button>
              )}
            </nav>

            <Split
            id={`${roomCode}:outer`}
            orientation="horizontal"
            initial={0.3}
            min={0.18}
            max={0.5}
            collapsed={
              isHidden("problem")
                ? "first"
                : isHidden("editor") && isHidden("board")
                  ? "second"
                  : null
            }
            first={
              <Panel
                title="Problem"
                flush
                className="hair-r"
                actions={<SoloButton pane="problem" hidden={hidden} onSolo={soloPane} />}
              >
                <div className="room__problemscroll scroll-y">
                  <ProblemPane
                    problem={problem}
                    contest={contestProblem}
                    onPick={() => setPickerOpen(true)}
                  />
                </div>
              </Panel>
            }
            second={
              <Split
                id={`${roomCode}:right`}
                orientation="horizontal"
                initial={0.58}
                min={0.3}
                max={0.78}
                collapsed={isHidden("editor") ? "first" : isHidden("board") ? "second" : null}
                first={
                  /* Editor above, console below. */
                  <Split
                    id={`${roomCode}:editor`}
                    orientation="vertical"
                    initial={0.6}
                    min={0.25}
                    max={0.85}
                    first={
                      <Panel
                        title={
                          <>
                            <Label>Editor</Label>
                            {(problem || contestProblem) && (
                              <span className="room__editorfile truncate">
                                {problem ? problem.title_slug : contestProblem!.slug}.
                                {extensionFor(language)}
                              </span>
                            )}
                          </>
                        }
                        actions={
                          <>
                            <IconButton
                              label={showStdin ? "Hide input" : "Custom input"}
                              active={showStdin}
                              onClick={() => setShowStdin((v) => !v)}
                            >
                              <span className="room__stdintoggle">in</span>
                            </IconButton>
                            {/* Run checks the first few real test cases when
                                there are any to check, and falls back to plain
                                execution otherwise -- in another language, or
                                on a problem nothing can grade, running your own
                                input is the only thing that makes sense. */}
                            <Button
                              size="sm"
                              onClick={() => (gradable ? runTests.mutate() : run.mutate())}
                              loading={run.isPending || runTests.isPending}
                              disabled={offline || run.isPending || runTests.isPending}
                              title={
                                gradable
                                  ? `Run the first ${RUN_SAMPLE} test cases; anything you print shows in Output (Ctrl/Cmd + Enter)`
                                  : "Run your code with your own input (Ctrl/Cmd + Enter)"
                              }
                            >
                              <PlayIcon />
                              Run
                            </Button>
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={() => submit.mutate()}
                              loading={submit.isPending}
                              disabled={offline || submit.isPending || !gradable}
                              title={
                                !hasTask
                                  ? "Pick a problem first"
                                  : !gradable
                                    ? (notGradableReason ?? "Not auto-gradable")
                                    : "Submit (Ctrl/Cmd + Shift + Enter)"
                              }
                            >
                              <BoltIcon />
                              Submit
                            </Button>
                            <SoloButton pane="editor" hidden={hidden} onSolo={soloPane} />
                          </>
                        }
                        flush
                      >
                        <div className="room__editorwrap">
                          <CodeEditor
                            socket={socket}
                            language={language}
                            onCursor={onCursor}
                            cursors={cursors}
                          />
                          {showStdin && (
                            <div className="room__stdin hair-t">
                              <div className="room__stdinhead">
                                <Label>Standard input</Label>
                                {/* Grading feeds the cases in itself and ignores
                                    this box, so running with your own input has
                                    to be its own action rather than a side
                                    effect of Run. */}
                                <Button
                                  size="sm"
                                  onClick={() => {
                                    setConsoleTab("run");
                                    run.mutate();
                                  }}
                                  loading={run.isPending}
                                  disabled={offline || run.isPending}
                                  title="Execute your code with this input and show what it prints"
                                >
                                  <PlayIcon />
                                  Run with this input
                                </Button>
                              </div>
                              <textarea
                                value={stdin}
                                onChange={(event) => setStdin(event.target.value)}
                                placeholder="Handed to your program on stdin. Whatever it prints lands in Output."
                                spellCheck={false}
                                rows={3}
                              />
                            </div>
                          )}
                        </div>
                      </Panel>
                    }
                    second={
                      <Panel
                        title={
                          <Tabs
                            tabs={[
                              { id: "tests", label: "Tests", badge: failedCount || undefined },
                              { id: "run", label: "Output", badge: hasOutput ? "•" : undefined },
                            ]}
                            value={consoleTab}
                            onChange={setConsoleTab}
                          />
                        }
                        flush
                        className="hair-t"
                      >
                        <div className="room__console scroll-y">
                          {consoleTab === "run" ? (
                            <RunOutput
                              result={programOutput}
                              pending={run.isPending || runTests.isPending}
                              heading={outputHeading}
                            />
                          ) : (
                            <SubmissionOutput
                              result={lastSubmission}
                              pending={submit.isPending}
                              grading={
                                gradable
                                  ? grading
                                  : { supported: false, reason: notGradableReason ?? "Not auto-gradable" }
                              }
                              onRunInstead={() => {
                                setConsoleTab("run");
                                setShowStdin(true);
                              }}
                            />
                          )}
                        </div>
                      </Panel>
                    }
                  />
                }
                second={
                  <Panel
                    title={
                      <Tabs
                        tabs={[
                          { id: "board", label: "Board" },
                          { id: "chat", label: "Chat", badge: chat.length || undefined },
                        ]}
                        value={sideTab}
                        onChange={setSideTab}
                      />
                    }
                    flush
                    className="hair-l"
                    actions={<SoloButton pane="board" hidden={hidden} onSolo={soloPane} />}
                  >
                    {sideTab === "board" ? (
                      <Whiteboard socket={socket} problem={problem} onContest={Boolean(contestProblem)} />
                    ) : (
                      <ChatPane messages={chat} onSend={(text) => socket.sendChat(text)} disabled={offline} />
                    )}
                  </Panel>
                }
              />
            }
          />
          </>
        )}
      </main>

      <StatusBar
        state={state}
        latency={latency}
        language={language}
        languages={availableLanguages}
        onLanguage={onLanguage}
        cursor={caret}
        participants={presence.length}
        grading={grading}
        problemTitle={problem?.title ?? contestProblem?.title ?? null}
      />

      {/* Transient notices stack above the status bar and fade on their own. */}
      <div className="room__notices" aria-live="polite">
        {(run.isError || submit.isError) && (
          <p className="room__notice room__notice--error">
            {((run.error ?? submit.error) as Error).message}
          </p>
        )}
        {notices.map((notice) => (
          <p key={notice.id} className={`room__notice room__notice--${notice.kind}`}>
            {notice.text}
          </p>
        ))}
      </div>

      <ProblemPicker
        roomCode={roomCode}
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onChosen={onChosen}
      />

      <ConfirmDialog
        open={pendingLanguage !== null}
        title="Switch language"
        tone="danger"
        confirmLabel={`Switch to ${languageLabel(pendingLanguage ?? "")}`}
        cancelLabel="Keep editing"
        onConfirm={confirmLanguage}
        onCancel={() => setPendingLanguage(null)}
        body={
          <>
            This replaces the editor with{" "}
            <strong>{languageLabel(pendingLanguage ?? "")}</strong> starter code for everyone
            in the room. The code currently in it will be lost.
          </>
        }
      />
    </div>
  );
}

/** Shown when a problem fails to load inside the room, rather than blanking. */
export function ProblemLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <EmptyState
      title="Could not load the problem"
      body="The backend may not have reached the problem source."
      action={<Button onClick={onRetry}>Try again</Button>}
    />
  );
}

export type { Problem };

/* Maximise / restore for one pane. It sits in the panel header so the control
   is next to the thing it affects, with the rail on the left as the way back
   when the pane itself is no longer on screen. */
function SoloButton({
  pane,
  hidden,
  onSolo,
}: {
  pane: Pane;
  hidden: Pane[];
  onSolo: (pane: Pane) => void;
}) {
  const alone = hidden.length === PANES.length - 1 && !hidden.includes(pane);
  return (
    <IconButton
      label={alone ? "Bring the other panes back" : "Give this pane the whole workspace"}
      active={alone}
      onClick={() => onSolo(pane)}
    >
      {alone ? <CollapseIcon /> : <ExpandIcon />}
    </IconButton>
  );
}
