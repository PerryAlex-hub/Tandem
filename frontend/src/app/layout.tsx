import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Providers } from "./providers";
import "../styles/global.css";

/* The two typefaces used to come from a <link> to fonts.googleapis.com in
 * index.html, which cost a DNS lookup, a TLS handshake and a render-blocking
 * stylesheet before the first glyph appeared. next/font downloads them at
 * build time and serves them from our own origin, so there is no third-party
 * request at runtime and no flash of fallback text.
 *
 * Each exposes a CSS variable, which styles/tokens.css consumes, so the font
 * stack is still declared in one place in CSS rather than scattered here. */
const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--next-font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "700"],
  variable: "--next-font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Tandem",
  description: "Collaborative coding rooms: shared editor, shared whiteboard, sandboxed execution.",
  icons: { icon: "/favicon.svg" },
};

export const viewport: Viewport = {
  themeColor: "#0B0B0C",
  width: "device-width",
  initialScale: 1,
};

/* Set the theme before the browser paints.
 *
 * The stored theme lives in localStorage, which the server cannot read, so the
 * HTML has to be sent with *some* theme on it. Sending the default and fixing
 * it in an effect means a light-theme user sees a dark flash on every cold
 * load. This runs synchronously in <head>, before any pixel is drawn, which is
 * the only way to avoid that without a cookie.
 *
 * It mirrors readTheme()/applyTheme() in lib/session.ts. Kept deliberately
 * tiny and duplicated rather than imported: it has to be inlineable, and it
 * runs before any bundle has loaded. */
const themeScript = `
(function () {
  try {
    var t = localStorage.getItem("tandem:theme");
    document.documentElement.dataset.theme = (t === "light" || t === "dark") ? t : "dark";
  } catch (e) {
    document.documentElement.dataset.theme = "dark";
  }
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    /* suppressHydrationWarning: the script above rewrites data-theme before
       React hydrates, so the server's attribute and the client's legitimately
       differ on this one element. */
    <html lang="en" data-theme="dark" className={`${inter.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
