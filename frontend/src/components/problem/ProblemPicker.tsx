import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import type { CatalogEntry, Difficulty } from "../../lib/types";
import { Button, DifficultyTag, Kbd, Label, Spinner } from "../ui/primitives";
import { DiceIcon, SearchIcon } from "../ui/icons";
import "./ProblemPicker.css";

const DIFFICULTIES: Difficulty[] = ["Easy", "Medium", "Hard"];
const PAGE_SIZE = 40;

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
  onChosen: (frontendId: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [difficulty, setDifficulty] = useState<Difficulty | null>(null);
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

  const results = useQuery({
    queryKey: ["problems", "search", debounced, difficulty, page],
    queryFn: () =>
      api.searchProblems({
        q: debounced || undefined,
        difficulty: difficulty ?? undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      }),
    enabled: open,
    placeholderData: (previous) => previous,
  });

  const total = useQuery({
    queryKey: ["problems", "count", debounced, difficulty],
    queryFn: () => api.countProblems({ q: debounced || undefined, difficulty: difficulty ?? undefined }),
    enabled: open,
  });

  // Fetching the full problem can take a moment the first time, because the
  // backend pulls it from the LeetCode API before caching it.
  const choose = useMutation({
    mutationFn: (frontendId: number) => api.setProblem(roomCode, frontendId),
    onSuccess: (problem) => {
      onChosen(problem.frontend_id);
      onClose();
    },
  });

  const roll = useMutation({
    mutationFn: async () => {
      const problem = await api.randomProblem(difficulty ?? undefined);
      return api.setProblem(roomCode, problem.frontend_id);
    },
    onSuccess: (problem) => {
      onChosen(problem.frontend_id);
      onClose();
    },
  });

  const items = results.data ?? [];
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
          choose.mutate(picked.frontend_id);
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
              totalCount ? `Search ${totalCount.toLocaleString()} problems by title…` : "Search problems by title…"
            }
            spellCheck={false}
            aria-label="Search problems"
          />
          {results.isFetching && <Spinner />}
          <button className="picker__esc" onClick={onClose} type="button">
            <Kbd>Esc</Kbd>
          </button>
        </div>

        <div className="picker__filters hair-b">
          <div className="picker__diffs">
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
            <Row
              key={entry.frontend_id}
              entry={entry}
              active={index === cursor}
              disabled={busy}
              onHover={() => setCursor(index)}
              onPick={() => choose.mutate(entry.frontend_id)}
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

function Row({
  entry,
  active,
  disabled,
  onHover,
  onPick,
}: {
  entry: CatalogEntry;
  active: boolean;
  disabled: boolean;
  onHover: () => void;
  onPick: () => void;
}) {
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
        <span className="picker__rowid tnum">{entry.frontend_id}</span>
        <span className="picker__rowtitle truncate">{entry.title}</span>
        <DifficultyTag difficulty={entry.difficulty} />
      </button>
    </li>
  );
}
