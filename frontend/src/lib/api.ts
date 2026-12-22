import type {
  CatalogEntry,
  ContestEntry,
  ContestProblem,
  Difficulty,
  HealthReport,
  JoinResponse,
  Problem,
  PresenceEntry,
  RoomDetail,
  RoomSummary,
  RunResult,
  SubmissionResult,
} from "./types";

/* Read at build time, not at runtime: Next inlines NEXT_PUBLIC_* into the
 * client bundle, so this is a literal by the time a browser sees it. That is
 * why it must be set in Vercel *before* the build, and why changing it means a
 * redeploy rather than a restart.
 *
 * Written as a full `process.env.NEXT_PUBLIC_API_BASE` lookup rather than
 * destructured, because the inliner only substitutes the complete expression. */
export const API_BASE = (process.env.NEXT_PUBLIC_API_BASE ?? "http://127.0.0.1:8000").replace(/\/$/, "");

/** ws:// or wss:// derived from the API base, so one env var configures both. */
export const WS_BASE = API_BASE.replace(/^http/, "ws");

/** An HTTP error carrying the backend's `detail` message, so the UI can show
 *  what actually went wrong instead of a generic failure. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
  } catch {
    // A network-level failure, which for this app almost always means the
    // backend is not running. Say so rather than "Failed to fetch".
    throw new ApiError(0, "Cannot reach the Tandem backend. Is it running?");
  }

  if (!response.ok) {
    throw new ApiError(response.status, await readError(response));
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Pull a human message out of an error response.
 *  FastAPI returns `detail` as a string for HTTPException and as an array of
 *  field errors for validation failures, so both shapes are handled. */
async function readError(response: Response): Promise<string> {
  try {
    const body = await response.json();
    const detail = body?.detail;

    if (typeof detail === "string") return detail;

    if (Array.isArray(detail)) {
      return detail
        .map((d: { loc?: unknown[]; msg?: string }) => {
          const field = Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : undefined;
          return field ? `${String(field)}: ${d.msg ?? "invalid"}` : (d.msg ?? "invalid");
        })
        .join("; ");
    }
  } catch {
    /* fall through to the status text */
  }
  return response.statusText || `Request failed (${response.status})`;
}

const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export const api = {
  health: () => request<HealthReport>("/health"),

  languages: () => request<{ languages: string[]; detail?: string }>("/languages"),

  createRoom: () => request<RoomSummary>("/rooms/", { method: "POST" }),

  getRoom: (code: string) => request<RoomDetail>(`/rooms/${encodeURIComponent(code)}`),

  joinRoom: (code: string, displayName: string) =>
    request<JoinResponse>(`/rooms/${encodeURIComponent(code)}/join`, json({ display_name: displayName })),

  online: (code: string) => request<PresenceEntry[]>(`/rooms/${encodeURIComponent(code)}/online`),

  setProblem: (code: string, frontendId: number) =>
    request<Problem>(`/rooms/${encodeURIComponent(code)}/problem`, json({ frontend_id: frontendId })),

  setContestProblem: (code: string, slug: string) =>
    request<ContestProblem>(`/rooms/${encodeURIComponent(code)}/contest-problem`, json({ slug })),

  run: (code: string, body: { code: string; language: string; stdin: string }) =>
    request<RunResult>(`/rooms/${encodeURIComponent(code)}/run`, json(body)),

  submit: (code: string, source: string) =>
    request<SubmissionResult>(`/rooms/${encodeURIComponent(code)}/submit`, json({ code: source })),

  /** Check against the first few cases: same cases as submit, stopped early. */
  runTests: (code: string, source: string) =>
    request<SubmissionResult>(`/rooms/${encodeURIComponent(code)}/run-tests`, json({ code: source })),

  /** Switch the whole room's language, replacing the editor's starter code. */
  setLanguage: (code: string, language: string) =>
    request<{ language: string }>(`/rooms/${encodeURIComponent(code)}/language`, json({ language })),

  searchProblems: (params: { q?: string; difficulty?: Difficulty; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set("q", params.q);
    if (params.difficulty) qs.set("difficulty", params.difficulty);
    qs.set("limit", String(params.limit ?? 30));
    qs.set("offset", String(params.offset ?? 0));
    return request<CatalogEntry[]>(`/problems/search?${qs}`);
  },

  countProblems: (params: { q?: string; difficulty?: Difficulty }) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set("q", params.q);
    if (params.difficulty) qs.set("difficulty", params.difficulty);
    return request<{ total: number }>(`/problems/count?${qs}`);
  },

  getProblem: (frontendId: number) => request<Problem>(`/problems/${frontendId}`),

  randomProblem: (difficulty?: Difficulty) =>
    request<Problem>(`/problems/random${difficulty ? `?difficulty=${difficulty}` : ""}`),

  /* ── Contest problems ──────────────────────────────────────────────────
     A separate catalogue, searched on a numeric rating rather than an
     Easy/Medium/Hard band, so it gets its own calls rather than more
     optional arguments on the ones above. */

  searchContests: (params: {
    q?: string;
    minRating?: number;
    maxRating?: number;
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set("q", params.q);
    if (params.minRating != null) qs.set("min_rating", String(params.minRating));
    if (params.maxRating != null) qs.set("max_rating", String(params.maxRating));
    qs.set("limit", String(params.limit ?? 30));
    qs.set("offset", String(params.offset ?? 0));
    return request<ContestEntry[]>(`/contests/search?${qs}`);
  },

  countContests: (params: { q?: string; minRating?: number; maxRating?: number }) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set("q", params.q);
    if (params.minRating != null) qs.set("min_rating", String(params.minRating));
    if (params.maxRating != null) qs.set("max_rating", String(params.maxRating));
    return request<{ total: number }>(`/contests/count?${qs}`);
  },

  randomContest: (params: { minRating?: number; maxRating?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.minRating != null) qs.set("min_rating", String(params.minRating));
    if (params.maxRating != null) qs.set("max_rating", String(params.maxRating));
    return request<ContestProblem>(`/contests/random?${qs}`);
  },
};
