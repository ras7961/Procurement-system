/* eslint-disable -- Stage 26 deployment check. Manual kit, not part of the vitest suite.
 *
 * Checks a RUNNING production-mode server (npm run build, then next start with NODE_ENV=production) over HTTP: health, security headers,
 * session cookie flags, role access, error responses, and (optionally) that the server log holds no secrets. Synthetic scratch database only.
 *
 * Env: DEMO_SEED_PASSWORD (the scratch accounts' password), BASE (default http://localhost:3200; must equal APP_ORIGIN),
 * APP_LOG (path of the server's log file, for the log-hygiene checks), JWT_SECRET_VALUE (optional: the secret the server runs with, only to prove it is not logged),
 * EXPECT_AI (not_configured | available | unavailable; default not_configured).
 * Exit code 1 when any check fails.
 */
const fs = require("fs");
const B = process.env.BASE || "http://localhost:3200";
const PW = process.env.DEMO_SEED_PASSWORD;
if (!PW) { console.error("DEMO_SEED_PASSWORD is required"); process.exit(2); }
let failed = 0;
const ok = (name, cond, detail = "") => { if (!cond) failed++; console.log((cond ? "PASS " : "FAIL ") + name + (!cond && detail ? " - " + String(detail).slice(0, 200) : "")); };
async function call(method, path, body, { cookie, origin = B, raw, headers = {} } = {}) {
  const h = { ...(origin ? { origin } : {}), ...(cookie ? { cookie } : {}), ...headers };
  let payload = raw;
  if (raw === undefined && body !== undefined) { h["content-type"] = "application/json"; payload = JSON.stringify(body); }
  const r = await fetch(B + path, { method, headers: h, body: payload, redirect: "manual" });
  const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch {}
  return { status: r.status, j, text, headers: r.headers };
}
const ROLES = { admin: "admin@demo.test", broker: "broker1@demo.test", supplier: "supplier1@demo.test", committee: "committee1@demo.test" };
(async () => {
  let r = await call("GET", "/api/health", undefined, { origin: null });
  ok("H01 health answers 200 and reports production", r.status === 200 && r.j.environment === "production", r.text);
  ok("H02 health reports MongoDB up with a latency", r.j.checks?.database?.status === "up" && typeof r.j.checks.database.latencyMs === "number", r.text);
  ok("H03 health reports the AI as " + (process.env.EXPECT_AI || "not_configured") + " and the system stays healthy", r.j.checks?.ai?.status === (process.env.EXPECT_AI || "not_configured") && r.j.status === "healthy", r.text);
  ok("H04 health is not cacheable and leaks no connection string, secret or path", /no-store/.test(r.headers.get("cache-control") || "") && !/mongodb:\/\/|JWT_SECRET|\/home\/|node_modules|password/i.test(r.text), r.text);
  const hs = r.headers;
  ok("S01 HSTS is sent in production", /max-age=\d+/.test(hs.get("strict-transport-security") || ""));
  ok("S02 CSP blocks framing and other origins and has no unsafe-eval", /frame-ancestors 'none'/.test(hs.get("content-security-policy") || "") && !/unsafe-eval/.test(hs.get("content-security-policy") || ""));
  ok("S03 nosniff, frame deny and referrer policy are sent", hs.get("x-content-type-options") === "nosniff" && hs.get("x-frame-options") === "DENY" && !!hs.get("referrer-policy"));
  ok("S04 the server does not announce itself (no X-Powered-By)", !hs.get("x-powered-by"));
  r = await call("GET", "/login", undefined, { origin: null });
  ok("S05 pages carry the same security headers", r.status === 200 && /frame-ancestors 'none'/.test(r.headers.get("content-security-policy") || ""), r.status);
  r = await call("GET", "/api/nope-does-not-exist", undefined, { origin: null });
  ok("E01 an unknown route answers 404 without a stack trace or path", r.status === 404 && !/at .*\(|node_modules|\/home\//.test(r.text), r.text.slice(0, 120));

  const jar = {};
  for (const [role, email] of Object.entries(ROLES)) {
    r = await call("POST", "/api/auth/login", { email, password: PW });
    const sc = r.headers.get("set-cookie") || "";
    jar[role] = sc.split(";")[0];
    ok(`C01 ${role}: sign-in succeeds`, r.status === 200 && jar[role].startsWith("procurement_session="), r.status);
    if (role === "admin") {
      ok("C02 session cookie is HttpOnly, Secure, SameSite=Lax, Path=/ with a Max-Age", /HttpOnly/i.test(sc) && /;\s*Secure/i.test(sc) && /SameSite=Lax/i.test(sc) && /Path=\//.test(sc) && /Max-Age=\d+/.test(sc), sc.replace(/=[^;]+/, "=<redacted>"));
      const token = jar[role].split("=")[1];
      ok("C03 the token is not in the JSON response body", !r.text.includes(token), "");
    }
  }
  const expectStatus = async (label, role, method, path, want, body) => { const x = await call(method, path, body, { cookie: jar[role] }); ok(label, want.includes(x.status), `${x.status} ${x.text.slice(0, 100)}`); return x; };
  await expectStatus("R01 admin can list users", "admin", "GET", "/api/users", [200]);
  await expectStatus("R02 admin can read the audit trail", "admin", "GET", "/api/audit-events", [200]);
  await expectStatus("R03 broker can list tenders", "broker", "GET", "/api/tenders", [200]);
  await expectStatus("R04 broker cannot list users", "broker", "GET", "/api/users", [403]);
  await expectStatus("R05 supplier can list its own bids", "supplier", "GET", "/api/my-bids", [200]);
  await expectStatus("R06 supplier cannot list users or read the audit trail", "supplier", "GET", "/api/users", [403]);
  await expectStatus("R07 supplier cannot read the audit trail", "supplier", "GET", "/api/audit-events", [403]);
  await expectStatus("R08 supplier cannot create a tender", "supplier", "POST", "/api/tenders", [403], { title: "x" });
  await expectStatus("R09 committee cannot list users", "committee", "GET", "/api/users", [403]);
  await expectStatus("R10 committee cannot create a tender", "committee", "POST", "/api/tenders", [403], { title: "x" });
  r = await call("GET", "/api/tenders"); ok("R11 no session: 401", r.status === 401, r.status);
  r = await call("GET", "/api/tenders", undefined, { cookie: "procurement_session=not-a-token" }); ok("R12 a forged session cookie: 401", r.status === 401, r.status);
  r = await call("POST", "/api/auth/login", { email: ROLES.admin, password: PW }, { origin: "https://evil.example" }); ok("R13 a cross-site Origin is refused (403)", r.status === 403, r.status);
  r = await call("POST", "/api/auth/login", undefined, { raw: "x".repeat(40000), headers: { "content-type": "application/json" } }); ok("R14 an oversized body is refused (400 INVALID_REQUEST, too large)", r.status === 400 && /too large/i.test(r.text), r.status);
  r = await call("POST", "/api/auth/login", undefined, { raw: "email=a&password=b", headers: { "content-type": "application/x-www-form-urlencoded" } }); ok("R15 a non-JSON body is refused (400 INVALID_REQUEST, Content-Type)", r.status === 400 && /application\/json/.test(r.text), r.status);
  r = await call("GET", "/api/auth/me", undefined, { cookie: jar.supplier });
  ok("R16 /auth/me exposes no password hash or token", r.status === 200 && !/hash|argon|token/i.test(r.text), r.text.slice(0, 120));
  r = await call("POST", "/api/assistant", { question: "What is the next step?", history: [] }, { cookie: jar.broker });
  if ((process.env.EXPECT_AI || "not_configured") === "available") ok("A01 the assistant answers when the AI server is up", r.status === 200, r.status + " " + r.text.slice(0, 120));
  else ok("A01 with no AI the assistant answers a clean 4xx/5xx error JSON (not a crash) and core API still works", r.status >= 400 && r.status < 600 && r.j.error !== undefined && !/at .*\(|node_modules/.test(r.text), r.status + " " + r.text.slice(0, 160));
  await expectStatus("A02 core procurement still works while the AI is unavailable", "broker", "GET", "/api/tenders", [200]);
  r = await call("POST", "/api/auth/logout", {}, { cookie: jar.supplier }); ok("C04 sign-out succeeds and clears the cookie", r.status === 200 && /Max-Age=0/.test(r.headers.get("set-cookie") || ""), r.status);
  r = await call("GET", "/api/my-bids", undefined, { cookie: jar.supplier }); ok("C05 the signed-out session no longer works (revoked)", r.status === 401, r.status);

  if (process.env.APP_LOG && fs.existsSync(process.env.APP_LOG)) {
    const log = fs.readFileSync(process.env.APP_LOG, "utf8");
    ok("L01 the server log is not empty", log.length > 0);
    ok("L02 the log holds no password", !log.includes(PW));
    for (const [role, c] of Object.entries(jar)) ok(`L03 the log holds no ${role} session token`, !log.includes(c.split("=")[1]));
    ok("L04 the log holds no connection-string credentials or mongodb URI with a user", !/mongodb(\+srv)?:\/\/[^@\s]*@/.test(log));
    if (process.env.JWT_SECRET_VALUE) ok("L05 the log does not hold the signing secret", !log.includes(process.env.JWT_SECRET_VALUE));
    ok("L06 the log holds no argon2 password hash", !/\$argon2/.test(log));
  }
  console.log(failed === 0 ? "\nALL PASSED" : `\n${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error("script error:", e.message); process.exit(2); });
