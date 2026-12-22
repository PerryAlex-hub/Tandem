import { useMemo } from "react";
import type { ContestProblem, Problem } from "../../lib/types";
import { sanitizeProblemHtml } from "../../lib/sanitize-html";
import { DifficultyTag, EmptyState, Label, Tag } from "../ui/primitives";
import "./ProblemPane.css";

/** The problem statement. Prose switches to the proportional face here — it is
 *  the one place in the app with real reading to do. */
export function ProblemPane({
  problem,
  contest,
  onPick,
}: {
  problem: Problem | null;
  contest: ContestProblem | null;
  onPick: () => void;
}) {
  const html = useMemo(
    () => (problem ? sanitizeProblemHtml(problem.description_html) : ""),
    [problem],
  );

  // One entry point for both kinds, so the empty state and the "pick one"
  // button are written once rather than duplicated per catalogue.
  if (contest) return <ContestStatement problem={contest} />;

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

/** A competitive-programming statement.
 *
 *  Plain text rather than HTML, so there is nothing to sanitise and nothing
 *  to render as markup — the only structure is blank lines between
 *  paragraphs and the headings the sites all happen to use. */
function ContestStatement({ problem }: { problem: ContestProblem }) {
  const blocks = useMemo(
    () => problem.statement.replace(/\r\n/g, "\n").split(/\n\s*\n/).filter((b) => b.trim()),
    [problem.statement],
  );

  return (
    <article className="prob">
      <header className="prob__head">
        <div className="prob__idline">
          <span className="prob__id">{problem.source}</span>
          {problem.rating !== null && <Tag>{problem.rating}</Tag>}
          {problem.time_limit_ms !== null && (
            <span className="prob__meta tnum">{(problem.time_limit_ms / 1000).toFixed(problem.time_limit_ms % 1000 ? 1 : 0)}s</span>
          )}
          {problem.case_count > 0 && (
            <span className="prob__meta tnum">{problem.case_count} tests</span>
          )}
        </div>
        <h1 className="prob__title">{problem.title}</h1>

        {problem.tags.length > 0 && (
          <ul className="prob__tags">
            {problem.tags.map((tag) => (
              <li key={tag}>
                <Tag>{tag}</Tag>
              </li>
            ))}
          </ul>
        )}

        <div className="prob__note" role="note">
          <Label>Read stdin, print stdout</Label>
          <p>
            Write a whole program. It is run once per test case with that case&rsquo;s input on
            standard input, and whatever it prints is compared with the expected answer.
          </p>
        </div>
      </header>

      <div className="prob__body">
        {blocks.map((block, i) => {
          // These few words on their own line are the section markers every
          // one of these statements uses.
          const heading = /^(Input|Output|Note|Example|Examples|Constraints)\s*$/i.exec(block.trim());
          return heading ? (
            <h3 key={i}>{heading[1]}</h3>
          ) : (
            <p key={i} className="prob__plain">
              {block}
            </p>
          );
        })}

        {(problem.sample_input || problem.sample_output) && (
          <div className="prob__samples">
            <div>
              <Label>Sample input</Label>
              <pre>{problem.sample_input}</pre>
            </div>
            <div>
              <Label>Sample output</Label>
              <pre>{problem.sample_output}</pre>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
