import { useEffect, useRef, useState } from "react";
import { RoomSocket, type ChatMessage, type ConnectionState, type RemoteCursor } from "../lib/room-socket";
import type { ContestProblem, Problem, PresenceEntry, RunResult, SubmissionResult } from "../lib/types";
import type { VoiceState } from "../lib/voice";

export interface Notice {
  id: number;
  kind: "info" | "error";
  text: string;
}

/* Bridges the imperative RoomSocket into React state.
 *
 * The socket itself is created once per room+token and kept in a ref: it owns
 * the two Y.Docs, and recreating it would throw away the editor's document
 * along with any unsynced edits. Everything React needs to render is mirrored
 * into state through subscriptions. */
export function useRoomSocket(roomCode: string, token: string | null) {
  const socketRef = useRef<RoomSocket | null>(null);
  const [socket, setSocket] = useState<RoomSocket | null>(null);

  const [state, setState] = useState<ConnectionState>("connecting");
  const [latency, setLatency] = useState<number | null>(null);
  const [presence, setPresence] = useState<PresenceEntry[]>([]);
  const [cursors, setCursors] = useState<Map<string, RemoteCursor>>(new Map());
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [problem, setProblem] = useState<Problem | null>(null);

  /* The room is on one problem of one of two kinds, so setting either has to
     clear the other. Keeping both in state and rendering whichever is set
     would leave a stale statement on screen after a switch. */
  const [contestProblem, setContestProblem] = useState<ContestProblem | null>(null);

  /* The room's language, not this tab's. There is one shared document, so if
     two people could hold different languages one of them would be reading
     the other's Java through a Python lexer, and Run would execute whichever
     language the person who pressed it happened to have chosen. The server
     owns it and broadcasts changes; this is the local mirror. */
  const [language, setLanguage] = useState<string>("python");
  const [lastRun, setLastRun] = useState<RunResult | null>(null);
  const [lastSubmission, setLastSubmission] = useState<SubmissionResult | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [fatal, setFatal] = useState<string | null>(null);
  const [editorSynced, setEditorSynced] = useState(false);

  /* Voice starts switched off. Nothing asks for the microphone until someone
     presses Join, which is both the polite default and the only way browsers
     will grant the permission without looking like a trick. */
  const [voice, setVoice] = useState<VoiceState>({
    joined: false,
    connecting: false,
    muted: false,
    speaking: false,
    peers: [],
    error: null,
  });

  useEffect(() => {
    if (!token) return;

    const instance = new RoomSocket(roomCode, token);
    socketRef.current = instance;
    setSocket(instance);

    let noticeId = 0;
    const pushNotice = (kind: "info" | "error", text: string) => {
      const id = ++noticeId;
      setNotices((current) => [...current, { id, kind, text }].slice(-4));
      // Notices are transient; the status bar carries anything persistent.
      window.setTimeout(() => setNotices((current) => current.filter((n) => n.id !== id)), 4500);
    };

    const unsubscribes = [
      instance.on("state", setState),
      instance.on("latency", setLatency),
      instance.on("presence", setPresence),
      instance.on("cursors", setCursors),
      instance.on("chat", setChat),
      instance.on("problem", (p) => {
        setProblem(p);
        setContestProblem(null);
      }),
      instance.on("contestProblem", (p) => {
        setContestProblem(p);
        setProblem(null);
      }),
      instance.on("language", setLanguage),
      instance.on("run", (result) => setLastRun(result)),
      instance.on("submission", (result) => setLastSubmission(result)),
      instance.on("notice", ({ kind, text }) => pushNotice(kind, text)),
      instance.on("fatal", setFatal),
      instance.on("editorSynced", setEditorSynced),
      instance.on("voice", setVoice),
    ];

    instance.connect();

    return () => {
      unsubscribes.forEach((off) => off());
      instance.close();
      socketRef.current = null;
    };
  }, [roomCode, token]);

  /* Cursors carry a timestamp and expire, so a client that goes quiet without
     disconnecting does not leave a cursor hanging in the gutter forever. */
  useEffect(() => {
    const timer = window.setInterval(() => {
      setCursors((current) => {
        const cutoff = Date.now() - 15_000;
        if (![...current.values()].some((c) => c.at < cutoff)) return current;
        const next = new Map(current);
        for (const [id, cursor] of next) if (cursor.at < cutoff) next.delete(id);
        return next;
      });
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  return {
    voice,
    language,
    setLanguage,
    socket,
    state,
    latency,
    presence,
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
    editorSynced,
  };
}
