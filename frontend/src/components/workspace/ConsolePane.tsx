import { useMemo } from "react";
import type { GradingSupport, RunResult, SubmissionResult, TestCaseResult } from "../../lib/types";
import { Button, EmptyState, Label, Tag } from "../ui/primitives";
import { CheckIcon, CrossIcon } from "../ui/icons";
import "./ConsolePane.css";

/** Render a value the way the problem statement would write it. */
function formatValue(value: unknown): string {
  if (value === undefined) return "—";
  if (value === null) return "null";
  /* Quoting a one-line string earns its keep: it tells "12" from 12. Quoting a
     multi-line one does not -- that is stdout, and it should read as stdout. */
  if (typeof value === "string" && value.includes("\n")) return trim(value.replace(/\s+$/, ""));
  return trim(JSON.stringify(value));
}

/** Test data runs to kilobytes; the console is a few lines tall. */
const MAX_SHOWN = 600;

function trim(text: string): string {
  return text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN)}… (${text.length} chars)` : text;
}

/* Interview problems call a function, so the input is its argument list.
   Contest problems are whole programs, so the input is the stdin they are
   handed. Both arrive in the same field. */
function formatInput(input: unknown): string {
  if (Array.isArray(input)) return input.map(formatValue).join(", ");
  if (typeof input === "string") return trim(input.replace(/\s+$/, ""));
  return formatValue(input);
}

/* ── Run output ──────────────────────────────────────────────────────────── */

export function RunOutput({
  result,
  pending,
  heading = null,
}: {
  result: RunResult | null;
  pending: boolean;
  /* Set when the output came from a test run rather than a plain execution.
     That run exits through the harness, so its exit code says nothing about
     the submitted code and is left off. */
  heading?: string | null;
}) {
  if (pending) return <ConsoleBusy label="Running" />;

  if (!result) {
    return (
      <EmptyState
        title="Nothing run yet"
        body="Whatever your code prints shows up here — print, console.log, System.out.println, whichever your language uses. Run, or give it your own input first."
      />
    );
  }

  const failed = !heading && (result.timed_out || (result.exit_code !== 0 && result.exit_code !== null));

  return (
    <div className="console">
      <div className="console__summary" data-tone={failed ? "fail" : "pass"}>
        <span className="console__verdict">
          {heading
            ? heading
            : result.timed_out
              ? "Timed out"
              : result.exit_code === 0
                ? "Exited cleanly"
                : "Exited with an error"}
        </span>
        <span className="console__meta">
          <Tag>{result.language}</Tag>
          {!heading && <span className="label tnum">exit {result.exit_code ?? "—"}</span>}
          {result.signal && <span className="label">{result.signal}</span>}
        </span>
      </div>

      {result.timed_out && (
        <p className="console__note">
          The program was still running when the sandbox cut it off. Check for a loop that never ends.
        </p>
      )}

      <Stream
        label="stdout"
        text={result.stdout}
        empty="Your code printed nothing."
      />
      {result.stderr.trim() && <Stream label="stderr" text={result.stderr} tone="fail" />}
    </div>
  );
}

/* ── Submission results ──────────────────────────────────────────────────── */

export function SubmissionOutput({
  result,
  pending,
  grading,
  onRunInstead,
}: {
  result: SubmissionResult | null;
  pending: boolean;
  grading: GradingSupport | null | undefined;
  onRunInstead: () => void;
}) {
  if (pending) return <ConsoleBusy label="Judging" />;

  // Warn before anything is submitted, so nobody submits into a problem that
  // cannot be graded and reads the result as a failure of their code.
  if (!result && grading && !grading.supported) {
    return (
      <EmptyState
        title="Not auto-gradable"
        body={grading.reason ?? "Tandem cannot read this problem's test cases."}
        action={
          <Button onClick={onRunInstead} variant="primary">
            Use Run instead
          </Button>
        }
      />
    );
  }

  if (!result) {
    return (
      <EmptyState
        title="Nothing submitted yet"
        body="Run checks your solution against the first few test cases. Submit runs the whole set."
      />
    );
  }

  if (result.status === "unsupported") {
    return (
      <EmptyState
        title="Not auto-gradable"
        body={result.detail ?? "Tandem cannot read this problem's test cases."}
        action={
          <Button onClick={onRunInstead} variant="primary">
            Use Run instead
          </Button>
        }
      />
    );
  }

  const passed = result.results.filter((r) => r.passed).length;
  const total = result.results.length;
  // Run stops after a handful; Submit does not. Whether this result is a
  // sample decides how confidently it may be worded.
  const sampled = result.kind === "run" && result.cases_available > result.cases_run;

  return (
    <div className="console">
      <div className="console__summary" data-tone={result.passed ? "pass" : "fail"}>
        <span className="console__verdict">
          {result.status === "failed"
            ? "Did not run"
            : result.passed
              ? sampled
                ? `First ${total} passed`
                : "All tests passed"
              : `${total - passed} of ${total} failed`}
        </span>
        {total > 0 && (
          <span className="console__meta">
            {/* A passing sample is not a verdict, and saying "3/3" implies it
                is. Naming the whole set is the difference between "you are
                probably fine" and "you are done". */}
            {sampled && (
              <span className="console__sample">
                {result.cases_run} of {result.cases_available.toLocaleString()} cases
              </span>
            )}
            <span className="console__score tnum">
              {passed}/{total}
            </span>
          </span>
        )}
      </div>

      {result.detail && <p className="console__note console__note--fail">{result.detail}</p>}

      {total > 0 && (
        <ol className="cases">
          {result.results.map((testCase, index) => (
            <Case key={index} index={index} result={testCase} />
          ))}
        </ol>
      )}

      {result.stdout?.trim() && <Stream label="your output" text={result.stdout} />}
      {result.stderr?.trim() && <Stream label="stderr" text={result.stderr} tone="fail" />}
    </div>
  );
}

/** One test case: a status gutter, the input, and expected vs actual. */
function Case({ index, result }: { index: number; result: TestCaseResult }) {
  const input = useMemo(() => formatInput(result.input), [result.input]);

  return (
    <li className="case" data-passed={result.passed || undefined}>
      <div className="case__gutter" aria-hidden="true">
        {result.passed ? <CheckIcon /> : <CrossIcon />}
      </div>

      <div className="case__body">
        <div className="case__head">
          <Label>Case {index + 1}</Label>
          <span className="case__status">{result.passed ? "passed" : result.error ? "error" : "wrong answer"}</span>
        </div>

        <dl className="case__rows">
          <div className="case__row">
            <dt>
              <Label>Input</Label>
            </dt>
            <dd className="case__val">{input}</dd>
          </div>

          {result.error ? (
            <div className="case__row">
              <dt>
                <Label>Error</Label>
              </dt>
              <dd className="case__val case__val--fail">{result.error}</dd>
            </div>
          ) : (
            <>
              <div className="case__row">
                <dt>
                  <Label>Expected</Label>
                </dt>
                <dd className="case__val">{formatValue(result.expected)}</dd>
              </div>
              <div className="case__row">
                <dt>
                  <Label>Actual</Label>
                </dt>
                <dd className={`case__val ${result.passed ? "" : "case__val--fail"}`}>
                  {formatValue(result.actual)}
                </dd>
              </div>
            </>
          )}
        </dl>
      </div>
    </li>
  );
}

function Stream({
  label,
  text,
  tone,
  empty,
}: {
  label: string;
  text: string;
  tone?: "fail";
  empty?: string;
}) {
  const body = text.replace(/\n+$/, "");
  return (
    <div className="stream">
      <div className="stream__head">
        <Label>{label}</Label>
      </div>
      <pre className={`stream__body ${tone === "fail" ? "stream__body--fail" : ""}`}>
        {body || <span className="stream__empty">{empty ?? "—"}</span>}
      </pre>
    </div>
  );
}

function ConsoleBusy({ label }: { label: string }) {
  return (
    <div className="console__busy">
      {/* Three bars that cycle — reads as work happening in a sandbox, and
          avoids yet another spinner. */}
      <span className="console__bars" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <Label>{label}</Label>
    </div>
  );
}
