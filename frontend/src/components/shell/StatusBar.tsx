import type { ConnectionState } from "../../lib/room-socket";
import { languageLabel } from "../../lib/languages";
import type { GradingSupport } from "../../lib/types";
import "./StatusBar.css";

/* A status line in the spirit of an editor's: everything about the session's
 * health in one row, always in the same place, never in the way. This is where
 * connection state lives, so nothing else in the UI has to shout about it. */
export function StatusBar({
  state,
  latency,
  language,
  languages,
  onLanguage,
  cursor,
  participants,
  grading,
  problemTitle,
}: {
  state: ConnectionState;
  latency: number | null;
  language: string;
  languages: string[];
  onLanguage: (language: string) => void;
  cursor: { line: number; column: number } | null;
  participants: number;
  grading: GradingSupport | null | undefined;
  problemTitle: string | null;
}) {
  const tone = state === "live" ? "live" : state === "closed" ? "down" : "wait";
  const label =
    state === "live" ? "live" : state === "connecting" ? "connecting" : state === "reconnecting" ? "reconnecting" : "offline";

  return (
    <footer className="status">
      {/* The connection cell is the leftmost and the only coloured one, so a
          glance at the corner answers "is this still working?". */}
      <span className="status__cell status__conn" data-tone={tone}>
        <span className="status__lamp" />
        {label}
        {state === "live" && latency != null && <span className="status__latency tnum">{latency}ms</span>}
      </span>

      <span className="status__cell">
        {participants} {participants === 1 ? "person" : "people"}
      </span>

      <label className="status__cell status__lang">
        <span className="sr-only">Editor language</span>
        <select value={language} onChange={(event) => onLanguage(event.target.value)}>
          {languages.map((name) => (
            <option key={name} value={name}>
              {languageLabel(name)}
            </option>
          ))}
        </select>
      </label>

      {grading && !grading.supported && (
        <span className="status__cell status__warn" title={grading.reason ?? undefined}>
          run only
        </span>
      )}

      <span className="status__spacer" />

      {problemTitle && <span className="status__cell status__problem truncate">{problemTitle}</span>}

      {cursor && (
        <span className="status__cell tnum">
          {cursor.line}:{cursor.column}
        </span>
      )}

      <span className="status__cell status__brand">tandem</span>
    </footer>
  );
}
