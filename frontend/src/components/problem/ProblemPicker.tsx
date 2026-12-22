import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import type { CatalogEntry, ContestEntry, ContestProblem, Difficulty, Problem } from "../../lib/types";
import { Button, DifficultyTag, Kbd, Label, Spinner } from "../ui/primitives";
import { DiceIcon, SearchIcon } from "../ui/icons";
import "./ProblemPicker.css";

const DIFFICULTIES: Difficulty[] = ["Easy", "Medium", "Hard"];
const PAGE_SIZE = 40;

/** Which catalogue is being browsed. */
type Source = "leetcode" | "contest";

/* Codeforces ratings as bands rather than a slider. The imported range is
   800-1600, and these three are how people already talk about it. */
const BANDS: { label: string; min: number; max: number }[] = [
  { label: "800-1000", min: 800, max: 1000 },
  { label: "1100-1300", min: 1100, max: 1300 },
  { label: "1400-1600", min: 1400, max: 1600 },
];

/** One line in the list, from either catalogue. */
type Row = CatalogEntry | ContestEntry;

/** What the picker hands back, so the room can show it without re-fetching. */
export type Picked =
  | { kind: "leetcode"; problem: Problem }
  | { kind: "contest"; problem: ContestProblem };

/* A command-palette over the catalog: type to filter, arrows to move, Enter to
 * set the problem for the whole room. Debounced so typing does not fire a
 * request per keystroke. */
export function ProblemPicker({
  roomCode,
  open,
  onClose,
  onChosen,
}: {
  roomCode: string;
  open: boolean;
  onClose: () => void;
  onChosen: (picked: Picked) => void;
}) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [source, setSource] = useState<Source>("leetcode");
  const [difficulty, setDifficulty] = useState<Difficulty | null>(null);
  const [band, setBand] = useState<number | null>(null);
  const [cursor, setCursor] = useState(0);
  const [page, setPage] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebounced(query);
      setPage(0);
      setCursor(0);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [open]);

  /* Switching catalogue invalidates the page and the highlight. */
  useEffect(() => {
    setPage(0);
    setCursor(0);
  }, [source, band]);

  const range = band === null ? {} : { minRating: BANDS[band]!.min, maxRating: BANDS[band]!.max };

  const results = useQuery({
    queryKey: ["picker", source, "search", debounced, difficulty, band, page],
    queryFn: (): Promise<Row[]> =>
      source === "leetcode"
        ? api.searchProblems({
            q: debounced || undefined,
            difficulty: difficulty ?? undefined,
            limit: PAGE_SIZE,
            offset: page * PAGE_SIZE,
          })
        : api.searchContests({
            q: debounced || undefined,
            ...range,
            limit: PAGE_SIZE,
            offset: page * PAGE_SIZE,
          }),
    enabled: open,
    /* Keeping the old rows on screen stops the list flickering between pages
       and keystrokes. Not across a catalogue switch, though: the row shapes
       differ, so the stale list would render as the wrong kind for a moment. */
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === source ? previous : undefined,
  });

  const total = useQuery({
    queryKey: ["picker", source, "count", debounced, difficulty, band],
    queryFn: () =>
      source === "leetcode"
        ? api.countProblems({ q: debounced || undefined, difficulty: difficulty ?? undefined })
        : api.countContests({ q: debounced || undefined, ...range }),
    enabled: open,
  });

  // Fetching the full problem can take a moment the first time, because the
  // backend pulls it from the LeetCode API before caching it.
  /* Both mutations already receive the full problem back from the server, so
     the room is handed that rather than an id to go and fetch again. */
  const choose = useMutation({
    mutationFn: async (entry: Row): Promise<Picked> =>
      "frontend_id" in entry
        ? { kind: "leetcode", problem: await api.setProblem(roomCode, entry.frontend_id) }
        : { kind: "contest", problem: await api.setContestProblem(roomCode, entry.slug) },
    onSuccess: (picked) => {
      onChosen(picked);
      onClose();
    },
  });

  const roll = useMutation({
    mutationFn: async (): Promise<Picked> => {
      if (source === "leetcode") {
        const problem = await api.randomProblem(difficulty ?? undefined);
        return { kind: "leetcode", problem: await api.setProblem(roomCode, problem.frontend_id) };
      }
      const problem = await api.randomContest(range);
      return { kind: "contest", problem: await api.setContestProblem(roomCode, problem.slug) };
    },
    onSuccess: (picked) => {
      onChosen(picked);
      onClose();
    },
  });

  const items: Row[] = results.data ?? [];
  const busy = choose.isPending || roll.isPending;
  const totalCount = total.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  /* Keep the highlighted row in view as the cursor moves by keyboard. */
  useEffect(() => {
    const node = listRef.current?.children[cursor] as HTMLElement | undefined;
    node?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        setCursor((c) => Math.min(c + 1, items.length - 1));
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setCursor((c) => Math.max(c - 1, 0));
      } else if (event.key === "Enter" && !busy) {
        const picked = items[cursor];
        if (picked) {
          event.preventDefault();
          choose.mutate(picked);
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, items, cursor, busy, choose, onClose]);

  if (!open) return null;

  return (
    <div className="picker" role="dialog" aria-modal="true" aria-label="Choose a problem">
      {/* A plain scrim, no blur: blur is the look we are avoiding. */}
      <button className="picker__scrim" onClick={onClose} aria-label="Close" type="button" />

      <div className="picker__panel">
        <div className="picker__search">
          <SearchIcon className="picker__searchicon" />
          <input
            ref={inputRef}
            className="picker__input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              /* The placeholder only shows while the box is empty, so this
                 count is the whole catalogue rather than a filtered match. */
              totalCount
                ? `Search ${totalCount.toLocaleString()} ${source === "contest" ? "Codeforces" : "interview"} problems…`
                : "Search problems by title…"
            }
            spellCheck={false}
            aria-label="Search problems"
          />
          {results.isFetching && <Spinner />}

          {/* Which catalogue the box searches, next to the box it scopes. */}
          <div className="picker__sources">
            <button
              className="picker__source"
              data-active={source === "leetcode" || undefined}
              onClick={() => setSource("leetcode")}
              type="button"
            >
              Interview
            </button>
            <button
              className="picker__source"
              data-active={source === "contest" || undefined}
              onClick={() => setSource("contest")}
              type="button"
            >
              Codeforces
            </button>
          </div>

          <button className="picker__esc" onClick={onClose} type="button">
            <Kbd>Esc</Kbd>
          </button>
        </div>

        <div className="picker__filters hair-b">
          <div className="picker__diffs">
            {source === "leetcode" ? (
              <>
                <button
                  className="picker__diff"
                  data-active={difficulty === null || undefined}
                  onClick={() => {
                    setDifficulty(null);
                    setPage(0);
                  }}
                  type="button"
                >
                  All
                </button>
                {DIFFICULTIES.map((level) => (
                  <button
                    key={level}
                    className="picker__diff"
                    data-active={difficulty === level || undefined}
                    data-level={level.toLowerCase()}
                    onClick={() => {
                      setDifficulty(difficulty === level ? null : level);
                      setPage(0);
                    }}
                    type="button"
                  >
                    {level}
                  </button>
                ))}
              </>
            ) : (
              <>
                <button
                  className="picker__diff"
                  data-active={band === null || undefined}
                  onClick={() => setBand(null)}
                  type="button"
                >
                  All
                </button>
                {BANDS.map((range_, index) => (
                  <button
                    key={range_.label}
                    className="picker__diff tnum"
                    data-active={band === index || undefined}
                    onClick={() => setBand(band === index ? null : index)}
                    type="button"
                  >
                    {range_.label}
                  </button>
                ))}
              </>
            )}
          </div>

          <div className="picker__filterright">
            <span className="label tnum">
              {total.isLoading ? "…" : `${totalCount.toLocaleString()} match`}
            </span>
            <Button size="sm" onClick={() => roll.mutate()} loading={roll.isPending} disabled={busy}>
              <DiceIcon />
              Random
            </Button>
          </div>
        </div>

        <ul className="picker__list scroll-y" ref={listRef} role="listbox">
          {items.map((entry, index) => (
            <PickerRow
              key={"frontend_id" in entry ? entry.frontend_id : entry.slug}
              entry={entry}
              active={index === cursor}
              disabled={busy}
              onHover={() => setCursor(index)}
              onPick={() => choose.mutate(entry)}
            />
          ))}

          {items.length === 0 && !results.isFetching && (
            <li className="picker__none">
              <Label>No problems match “{debounced}”</Label>
            </li>
          )}
        </ul>

        <footer className="picker__foot hair-t">
          <span className="picker__keys">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> move <Kbd>↵</Kbd> select
          </span>

          {pageCount > 1 && (
            <span className="picker__pager">
              <Button size="sm" disabled={page === 0 || busy} onClick={() => setPage((p) => p - 1)}>
                Prev
              </Button>
              <span className="label tnum">
                {page + 1} / {pageCount}
              </span>
              <Button size="sm" disabled={page + 1 >= pageCount || busy} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </span>
          )}
        </footer>

        {choose.isError && (
          <p className="picker__error" role="alert">
            {(choose.error as Error).message}
          </p>
        )}
      </div>
    </div>
  );
}

function PickerRow({
  entry,
  active,
  disabled,
  onHover,
  onPick,
}: {
  entry: Row;
  active: boolean;
  disabled: boolean;
  onHover: () => void;
  onPick: () => void;
}) {
  /* A LeetCode entry has a number; a contest entry has a rating and a slug. */
  const leetcode = "frontend_id" in entry;

  return (
    <li>
      <button
        className="picker__row"
        data-active={active || undefined}
        role="option"
        aria-selected={active}
        onMouseEnter={onHover}
        onClick={onPick}
        disabled={disabled}
        type="button"
      >
        {leetcode ? (
          <>
            <span className="picker__rowid tnum">{entry.frontend_id}</span>
            <span className="picker__rowtitle truncate">{entry.title}</span>
            <DifficultyTag difficulty={entry.difficulty} />
          </>
        ) : (
          <>
            <span className="picker__rowid tnum">{entry.rating ?? "—"}</span>
            <span className="picker__rowtitle truncate">{entry.title}</span>
            <span className="picker__rowtags truncate">{entry.tags.slice(0, 3).join(", ")}</span>
          </>
        )}
      </button>
    </li>
  );
}
