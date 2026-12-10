import { Link } from "@tanstack/react-router";
import "./Wordmark.css";

/* The mark: two offset bars for the two people in a room, then the name with
   a lime period. Drawn rather than lettered so it holds at 16px. */
export function Wordmark({ asLink = true }: { asLink?: boolean }) {
  const content = (
    <span className="wordmark">
      <svg className="wordmark__glyph" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="1" y="3" width="5" height="10" rx="0.5" fill="currentColor" />
        <rect x="8.5" y="6" width="5" height="10" rx="0.5" fill="var(--accent)" />
      </svg>
      <span className="wordmark__text">
        tandem<span className="wordmark__dot">.</span>
      </span>
    </span>
  );

  if (!asLink) return content;
  return (
    <Link to="/" className="wordmark__link" aria-label="Tandem home">
      {content}
    </Link>
  );
}
