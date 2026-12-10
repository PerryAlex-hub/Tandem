/* A narrow allowlist sanitiser for problem descriptions.
 *
 * The HTML comes from LeetCode by way of our own backend, which stores it
 * verbatim. That makes it third-party markup heading for innerHTML, so it gets
 * parsed and rebuilt against an allowlist rather than trusted. Anything not
 * named here is dropped, including every event handler and every attribute we
 * have no use for.
 *
 * Deliberately not a general-purpose sanitiser: the input is prose with code
 * blocks, lists, tables and the occasional image, and that is all it allows. */

const ALLOWED_TAGS = new Set([
  "p", "br", "hr", "div", "span",
  "strong", "b", "em", "i", "u", "s", "code", "pre", "kbd", "samp", "var",
  "ul", "ol", "li", "dl", "dt", "dd",
  "h1", "h2", "h3", "h4", "h5", "h6",
  "blockquote", "figure", "figcaption",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption",
  "sup", "sub", "small",
  "a", "img",
  "font", // LeetCode uses <font> for the follow-up note colouring
]);

/** Attributes allowed, per tag. Everything else — including every on* handler,
 *  style, and class — is stripped. */
const ALLOWED_ATTRS: Record<string, Set<string>> = {
  a: new Set(["href", "title"]),
  img: new Set(["src", "alt", "width", "height"]),
  td: new Set(["colspan", "rowspan"]),
  th: new Set(["colspan", "rowspan", "scope"]),
};

const SAFE_URL = /^(https?:|mailto:|\/|#)/i;

export function sanitizeProblemHtml(html: string): string {
  if (!html) return "";

  const doc = new DOMParser().parseFromString(`<div id="root">${html}</div>`, "text/html");
  const root = doc.getElementById("root");
  if (!root) return "";

  clean(root);
  return root.innerHTML;
}

function clean(node: Element): void {
  // Snapshot first: the list is live and we remove as we go.
  for (const child of [...node.children]) {
    const tag = child.tagName.toLowerCase();

    if (!ALLOWED_TAGS.has(tag)) {
      // Keep the text inside a disallowed wrapper, drop the wrapper — except
      // for elements whose content is code or data rather than prose.
      if (tag === "script" || tag === "style" || tag === "iframe" || tag === "object" || tag === "embed") {
        child.remove();
      } else {
        child.replaceWith(...child.childNodes);
      }
      continue;
    }

    const allowed = ALLOWED_ATTRS[tag] ?? new Set<string>();
    for (const attr of [...child.attributes]) {
      if (!allowed.has(attr.name.toLowerCase())) {
        child.removeAttribute(attr.name);
        continue;
      }
      // Block javascript: and data: URLs even on allowed attributes.
      if ((attr.name === "href" || attr.name === "src") && !SAFE_URL.test(attr.value.trim())) {
        child.removeAttribute(attr.name);
      }
    }

    if (tag === "a") {
      // External links from problem text open away from the room.
      child.setAttribute("target", "_blank");
      child.setAttribute("rel", "noopener noreferrer nofollow");
    }
    if (tag === "img") {
      child.setAttribute("loading", "lazy");
      child.setAttribute("decoding", "async");
    }

    clean(child);
  }
}
