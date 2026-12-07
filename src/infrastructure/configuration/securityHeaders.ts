/**
 * Stage 11: HTTP security headers for every response, built here (pure, testable) and applied in next.config.ts.
 *
 * The Content-Security-Policy keeps `script-src 'unsafe-inline'` because Next.js writes small inline scripts to start the page and a per-request
 * nonce would force every page to be dynamic; the policy still blocks every other origin, plugins, framing and base-tag/form hijacking. In development
 * 'unsafe-eval' and websockets are added for hot reload. HSTS is sent only in production (it must not be sent over plain http during development).
 */
export interface HeaderEntry { key: string; value: string }

export function buildContentSecurityPolicy(production: boolean): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${production ? "" : " 'unsafe-eval'"}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${production ? "" : " ws: wss:"}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(production ? ["upgrade-insecure-requests"] : []),
  ];
  return directives.join("; ");
}

export function buildSecurityHeaders(production: boolean): HeaderEntry[] {
  return [
    { key: "Content-Security-Policy", value: buildContentSecurityPolicy(production) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
    ...(production ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
  ];
}
