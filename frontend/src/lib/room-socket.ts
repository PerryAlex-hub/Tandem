import * as Y from "yjs";
import { WS_BASE } from "./api";
import { VoiceMesh, type VoiceState } from "./voice";
import { CLOSE_REASON, type ClientFrame, type ContestProblem, type Problem, type PresenceEntry, type RunResult, type ServerFrame, type SubmissionResult } from "./types";

/* ──────────────────────────────────────────────────────────────────────────
   The room connection.

   Two Y.Docs live here for the lifetime of the room — one for the editor text,
   one for the whiteboard. They deliberately outlive the socket: on a reconnect
   a new WebSocket is opened against the *same* documents, so the CodeMirror
   binding is never torn down and edits made while offline are pushed once the
   socket is back.

   The backend speaks Yjs: pycrdt is built on the same CRDT, so a base64
   `Y.encodeStateAsUpdate` from here applies directly there and vice versa.

   Echo handling: the backend broadcasts every update to the whole room,
   sender included. Remote updates are applied with the origin tag REMOTE, and
   the local update handler ignores that origin — otherwise each keystroke
   would ping-pong forever.
   ────────────────────────────────────────────────────────────────────────── */

const REMOTE = Symbol("remote");

export type ConnectionState = "connecting" | "live" | "reconnecting" | "closed";

export interface RemoteCursor {
  participantId: string;
  displayName: string;
  anchor: number | null;
  head: number | null;
  at: number;
}

export interface ChatMessage {
  id: string;
  participantId: string;
  displayName: string;
  text: string;
  at: number;
  mine: boolean;
}

export interface RoomSocketEvents {
  editorSynced: boolean;
  state: ConnectionState;
  latency: number | null;
  presence: PresenceEntry[];
  cursors: Map<string, RemoteCursor>;
  chat: ChatMessage[];
  problem: Problem;
  contestProblem: ContestProblem;
  language: string;
  voice: VoiceState;
  run: RunResult;
  submission: SubmissionResult;
  notice: { kind: "info" | "error"; text: string };
  fatal: string;
}

type Listener<K extends keyof RoomSocketEvents> = (value: RoomSocketEvents[K]) => void;

const RECONNECT_STEPS = [500, 1000, 2000, 4000, 8000, 15000];
const PING_INTERVAL = 20_000;
const CURSOR_TTL = 15_000;

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // Chunked to stay clear of the argument limit on large documents.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export class RoomSocket {
  readonly editorDoc = new Y.Doc();
  readonly boardDoc = new Y.Doc();
  readonly editorText: Y.Text;
  readonly boardObjects: Y.Map<string>;

  participantId = "";
  displayName = "";

  private ws: WebSocket | null = null;
  private attempt = 0;
  private closedByUs = false;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private sentPingAt = 0;

  /** True once the server has sent this room's editor document. */
  editorSynced = false;

  private presence: PresenceEntry[] = [];
  private cursors = new Map<string, RemoteCursor>();
  private chatLog: ChatMessage[] = [];
  private listeners = new Map<keyof RoomSocketEvents, Set<Listener<never>>>();

  /** The voice mesh. Idle, and holding no microphone, until someone joins. */
  readonly voice: VoiceMesh;

  constructor(
    private readonly roomCode: string,
    private readonly token: string,
  ) {
    this.editorText = this.editorDoc.getText("content");
    this.boardObjects = this.boardDoc.getMap("objects");

    this.editorDoc.on("update", this.onLocalEditorUpdate);
    this.boardDoc.on("update", this.onLocalBoardUpdate);

    this.voice = new VoiceMesh({
      announce: (kind) => this.send({ type: "voice", payload: { kind } }),
      signal: (kind, to, data) => this.send({ type: "voice", payload: { kind, to, data } }),
      selfId: () => this.participantId,
    });
    this.voice.subscribe((state) => this.emit("voice", state));
  }

  /* ── Subscription ─────────────────────────────────────────────────────── */

  on<K extends keyof RoomSocketEvents>(event: K, listener: Listener<K>): () => void {
    const set = this.listeners.get(event) ?? new Set();
    set.add(listener as Listener<never>);
    this.listeners.set(event, set);
    return () => set.delete(listener as Listener<never>);
  }

  private emit<K extends keyof RoomSocketEvents>(event: K, value: RoomSocketEvents[K]): void {
    this.listeners.get(event)?.forEach((listener) => (listener as Listener<K>)(value));
  }

  /* ── Lifecycle ────────────────────────────────────────────────────────── */

  connect(): void {
    this.closedByUs = false;
    this.open();
  }

  private open(): void {
    this.emit("state", this.attempt === 0 ? "connecting" : "reconnecting");

    const url = `${WS_BASE}/ws/${encodeURIComponent(this.roomCode)}?token=${encodeURIComponent(this.token)}`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.attempt = 0;
      this.emit("state", "live");
      this.startPinging();
    };

    ws.onmessage = (event) => {
      let frame: ServerFrame;
      try {
        frame = JSON.parse(event.data as string) as ServerFrame;
      } catch {
        return;
      }
      this.handle(frame);
    };

    ws.onclose = (event) => {
      this.stopPinging();
      if (this.closedByUs) {
        this.emit("state", "closed");
        return;
      }

      // These codes mean retrying can never succeed, so stop and explain.
      const fatal = CLOSE_REASON[event.code];
      if (fatal) {
        this.emit("state", "closed");
        this.emit("fatal", fatal);
        return;
      }

      this.scheduleReconnect();
    };

    ws.onerror = () => {
      /* onclose always follows, and that is where recovery is decided. */
    };
  }

  private scheduleReconnect(): void {
    this.emit("state", "reconnecting");
    const delay = RECONNECT_STEPS[Math.min(this.attempt, RECONNECT_STEPS.length - 1)]!;
    this.attempt += 1;
    this.reconnectTimer = window.setTimeout(() => this.open(), delay);
  }

  close(): void {
    this.closedByUs = true;
    this.stopPinging();
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    this.editorDoc.off("update", this.onLocalEditorUpdate);
    this.boardDoc.off("update", this.onLocalBoardUpdate);
    this.voice.destroy();
    this.ws?.close();
    this.ws = null;
  }

  /* ── Sending ──────────────────────────────────────────────────────────── */

  private send(frame: ClientFrame): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(frame));
    }
  }

  sendChat(text: string): void {
    const trimmed = text.trim();
    if (trimmed) this.send({ type: "chat", payload: { text: trimmed } });
  }

  sendCursor(anchor: number | null, head: number | null): void {
    this.send({ type: "cursor", payload: { anchor, head } });
  }

  private startPinging(): void {
    this.stopPinging();
    this.pingTimer = window.setInterval(() => {
      this.sentPingAt = performance.now();
      this.send({ type: "ping", payload: {} });
    }, PING_INTERVAL);
  }

  private stopPinging(): void {
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  /* ── Local document changes ───────────────────────────────────────────── */

  private onLocalEditorUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === REMOTE) return;
    this.send({ type: "editor_update", payload: { update: toBase64(update) } });
  };

  private onLocalBoardUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === REMOTE) return;
    this.send({ type: "whiteboard_update", payload: { update: toBase64(update) } });
  };

  /* ── Incoming frames ──────────────────────────────────────────────────── */

  private handle(frame: ServerFrame): void {
    switch (frame.type) {
      case "connected":
        this.participantId = frame.payload.participant_id;
        this.displayName = frame.payload.display_name;
        break;

      case "editor_sync":
        this.mergeSync(this.editorDoc, frame.payload.update, this.editorText.length > 0);
        // Only now do we know what the room already contains. Anything that
        // depends on the document being genuinely empty (seeding starter code,
        // above all) has to wait for this rather than guess on a timer.
        this.editorSynced = true;
        this.emit("editorSynced", true);
        break;

      case "whiteboard_sync":
        this.mergeSync(this.boardDoc, frame.payload.update, this.boardObjects.size > 0);
        break;

      case "presence_state":
        this.presence = frame.payload.participants;
        this.emit("presence", this.presence);
        break;

      case "presence":
        this.presence = frame.payload.participants;
        this.emit("presence", this.presence);
        if (frame.payload.participant_id !== this.participantId) {
          this.emit("notice", {
            kind: "info",
            text: `${frame.payload.display_name} ${frame.payload.event === "join" ? "joined" : "left"}`,
          });
        }
        if (frame.payload.event === "leave") {
          this.cursors.delete(frame.payload.participant_id);
          this.emit("cursors", new Map(this.cursors));
          // Closing a tab never sends a voice "leave", so the room's own
          // leave event is what actually ends most calls.
          this.voice.onPeerLeft(frame.payload.participant_id);
        }
        break;

      case "editor_update":
        // Our own updates come back too; applying them again is a no-op.
        Y.applyUpdate(this.editorDoc, fromBase64(frame.payload.update), REMOTE);
        break;

      case "whiteboard_update":
        Y.applyUpdate(this.boardDoc, fromBase64(frame.payload.update), REMOTE);
        break;

      case "cursor": {
        const { participant_id, display_name, anchor, head } = frame.payload;
        if (participant_id === this.participantId) break;
        this.cursors.set(participant_id, {
          participantId: participant_id,
          displayName: display_name,
          anchor,
          head,
          at: Date.now(),
        });
        this.pruneCursors();
        this.emit("cursors", new Map(this.cursors));
        break;
      }

      case "chat": {
        const message: ChatMessage = {
          id: `${frame.payload.participant_id}-${Date.now()}-${this.chatLog.length}`,
          participantId: frame.payload.participant_id,
          displayName: frame.payload.display_name,
          text: frame.payload.text,
          at: Date.now(),
          mine: frame.payload.participant_id === this.participantId,
        };
        this.chatLog = [...this.chatLog, message].slice(-300);
        this.emit("chat", this.chatLog);
        break;
      }

      case "set_problem":
        this.emit("problem", frame.payload);
        break;

      case "set_contest_problem":
        this.emit("contestProblem", frame.payload);
        break;

      case "set_language":
        this.emit("language", frame.payload.language);
        break;

      // The server speaks up when it changes something nobody asked it to --
      // moving the room off a language that cannot grade the new problem.
      case "notice":
        this.emit("notice", { kind: frame.payload.kind, text: frame.payload.text });
        break;

      // A newcomer gets a "hello" back; a hello does not get one in return,
      // which is what stops the greeting from echoing around the room.
      case "voice_join":
        void this.voice.onPeerJoined(frame.payload.participant_id, frame.payload.display_name, true);
        break;

      case "voice_hello":
        void this.voice.onPeerJoined(frame.payload.participant_id, frame.payload.display_name, false);
        break;

      case "voice_leave":
        this.voice.onPeerLeft(frame.payload.participant_id);
        break;

      case "voice_signal":
        // Addressed signals go out over the room broadcast, so most of them
        // are not ours.
        if (frame.payload.to !== this.participantId) break;
        void this.voice.onSignal(
          frame.payload.kind,
          frame.payload.from,
          frame.payload.display_name,
          frame.payload.data,
        );
        break;

      case "run_result":
        this.emit("run", frame.payload);
        break;

      case "submission_result":
        this.emit("submission", frame.payload);
        break;

      case "pong":
        if (this.sentPingAt) this.emit("latency", Math.round(performance.now() - this.sentPingAt));
        break;

      case "error":
        this.emit("notice", { kind: "error", text: frame.payload.detail });
        break;
    }
  }

  /** Apply the server's state, then push ours back if we were ahead.
   *
   *  `hadLocalContent` is measured *before* the merge: on a first connect the
   *  document is empty and there is nothing to push, but on a reconnect it
   *  holds edits the server may never have received. */
  private mergeSync(doc: Y.Doc, update: string, hadLocalContent: boolean): void {
    const ours = hadLocalContent ? Y.encodeStateAsUpdate(doc) : null;
    Y.applyUpdate(doc, fromBase64(update), REMOTE);

    if (ours) {
      const type = doc === this.editorDoc ? "editor_update" : "whiteboard_update";
      this.send({ type, payload: { update: toBase64(ours) } } as ClientFrame);
    }
  }

  private pruneCursors(): void {
    const cutoff = Date.now() - CURSOR_TTL;
    for (const [id, cursor] of this.cursors) {
      if (cursor.at < cutoff) this.cursors.delete(id);
    }
  }

  get snapshot() {
    return { presence: this.presence, cursors: new Map(this.cursors), chat: this.chatLog };
  }
}
