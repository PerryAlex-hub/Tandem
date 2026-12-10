/* Where a participant's identity for a room is kept.
 *
 * Tandem has no accounts: the token the backend hands back from /join *is*
 * the identity. It goes in sessionStorage rather than localStorage so that a
 * second tab of the same room is a genuinely separate seat — which the
 * backend's per-socket presence counting already supports — and so a shared
 * machine does not leak a room across browser sessions.
 *
 * Every read is wrapped: sessionStorage throws in private mode in some
 * browsers, and a missing seat is a normal state, not an error. */

import type { Participant } from "./types";

export interface Seat {
  token: string;
  participant: Participant;
  roomCode: string;
}

const seatKey = (roomCode: string) => `tandem:seat:${roomCode.toUpperCase()}`;
const NAME_KEY = "tandem:display-name";

export function readSeat(roomCode: string): Seat | null {
  try {
    const raw = sessionStorage.getItem(seatKey(roomCode));
    if (!raw) return null;
    const seat = JSON.parse(raw) as Seat;
    return seat?.token && seat?.participant?.id ? seat : null;
  } catch {
    return null;
  }
}

export function writeSeat(seat: Seat): void {
  try {
    sessionStorage.setItem(seatKey(seat.roomCode), JSON.stringify(seat));
  } catch {
    /* Without storage the seat lives only in memory for this page. */
  }
}

export function clearSeat(roomCode: string): void {
  try {
    sessionStorage.removeItem(seatKey(roomCode));
  } catch {
    /* nothing to do */
  }
}

/** The display name is remembered across rooms, so you type it once. */
export function readRememberedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function rememberName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name.trim());
  } catch {
    /* nothing to do */
  }
}

/* ── Theme ──────────────────────────────────────────────────────────────── */

export type Theme = "dark" | "light";
const THEME_KEY = "tandem:theme";

export function readTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    /* fall through */
  }
  return "dark";
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* nothing to do */
  }
}
