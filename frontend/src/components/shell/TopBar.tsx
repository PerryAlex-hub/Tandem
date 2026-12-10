import { useState } from "react";
import type { PresenceEntry } from "../../lib/types";
import { Button, CodeCells, Label, Seat } from "../ui/primitives";
import { CopyIcon, SearchIcon } from "../ui/icons";
import { ThemeToggle } from "./ThemeToggle";
import { Wordmark } from "./Wordmark";
import "./TopBar.css";

/** Room chrome: identity on the left, the room code in the middle as the thing
 *  you read out to someone, presence and controls on the right. */
export function TopBar({
  roomCode,
  presence,
  selfId,
  onPickProblem,
}: {
  roomCode: string;
  presence: PresenceEntry[];
  selfId: string;
  onPickProblem: () => void;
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
            />
          ))}
          {overflow > 0 && <span className="topbar__more tnum">+{overflow}</span>}
        </div>

        <Button size="sm" onClick={onPickProblem}>
          <SearchIcon />
          Problem
        </Button>

        <ThemeToggle />
      </div>
    </header>
  );
}
