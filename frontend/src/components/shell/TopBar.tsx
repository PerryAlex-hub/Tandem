import { useState } from "react";
import type { PresenceEntry } from "../../lib/types";
import { Button, CodeCells, Label, Seat } from "../ui/primitives";
import { CopyIcon, SearchIcon } from "../ui/icons";
import { ThemeToggle } from "./ThemeToggle";
import { Wordmark } from "./Wordmark";
import { VoiceControls } from "../presence/VoiceControls";
import type { VoiceState } from "../../lib/voice";
import "./TopBar.css";

/** Room chrome: identity on the left, the room code in the middle as the thing
 *  you read out to someone, presence and controls on the right. */
export function TopBar({
  roomCode,
  presence,
  selfId,
  onPickProblem,
  voice,
  onJoinVoice,
  onLeaveVoice,
  onToggleMute,
}: {
  roomCode: string;
  presence: PresenceEntry[];
  selfId: string;
  onPickProblem: () => void;
  voice: VoiceState;
  onJoinVoice: () => void;
  onLeaveVoice: () => void;
  onToggleMute: () => void;
}) {
  const [copied, setCopied] = useState<"code" | "link" | null>(null);

  async function copy(what: "code" | "link") {
    const text = what === "code" ? roomCode : window.location.href;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard can be blocked without a user gesture or over plain http on
      // some hosts; the code is on screen either way.
      return;
    }
    setCopied(what);
    window.setTimeout(() => setCopied(null), 1600);
  }

  /* Who is in the call, so a seat can wear the dot. Your own entry is not in
     voice.peers — those are the other ends of your connections — so it is
     added here from your own state. */
  const inVoice = new Map(voice.peers.map((p) => [p.participantId, p.speaking]));
  if (voice.joined) inVoice.set(selfId, voice.speaking);

  const visible = presence.slice(0, 5);
  const overflow = presence.length - visible.length;

  return (
    <header className="topbar hair-b">
      <div className="topbar__left">
        <Wordmark />
      </div>

      <div className="topbar__center">
        <Label>Room</Label>
        <CodeCells code={roomCode} size="sm" onClick={() => copy("code")} title="Copy room code" />
        <button className="topbar__copy" onClick={() => copy("link")} type="button" title="Copy invite link">
          <CopyIcon />
          <span>{copied === "link" ? "Copied" : copied === "code" ? "Code copied" : "Invite"}</span>
        </button>
      </div>

      <div className="topbar__right">
        <div className="topbar__seats" title={presence.map((p) => p.display_name).join(", ")}>
          {visible.map((person) => (
            <Seat
              key={person.participant_id}
              name={person.display_name}
              participantId={person.participant_id}
              self={person.participant_id === selfId}
              voice={
                !inVoice.has(person.participant_id)
                  ? "off"
                  : inVoice.get(person.participant_id)
                    ? "speaking"
                    : "idle"
              }
            />
          ))}
          {overflow > 0 && <span className="topbar__more tnum">+{overflow}</span>}
        </div>

        <VoiceControls
          voice={voice}
          onJoin={onJoinVoice}
          onLeave={onLeaveVoice}
          onToggleMute={onToggleMute}
        />

        <Button size="sm" onClick={onPickProblem}>
          <SearchIcon />
          Problem
        </Button>

        <ThemeToggle />
      </div>
    </header>
  );
}
