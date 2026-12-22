import { RoomClient } from "./room-client";

/* Render this route once, at build time, and serve the result to every room.
 *
 * `generateStaticParams` returning nothing looks odd, but it is the honest
 * answer: room codes are created at runtime, so there is no list to enumerate
 * ahead of time. Paired with force-static it tells Next that the segment's
 * value does not change the output — the shell is identical for every code —
 * so the first request for a given room caches a static page instead of
 * re-running a function for each one. */
export const dynamic = "force-static";

export function generateStaticParams() {
  return [];
}

export default function Page() {
  return <RoomClient />;
}
