import type { NextConfig } from "next";

/* Tandem is a single-page app in all but name: every route is interactive and
 * every byte of state lives in the browser (CodeMirror, two Yjs documents, a
 * websocket). So there is nothing here to pre-render against a database, and
 * the config stays deliberately small.
 *
 * Chunking is left to Next. Vite needed a hand-written manualChunks to stop
 * the editor and CRDT libraries from being re-downloaded on every app change;
 * Next's bundler already splits per-route and keeps a stable vendor chunk, so
 * that configuration would only fight it. */
const nextConfig: NextConfig = {
  reactStrictMode: true,

  // Fail the production build on a type error instead of shipping it. This is
  // Next's default, but it is the one default worth stating out loud: the
  // previous `vite build` ran `tsc --noEmit` first, and losing that silently
  // would be a real regression.
  typescript: { ignoreBuildErrors: false },
};

export default nextConfig;
