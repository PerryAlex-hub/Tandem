"use client";

import { useParams } from "next/navigation";
import { RoomPage } from "../../../routes/room";

/* The room code is read in the browser rather than on the server.
 *
 * Reading `params` in the server component would force `/r/[code]` to be
 * rendered per request: every room link would wake a function just to
 * interpolate six characters into HTML that carries no room data anyway — the
 * editor, the board and the roster all arrive over the websocket after mount.
 * Reading it here instead lets the route ship as one static shell, the same
 * bytes for every room, served from the CDN.
 *
 * `useParams` types a segment as `string | string[]` because it may be a
 * catch-all. This one cannot be, so the array case is narrowed away rather
 * than handled. */
export function RoomClient() {
  const params = useParams<{ code: string }>();
  const code = Array.isArray(params.code) ? (params.code[0] ?? "") : (params.code ?? "");

  return <RoomPage code={code} />;
}
