import { useMemo } from "react";
import type { Problem } from "../../lib/types";
import { sanitizeProblemHtml } from "../../lib/sanitize-html";
import { DifficultyTag, EmptyState, Label, Tag } from "../ui/primitives";
import "./ProblemPane.css";

/** The problem statement. Prose switches to the proportional face here — it is
 *  the one place in the app with real reading to do. */
export function ProblemPane({ problem, onPick }: { problem: Problem | null; onPick: () => void }) {
  const html = useMemo(
    () => (problem ? sanitizeProblemHtml(problem.description_html) : ""),
    [problem],
  );

  if (!problem) {
    return (
      <EmptyState
        title="No problem selected"
        body="Pick one and it appears for everyone in the room at the same time."
        action={
          <button className="btn btn--primary btn--md" onClick={onPick} type="button">
            Choose a problem
          </button>
        }
      />
    );
  }

  const gradable = problem.grading?.supported ?? true;

  return (
    <article className="prob">
      <header className="prob__head">
        <div className="prob__idline">
          <span className="prob__id tnum">#{problem.frontend_id}</span>
          <DifficultyTag difficulty={problem.difficulty} />
        </div>
        <h1 className="prob__title">{problem.title}</h1>

        {problem.topic_tags.length > 0 && (
          <ul className="prob__tags">
            {problem.topic_tags.map((tag) => (
              <li key={tag.slug ?? tag.name}>
                <Tag>{tag.name}</Tag>
              </li>
            ))}
          </ul>
        )}

        {!gradable && (
          <div className="prob__warn" role="note">
            <Label>Run only</Label>
            <p>{problem.grading?.reason}</p>
          </div>
        )}
      </header>

      {/* LeetCode's own markup, allowlist-sanitised in sanitize-html.ts. */}
      <div className="prob__body" dangerouslySetInnerHTML={{ __html: html }} />
    </article>
  );
}
