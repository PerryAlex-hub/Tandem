"use client";

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/* React Query's client is created inside a component rather than at module
 * scope. On the server a module-level client would be shared by every request,
 * so one visitor's cached rooms and problems could be handed to the next. One
 * client per mount keeps each browser tab's cache to itself. */
export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Problem bodies never change once fetched, and the catalog changes
            // rarely, so a generous stale time saves a lot of chatter.
            staleTime: 60_000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
