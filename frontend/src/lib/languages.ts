import type { Problem } from "./types";

/* Tandem's language names, mapped to the slugs LeetCode files its starter
 * code under. Mirrors LANGUAGE_SLUGS in backend/app/api/routes/rooms.py; the
 * two have to agree, because the server picks the snippet it writes into the
 * shared editor and the client picks the one it compares against to decide
 * whether there is unsaved work. */
const LANGUAGE_SLUGS: Record<string, string[]> = {
  python: ["python3", "python"],
  javascript: ["javascript"],
  typescript: ["typescript"],
  java: ["java"],
  c: ["c"],
  "c++": ["cpp"],
  csharp: ["csharp"],
  go: ["golang", "go"],
  rust: ["rust"],
  ruby: ["ruby"],
  kotlin: ["kotlin"],
  php: ["php"],
  swift: ["swift"],
};

/** A problem's starter code in one language, or "" when it ships none. */
export function starterFor(problem: Problem, language: string): string {
  const slugs = LANGUAGE_SLUGS[language] ?? [language];
  for (const slug of slugs) {
    const snippet = problem.code_snippets?.find((s) => s.langSlug === slug);
    if (snippet?.code?.trim()) return snippet.code;
  }
  return "";
}

/** Whether a problem ships starter code for a language at all. */
export function hasStarter(problem: Problem | null, language: string): boolean {
  return problem ? starterFor(problem, language).length > 0 : false;
}

/** How the language reads in the UI. */
export function languageLabel(language: string): string {
  const special: Record<string, string> = {
    "c++": "C++",
    c: "C",
    csharp: "C#",
    php: "PHP",
    javascript: "JavaScript",
    typescript: "TypeScript",
  };
  return special[language] ?? language.charAt(0).toUpperCase() + language.slice(1);
}

/* What the editor's filename tab shows. Cosmetic -- nothing is written to
   disk -- but ".py" on a room running Go was simply wrong. */
const EXTENSIONS: Record<string, string> = {
  python: "py",
  javascript: "js",
  typescript: "ts",
  java: "java",
  c: "c",
  "c++": "cpp",
  csharp: "cs",
  go: "go",
  rust: "rs",
  ruby: "rb",
  kotlin: "kt",
  php: "php",
  swift: "swift",
};

/** The file extension a language's source usually carries. */
export function extensionFor(language: string): string {
  return EXTENSIONS[language] ?? "txt";
}
