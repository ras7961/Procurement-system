/**
 * Stage 27 — the only internal links the assistant may put in a next step.
 *
 * The model is asked for `href` values, but a model can invent a URL (an external site, a route that does not exist, a traversal).
 * Every href is therefore checked here before it reaches the browser: it must be a relative, internal route that matches the real
 * application pages. Anything else is dropped. This keeps a clickable answer inside the application.
 */
const ID = "[A-Za-z0-9._~-]{1,100}";

const EXACT = new Set([
  "/", "/dashboard", "/assistant", "/account", "/account/password",
  "/requests", "/requests/new", "/tenders", "/tenders/new", "/bids", "/suppliers", "/suppliers/me",
  "/awards", "/contracts", "/contracts/new", "/committee", "/insights/delay-risk", "/reports",
  "/audit", "/documents", "/notifications", "/users", "/roles", "/authority",
]);

const PATTERNS: readonly RegExp[] = [
  new RegExp(`^/requests/${ID}$`),
  new RegExp(`^/tenders/${ID}$`),
  new RegExp(`^/tenders/${ID}/(edit|bids|analysis|evaluation|committee|bid)$`),
  new RegExp(`^/bids/${ID}$`),
  new RegExp(`^/suppliers/${ID}$`),
  new RegExp(`^/awards/${ID}$`),
  new RegExp(`^/contracts/${ID}$`),
  new RegExp(`^/committee/${ID}$`),
];

const MAX_HREF_LENGTH = 300;

/** True only for a clean, internal application route. Rejects external URLs, protocol-relative URLs, ".." and whitespace. */
export function isAllowedAssistantHref(href: unknown): href is string {
  if (typeof href !== "string") return false;
  const value = href.trim();
  if (value.length === 0 || value.length > MAX_HREF_LENGTH) return false;
  if (!value.startsWith("/") || value.startsWith("//")) return false;
  if (value.includes("\\") || value.includes("..") || /\s/.test(value)) return false;
  if (value.includes("?") || value.includes("#")) return false;
  return EXACT.has(value) || PATTERNS.some((pattern) => pattern.test(value));
}
