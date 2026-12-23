/* Mirrors the backend's Pydantic schemas. Kept hand-written rather than
   generated so the shapes stay readable, but every field here corresponds to
   one in backend/app/schemas. */

export type Difficulty = "Easy" | "Medium" | "Hard";

export interface TopicTag {
  name: string;
  slug: string;
  id?: string;
}

export interface CodeSnippet {
  lang: string;
  langSlug: string;
  code: string;
}

/** Whether Submit can auto-grade a problem, and why not when it cannot. */
export interface GradingSupport {
  supported: boolean;
  reason: string | null;
}

export interface Problem {
  frontend_id: number;
  title_slug: string;
  title: string;
  difficulty: Difficulty;
  description_html: string;
  example_testcases: string;
  topic_tags: TopicTag[];
  code_snippets: CodeSnippet[];
  grading: GradingSupport | null;

  /** Every language Submit can grade this problem in. */
  gradable_languages: string[];
}

/* A competitive-programming problem: a whole program reading stdin, rather
   than a method to fill in. Deliberately not merged with Problem — they share
   almost no fields, and one type with everything optional would mean the UI
   guessing which half it was handed. */
export interface ContestProblem {
  slug: string;
  title: string;
  source: string;
  rating: number | null;
  tags: string[];
  statement: string;
  sample_input: string;
  sample_output: string;
  time_limit_ms: number | null;
  starter_code: string;
  case_count: number;
  grading: GradingSupport | null;

  /** Every language Submit can grade this in: all of them, for a contest
   *  problem, which is judged on what the program prints. */
  gradable_languages: string[];
}

/** One row in the picker. No statement: the list would be megabytes. */
export interface ContestEntry {
  slug: string;
  title: string;
  source: string;
  rating: number | null;
  tags: string[];
}

export interface CatalogEntry {
  frontend_id: number;
  title_slug: string;
  title: string;
  difficulty: Difficulty;
}

export interface Participant {
  id: string;
  display_name: string;
  joined_at: string;
}

/** Someone with at least one socket open on the room. */
export interface PresenceEntry {
  participant_id: string;
  display_name: string;
  connections: number;
}

export interface JoinResponse {
  participant: Participant;
  token: string;
  room_code: string;
}

export interface RoomSummary {
  id: string;
  code: string;
  created_at: string;
  current_problem_id: number | null;
  /** Set when the room is on a contest problem instead. Never both. */
  current_contest_slug: string | null;
  /** The language the whole room is working in. */
  current_language: string;
}

export interface RoomDetail extends RoomSummary {
  current_problem: Problem | null;
  current_contest: ContestProblem | null;
  participants: Participant[];
  online: PresenceEntry[];
}

export interface RunResult {
  language: string;
  stdout: string;
  stderr: string;
  exit_code: number | null;
  signal: string | null;
  timed_out: boolean;
}

export interface TestCaseResult {
  /** An argument list for interview problems, stdin text for contest ones. */
  input: unknown;
  expected: unknown;
  actual: unknown;
  passed: boolean;
  error: string | null;
}

export type SubmissionStatus = "graded" | "failed" | "unsupported";

export interface SubmissionResult {
  status: SubmissionStatus;
  passed: boolean;
  results: TestCaseResult[];
  stdout: string | null;
  stderr: string | null;
  detail: string | null;

  /** Which button produced this: Run checks a sample, Submit runs the lot. */
  kind: "run" | "submit";
  /** How many cases ran, and how many exist, so "3 of 80" can be shown. */
  cases_run: number;
  cases_available: number;
}

export interface HealthReport {
  status: "ok" | "degraded";
  checks: Record<string, { ok: boolean; detail?: string; languages?: string[] }>;
}

/* ── Websocket frames ────────────────────────────────────────────────────── */

export type ServerFrame =
  | { type: "connected"; payload: { room_code: string; participant_id: string; display_name: string } }
  | { type: "editor_sync"; payload: { update: string } }
  | { type: "whiteboard_sync"; payload: { update: string } }
  | { type: "presence_state"; payload: { participants: PresenceEntry[] } }
  | {
      type: "presence";
      payload: {
        event: "join" | "leave";
        participant_id: string;
        display_name: string;
        participants: PresenceEntry[];
      };
    }
  | { type: "editor_update"; payload: { update: string; from: string } }
  | { type: "whiteboard_update"; payload: { update: string; from: string } }
  | {
      type: "cursor";
      payload: { participant_id: string; display_name: string; anchor: number | null; head: number | null };
    }
  | { type: "chat"; payload: { participant_id: string; display_name: string; text: string } }
  | { type: "notice"; payload: { kind: "info" | "error"; text: string } }
  | { type: "set_problem"; payload: Problem }
  | { type: "set_contest_problem"; payload: ContestProblem }
  | { type: "run_result"; payload: RunResult }
  | { type: "submission_result"; payload: SubmissionResult }
  | { type: "set_language"; payload: { language: string } }
  | { type: "voice_join"; payload: { participant_id: string; display_name: string } }
  | { type: "voice_hello"; payload: { participant_id: string; display_name: string } }
  | { type: "voice_leave"; payload: { participant_id: string; display_name: string } }
  | {
      type: "voice_signal";
      payload: {
        kind: "offer" | "answer" | "ice";
        from: string;
        display_name: string;
        to: string;
        data: Record<string, unknown>;
      };
    }
  | { type: "pong"; payload: Record<string, never> }
  | { type: "error"; payload: { detail: string } };

export type ClientFrame =
  | { type: "editor_update"; payload: { update: string } }
  | { type: "whiteboard_update"; payload: { update: string } }
  | { type: "cursor"; payload: { anchor: number | null; head: number | null } }
  | { type: "chat"; payload: { text: string } }
  | {
      type: "voice";
      payload:
        | { kind: "join" | "hello" | "leave" }
        | { kind: "offer" | "answer" | "ice"; to: string; data: Record<string, unknown> };
    }
  | { type: "ping"; payload: Record<string, never> };

/** Close codes the backend uses, so the UI can explain what went wrong. */
export const CLOSE_REASON: Record<number, string> = {
  4401: "Your session for this room is no longer valid.",
  4403: "You are not a member of this room.",
  4404: "That room no longer exists.",
};
