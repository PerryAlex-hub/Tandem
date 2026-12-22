import type { VoiceState } from "../../lib/voice";
import { MicIcon, MicOffIcon } from "../ui/icons";
import "./VoiceControls.css";

/** The whole voice interface: one button to get in, one to mute, one to leave.
 *
 *  Nothing here touches the microphone until Join is pressed. A room that
 *  opened your mic on arrival would be both rude and, on most browsers, a
 *  permission prompt you would refuse. */
export function VoiceControls({
  voice,
  onJoin,
  onLeave,
  onToggleMute,
}: {
  voice: VoiceState;
  onJoin: () => void;
  onLeave: () => void;
  onToggleMute: () => void;
}) {
  if (!voice.joined) {
    return (
      <div className="voice">
        <button
          className="voice__join"
          type="button"
          onClick={onJoin}
          disabled={voice.connecting}
          title={voice.error ?? "Talk to everyone in the room"}
        >
          <MicIcon />
          <span>{voice.connecting ? "Starting…" : "Join voice"}</span>
        </button>
        {voice.error && (
          <span className="voice__error" role="status">
            {voice.error}
          </span>
        )}
      </div>
    );
  }

  const live = voice.peers.filter((p) => p.connected).length;

  return (
    <div className="voice" data-joined>
      <button
        className="voice__mute"
        type="button"
        onClick={onToggleMute}
        data-muted={voice.muted || undefined}
        data-speaking={voice.speaking || undefined}
        title={voice.muted ? "Unmute" : "Mute"}
        aria-pressed={voice.muted}
      >
        {voice.muted ? <MicOffIcon /> : <MicIcon />}
        <span>{voice.muted ? "Muted" : "Live"}</span>
      </button>

      <span className="voice__count tnum" title={`${live} other${live === 1 ? "" : "s"} connected`}>
        {live + 1}
      </span>

      <button className="voice__leave" type="button" onClick={onLeave} title="Leave voice">
        Leave
      </button>
    </div>
  );
}
