import { Outlet, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { LandingPage } from "./routes/landing";
import { RoomPage } from "./routes/room";
import { NotFoundPage } from "./routes/not-found";

/* Routes are defined in code rather than by file convention. There are only
   two of them, and being able to read the whole route tree in one place is
   worth more here than the generated-tree ergonomics. */

const rootRoute = createRootRoute({
  component: Outlet,
  notFoundComponent: NotFoundPage,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: LandingPage,
});

/* `/r/$code` keeps the shareable URL short enough to read down a phone line,
   which is the whole point of the room code. */
const roomRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/r/$code",
  component: RoomPage,
});

const routeTree = rootRoute.addChildren([indexRoute, roomRoute]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  // The room owns a websocket and two CRDT documents, so it must not be kept
  // alive after navigating away.
  defaultGcTime: 0,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
