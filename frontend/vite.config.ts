import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    // The backend's CORS_ORIGINS defaults to localhost:3000, so the dev server
    // talks to it directly rather than through a proxy. Only the websocket
    // needs an absolute URL, which lib/api.ts builds from the same base.
  },
  build: {
    rollupOptions: {
      output: {
        /* Split the heavy third-party code out of the app bundle.
         *
         * Everything landed in one ~970kB file, so any change to our own code
         * invalidated the editor and CRDT libraries too and the whole thing
         * was downloaded again. These three move at a completely different
         * pace from the app, so they are worth caching separately.
         *
         * This is chunking only: the same modules load on the same pages.
         *
         * Vite 8 bundles with rolldown, which takes manualChunks only as a
         * function, so the grouping is written as one. */
        manualChunks(id: string) {
          if (!id.includes("node_modules")) return;
          if (id.includes("codemirror") || id.includes("@lezer")) return "vendor-editor";
          if (id.includes("yjs") || id.includes("lib0") || id.includes("y-protocols")) return "vendor-crdt";
          if (id.includes("@tanstack")) return "vendor-tanstack";
          if (id.includes("react")) return "vendor-react";
          return;
        },
      },
    },
  },
});
