/* ──────────────────────────────────────────────────────────────────────────
   Voice chat: a peer-to-peer mesh.

   The audio never reaches our server. Each pair of people in the call holds
   one direct RTCPeerConnection, so the only thing we pay for is the handshake,
   which rides the room websocket we already have open. That is what makes this
   free to run — and also what caps it: a mesh is every-to-every, so each extra
   person costs everyone else another upload stream. Fine for the handful of
   people a coding room holds, wrong for a lecture.

   Who offers to whom
   ------------------
   Both sides starting an offer at once ("glare") is the classic way a mesh
   breaks, so the rule here is arranged so that cannot happen:

     * joining, you announce yourself and offer to nobody;
     * already in the call, you answer a newcomer's announcement with a "hello"
       so they learn you exist;
     * of any two people who now know about each other, the one with the
       higher participant id makes the offer. The other waits.

   Deterministic, needs no server-side roster, and two people joining in the
   same instant still end up with exactly one offer between them.

   Speaking detection runs locally off the Web Audio analyser rather than
   anything on the wire, so it works the same for your own mic as for a peer's.
   ────────────────────────────────────────────────────────────────────────── */

export type VoiceSignalKind = "offer" | "answer" | "ice";

export interface VoicePeer {
  participantId: string;
  displayName: string;
  /** The connection is up and audio is flowing. */
  connected: boolean;
  speaking: boolean;
}

export interface VoiceState {
  /** Whether we are in the call at all. */
  joined: boolean;
  connecting: boolean;
  muted: boolean;
  speaking: boolean;
  peers: VoicePeer[];
  error: string | null;
}

interface VoiceTransport {
  /** Announce to the whole room. */
  announce(kind: "join" | "hello" | "leave"): void;
  /** Send one handshake step to one peer. */
  signal(kind: VoiceSignalKind, to: string, data: Record<string, unknown>): void;
  /** Our own participant id, which the tie-break compares against. */
  selfId(): string;
}

/* Public STUN only. STUN just tells a browser its own public address, which is
   enough for the large majority of home and office networks. Symmetric NATs
   need a relay (TURN) and there is no free one worth trusting with audio, so
   those few people are told the connection failed rather than left guessing.
   Point NEXT_PUBLIC_TURN_URL at one if you ever want to cover them. */
const STUN_SERVERS = [
  "stun:stun.l.google.com:19302",
  "stun:stun1.l.google.com:19302",
  "stun:stun.cloudflare.com:3478",
];

function iceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [{ urls: STUN_SERVERS }];
  const turn = process.env.NEXT_PUBLIC_TURN_URL;
  if (turn) {
    servers.push({
      urls: turn,
      username: process.env.NEXT_PUBLIC_TURN_USERNAME,
      credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL,
    });
  }
  return servers;
}

/* Tuned by ear against a laptop's built-in mic: low enough to catch a quiet
   voice, high enough that a fan or a keyboard does not light the dot up. */
const SPEAKING_THRESHOLD = 0.045;
/* Speech has gaps between words. Without a hold, the indicator strobes. */
const SPEAKING_HOLD_MS = 450;

/* The browser's own echo canceller is the reason two people on laptop speakers
   do not feed back into each other. Named once, because mute reopens the
   microphone and has to ask for exactly the same thing. */
const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  video: false,
};

interface Connection {
  pc: RTCPeerConnection;
  displayName: string;
  audio: HTMLAudioElement;
  /** Our end of the audio we send them. Kept whether or not it has a track:
   *  muting removes the track, and a sender with none is how the connection
   *  survives that without renegotiating. */
  sender: RTCRtpSender;
  /** ICE that arrived before the remote description was set. */
  pending: RTCIceCandidateInit[];
  meter: Meter | null;
  connected: boolean;
  speaking: boolean;
  lastLoudAt: number;
}

/** Reads how loud one stream is, in a single shared animation frame. */
interface Meter {
  analyser: AnalyserNode;
  buffer: Float32Array<ArrayBuffer>;
  source: MediaStreamAudioSourceNode;
}

export class VoiceMesh {
  private readonly connections = new Map<string, Connection>();
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private selfMeter: Meter | null = null;
  private frame: number | null = null;
  private listeners = new Set<(state: VoiceState) => void>();

  private joined = false;
  private connecting = false;
  private muted = false;
  private selfSpeaking = false;
  private selfLastLoudAt = 0;
  private error: string | null = null;

  constructor(private readonly transport: VoiceTransport) {}

  /* ── Subscription ─────────────────────────────────────────────────────── */

  subscribe(listener: (state: VoiceState) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => this.listeners.delete(listener);
  }

  private snapshot(): VoiceState {
    return {
      joined: this.joined,
      connecting: this.connecting,
      muted: this.muted,
      speaking: this.selfSpeaking && !this.muted,
      error: this.error,
      peers: [...this.connections.entries()].map(([participantId, c]) => ({
        participantId,
        displayName: c.displayName,
        connected: c.connected,
        speaking: c.speaking,
      })),
    };
  }

  private publish(): void {
    const state = this.snapshot();
    this.listeners.forEach((listener) => listener(state));
  }

  /* ── Joining and leaving ──────────────────────────────────────────────── */

  async join(): Promise<void> {
    if (this.joined || this.connecting) return;
    this.connecting = true;
    this.error = null;
    this.publish();

    try {
      this.stream = await navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS);
    } catch (err) {
      this.connecting = false;
      this.error =
        err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError")
          ? "Microphone access was blocked. Allow it in your browser's site settings and try again."
          : err instanceof DOMException && err.name === "NotFoundError"
            ? "No microphone found."
            : "Could not open the microphone.";
      this.publish();
      return;
    }

    this.joined = true;
    this.connecting = false;

    this.context = new AudioContext();
    this.selfMeter = this.meterFor(this.stream);
    this.startMetering();

    // Only now, with a live track to offer, do we tell the room.
    this.transport.announce("join");
    this.publish();
  }

  leave(): void {
    if (!this.joined) return;
    this.transport.announce("leave");
    this.teardown();
    this.publish();
  }

  /** Mute by giving the microphone back, not by sending silence.
   *
   *  Setting `track.enabled = false` is the usual trick, and it does stop the
   *  audio reaching anyone. What it does not do is close the device, so the
   *  browser goes on showing its recording indicator and the operating system
   *  goes on listing the tab as using the microphone. Being told you are muted
   *  while your machine says you are being recorded is not a reassuring
   *  combination, and the indicator is the one a person actually trusts.
   *
   *  So mute stops the track outright. The sender stays in place with no track
   *  on it, which keeps the peer connection up and needs no renegotiation, and
   *  unmuting opens the microphone again and hands the new track to each
   *  sender. Permission is already granted by then, so there is no second
   *  prompt. */
  async setMuted(muted: boolean): Promise<void> {
    if (!this.joined || muted === this.muted) return;
    this.muted = muted;
    this.publish();

    if (muted) {
      this.releaseMicrophone();
    } else if (!(await this.openMicrophone())) {
      // Taking it back failed -- unplugged, or revoked in site settings.
      this.muted = true;
    }
    this.publish();
  }

  /** Close the microphone and take the track off every sender. */
  private releaseMicrophone(): void {
    this.connections.forEach((c) => void c.sender.replaceTrack(null));
    this.selfMeter?.source.disconnect();
    this.selfMeter = null;
    this.selfSpeaking = false;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }

  /** Open the microphone and give the track to every sender. */
  private async openMicrophone(): Promise<boolean> {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS);
    } catch {
      this.error = "Could not reopen the microphone.";
      this.stream = null;
      return false;
    }

    this.error = null;
    const track = this.stream.getAudioTracks()[0] ?? null;
    this.connections.forEach((c) => void c.sender.replaceTrack(track));
    // A fresh stream needs a fresh meter: the old one was reading a track
    // that has since been stopped.
    this.selfMeter = this.meterFor(this.stream);
    this.selfLastLoudAt = 0;
    return true;
  }

  get isJoined(): boolean {
    return this.joined;
  }

  /** Called on unmount. Announces nothing: the socket closing says it for us. */
  destroy(): void {
    this.teardown();
    this.listeners.clear();
  }

  private teardown(): void {
    this.connections.forEach((c) => this.closeConnection(c));
    this.connections.clear();
    this.stopMetering();
    this.selfMeter = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    void this.context?.close();
    this.context = null;
    this.joined = false;
    this.connecting = false;
    this.muted = false;
    this.selfSpeaking = false;
  }

  private closeConnection(c: Connection): void {
    c.pc.onicecandidate = null;
    c.pc.ontrack = null;
    c.pc.onconnectionstatechange = null;
    c.pc.close();
    c.audio.srcObject = null;
    c.audio.remove();
    c.meter?.source.disconnect();
  }

  /* ── Handshake ────────────────────────────────────────────────────────── */

  /** Someone announced themselves. Greet them, then decide who offers. */
  async onPeerJoined(participantId: string, displayName: string, reply: boolean): Promise<void> {
    if (!this.joined || participantId === this.transport.selfId()) return;
    if (reply) this.transport.announce("hello");
    await this.maybeOffer(participantId, displayName);
  }

  onPeerLeft(participantId: string): void {
    const c = this.connections.get(participantId);
    if (!c) return;
    this.closeConnection(c);
    this.connections.delete(participantId);
    this.publish();
  }

  private async maybeOffer(participantId: string, displayName: string): Promise<void> {
    if (this.connections.has(participantId)) return;
    // The lower id waits to be called, so only one offer is ever in flight.
    if (this.transport.selfId() <= participantId) return;

    const c = this.connection(participantId, displayName);
    const offer = await c.pc.createOffer();
    await c.pc.setLocalDescription(offer);
    this.transport.signal("offer", participantId, { sdp: c.pc.localDescription?.sdp, type: offer.type });
  }

  async onSignal(
    kind: VoiceSignalKind,
    from: string,
    displayName: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    if (!this.joined) return;

    try {
      if (kind === "offer") {
        const c = this.connection(from, displayName);
        await c.pc.setRemoteDescription({ type: "offer", sdp: String(data.sdp) });
        await this.drainCandidates(c);
        const answer = await c.pc.createAnswer();
        await c.pc.setLocalDescription(answer);
        this.transport.signal("answer", from, { sdp: c.pc.localDescription?.sdp, type: answer.type });
        return;
      }

      const c = this.connections.get(from);
      if (!c) return;

      if (kind === "answer") {
        await c.pc.setRemoteDescription({ type: "answer", sdp: String(data.sdp) });
        await this.drainCandidates(c);
        return;
      }

      const candidate = data.candidate as RTCIceCandidateInit | undefined;
      if (!candidate) return;
      // ICE can outrun the description it belongs to; hold it until there is
      // somewhere to put it.
      if (c.pc.remoteDescription) await c.pc.addIceCandidate(candidate);
      else c.pending.push(candidate);
    } catch {
      /* A failed handshake shows up as a disconnected peer, which the roster
         already reports. Throwing here would take the socket handler with it. */
    }
  }

  private async drainCandidates(c: Connection): Promise<void> {
    const queued = c.pending.splice(0);
    for (const candidate of queued) {
      try {
        await c.pc.addIceCandidate(candidate);
      } catch {
        /* A stale candidate is not worth failing the call over. */
      }
    }
  }

  private connection(participantId: string, displayName: string): Connection {
    const existing = this.connections.get(participantId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: iceServers() });

    const audio = document.createElement("audio");
    audio.autoplay = true;
    // Kept out of the layout but in the document: some browsers will not play
    // a detached element.
    audio.style.display = "none";
    document.body.appendChild(audio);

    // A transceiver rather than addTrack, so the sender exists even while the
    // microphone is released. Someone joining the room while you are muted
    // still gets an audio line, and unmuting fills it in.
    const sender = pc.addTransceiver("audio", { direction: "sendrecv" }).sender;

    const c: Connection = {
      pc,
      displayName,
      audio,
      sender,
      pending: [],
      meter: null,
      connected: false,
      speaking: false,
      lastLoudAt: 0,
    };
    this.connections.set(participantId, c);

    const track = this.stream?.getAudioTracks()[0];
    if (track) void sender.replaceTrack(track);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.transport.signal("ice", participantId, { candidate: event.candidate.toJSON() });
      }
    };

    pc.ontrack = (event) => {
      const [remote] = event.streams;
      if (!remote) return;
      c.audio.srcObject = remote;
      void c.audio.play().catch(() => {
        /* Autoplay can be refused until the page has been interacted with.
           Joining is a click, so in practice it has been. */
      });
      if (this.context) c.meter = this.meterFor(remote);
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      c.connected = state === "connected";
      if (state === "failed" || state === "closed") this.onPeerLeft(participantId);
      else this.publish();
    };

    this.publish();
    return c;
  }

  /* ── Speaking indicator ───────────────────────────────────────────────── */

  private meterFor(stream: MediaStream): Meter | null {
    if (!this.context) return null;
    const source = this.context.createMediaStreamSource(stream);
    const analyser = this.context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    return { analyser, source, buffer: new Float32Array(new ArrayBuffer(analyser.fftSize * 4)) };
  }

  private startMetering(): void {
    const tick = () => {
      const now = Date.now();
      let changed = false;

      const read = (meter: Meter | null): boolean => {
        if (!meter) return false;
        meter.analyser.getFloatTimeDomainData(meter.buffer);
        let sum = 0;
        for (const sample of meter.buffer) sum += sample * sample;
        return Math.sqrt(sum / meter.buffer.length) > SPEAKING_THRESHOLD;
      };

      if (read(this.selfMeter)) this.selfLastLoudAt = now;
      const selfSpeaking = now - this.selfLastLoudAt < SPEAKING_HOLD_MS;
      if (selfSpeaking !== this.selfSpeaking) {
        this.selfSpeaking = selfSpeaking;
        changed = true;
      }

      this.connections.forEach((c) => {
        if (read(c.meter)) c.lastLoudAt = now;
        const speaking = now - c.lastLoudAt < SPEAKING_HOLD_MS;
        if (speaking !== c.speaking) {
          c.speaking = speaking;
          changed = true;
        }
      });

      // Only re-render when a dot actually turns on or off, not 60 times a
      // second.
      if (changed) this.publish();
      this.frame = window.requestAnimationFrame(tick);
    };
    this.frame = window.requestAnimationFrame(tick);
  }

  private stopMetering(): void {
    if (this.frame !== null) window.cancelAnimationFrame(this.frame);
    this.frame = null;
  }
}
