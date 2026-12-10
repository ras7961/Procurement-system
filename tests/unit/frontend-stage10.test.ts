import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { loginProblems, registerProblems, safeNext } from "@/presentation/auth/authRules";
import { bidBody, bidProblems, canChangeBid } from "@/presentation/bids/bidView";
import { contractActions, contractProblems, milestoneActions, milestoneProblems } from "@/presentation/contracts/contractView";
import { formFromEvaluation, scoreBody, scoreProblems, sortFindings } from "@/presentation/evaluation/evaluationView";
import { api, qs } from "@/presentation/shell/apiClient";
import { AppHeaderView } from "@/presentation/shell/AppHeaderView";
import { isObj, listOf } from "@/presentation/shell/data";
import { navFor, quickActionsFor } from "@/presentation/shell/navigation";
import { DocumentPanelView } from "@/presentation/documents/DocumentPanelView";
import { ConfirmDialog, Pager, StatusBadge, Table } from "@/presentation/shell/ui";
import { supplierProblems } from "@/presentation/suppliers/supplierView";
import { actionsFor, filterByText, isoToLocal, lines, localToIso, tenderBody, tenderProblems, type TenderDto } from "@/presentation/tenders/tenderView";
import { authorityProblems, authorityRows } from "@/presentation/authority/AuthorityPage";
import { justificationProblem } from "@/presentation/awards/AwardScreens";

// MOCKED frontend tests: pure helpers, static markup, and the API client against a fake fetch. No browser, no DOM, no real backend (the API itself is covered by the route-level and MongoDB suites).
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const links = (role: string) => navFor(role).map((i) => i.href);

describe("role-based navigation (links only; the server is the authority)", () => {
  it("each role sees only its own links; an unknown role or none sees only the dashboard", () => {
    expect(links("Supplier")).not.toEqual(expect.arrayContaining(["/awards"]));
    expect(links("Supplier")).not.toContain("/authority");
    expect(links("Supplier")).not.toContain("/suppliers");
    expect(links("Procurement Broker")).not.toContain("/authority");
    expect(links("Evaluation Committee")).not.toContain("/contracts");
    expect(links("Administrator")).toContain("/authority");
    expect(links("Procurement Broker")).toEqual(expect.arrayContaining(["/tenders", "/suppliers", "/contracts", "/reports"]));
    for (const odd of ["admin", "", null, undefined, "__proto__", "constructor"]) expect(navFor(odd)).toEqual([{ href: "/dashboard", label: "Dashboard" }, { href: "/assistant", label: "AI assistant" }]); // Stage 18: the assistant link is common to every signed-in role; the API authorizes
    expect(quickActionsFor("Procurement Broker").map((a) => a.href)).toContain("/tenders/new");
    expect(quickActionsFor("Supplier").map((a) => a.href)).not.toContain("/tenders/new");
    expect(quickActionsFor("nobody")).toEqual([]);
  });
  it("header: signed-out shows sign-in links only; signed-in shows the role's links, the name and sign out; loading shows no links", () => {
    const h = (session: Parameters<typeof AppHeaderView>[0]["session"]) => renderToStaticMarkup(createElement(AppHeaderView, { session, busy: false, onLogout: () => undefined }));
    const out = h({ kind: "signedOut" });
    expect(out).toContain("/login"); expect(out).toContain("/register"); expect(out).not.toContain("/tenders");
    const supplier = h({ kind: "signedIn", fullName: "<b>Sam</b>", roleName: "Supplier" });
    expect(supplier).toContain("/bids"); expect(supplier).not.toContain("/authority"); expect(supplier).toContain("Sign out"); expect(supplier).not.toContain("<b>Sam</b>");
    expect(h({ kind: "loading" })).not.toContain("/tenders");
  });
});

describe("api client", () => {
  it("returns data on success, safe messages on refusal, friendly text for 5xx and network failure, and never throws", async () => {
    expect(await api("GET", "/x", undefined, async () => json(200, { success: true, data: { a: 1 }, message: "ok" }))).toEqual({ ok: true, data: { a: 1 }, message: "ok" });
    expect(await api("POST", "/x", {}, async () => json(409, { error: { code: "CONFLICT", message: "Already decided." } }))).toMatchObject({ ok: false, status: 409, message: "Already decided." });
    expect(await api("GET", "/x", undefined, async () => json(500, { error: { message: "stack trace /srv/app.js" } }))).toMatchObject({ ok: false, message: "Something went wrong. Please try again." });
    expect(await api("GET", "/x", undefined, async () => json(401, null))).toMatchObject({ ok: false, status: 401, message: "Your session has ended. Please sign in again." });
    expect(await api("GET", "/x", undefined, async () => { throw new Error("offline"); })).toMatchObject({ ok: false, status: 0, code: "NETWORK" });
    expect(await api("GET", "/x", undefined, async () => new Response("<html>", { status: 200 }))).toMatchObject({ ok: false });
  });
  it("sends the cookie, JSON body only when given, and no identity or role of its own", async () => {
    const seen: RequestInit[] = [];
    await api("POST", "/api/bids", { a: 1 }, async (_u, init) => { seen.push(init ?? {}); return json(200, { success: true, data: {} }); });
    await api("GET", "/api/bids", undefined, async (_u, init) => { seen.push(init ?? {}); return json(200, { success: true, data: {} }); });
    expect(seen[0]).toMatchObject({ method: "POST", credentials: "same-origin", body: '{"a":1}' });
    expect(seen[1]).toEqual({ method: "GET", credentials: "same-origin" });
  });
  it("qs drops empty values and repeats arrays", () => {
    expect(qs({ a: "", b: undefined, c: null, d: 0, e: ["x", "y"] })).toBe("?d=0&e=x&e=y");
    expect(qs({})).toBe("");
  });
  it("defensive payload readers", () => {
    expect(listOf({ tenders: [1] }, "tenders")).toEqual([1]);
    for (const bad of [null, "x", 3, { tenders: "no" }, []]) expect(listOf(bad, "tenders")).toEqual([]);
    expect(isObj([])).toBe(false);
  });
});

describe("authentication forms", () => {
  it("login and registration validation", () => {
    expect(Object.keys(loginProblems({ email: "nope", password: "" }))).toEqual(["email", "password"]);
    expect(loginProblems({ email: "a@b.co", password: "x" })).toEqual({});
    expect(Object.keys(registerProblems({ fullName: " ", email: "a", password: "short", confirm: "other" })).sort()).toEqual(["confirm", "email", "fullName", "password"]);
    expect(registerProblems({ fullName: "A", email: "a@b.co", password: "longenough", confirm: "longenough" })).toEqual({});
  });
  it("the post-login redirect only accepts same-site paths", () => {
    expect(safeNext("/tenders?x=1")).toBe("/tenders?x=1");
    for (const bad of [null, "", "//evil.example", "https://evil.example", "javascript:alert(1)", "tenders", "/\\evil"]) expect(safeNext(bad)).toBe("/dashboard");
  });
});

describe("tender screens", () => {
  const ok = { title: "T", description: "D", category: "C", estimatedBudget: "100", submissionDeadline: "2031-01-01T10:00", requirements: "a\n\n b ", evaluationCriteria: "" };
  it("form validation and request body", () => {
    expect(tenderProblems(ok, new Date("2030-01-01T00:00:00Z"))).toEqual({});
    expect(Object.keys(tenderProblems({ ...ok, title: "", estimatedBudget: "0", submissionDeadline: "" }, new Date("2030-01-01")))).toEqual(["title", "estimatedBudget", "submissionDeadline"]);
    expect(tenderProblems({ ...ok, submissionDeadline: "2020-01-01T10:00" }, new Date("2030-01-01")).submissionDeadline).toMatch(/future/);
    const body = tenderBody(ok);
    expect(body.requirements).toEqual(["a", "b"]);
    expect(Object.keys(body).sort()).toEqual(["category", "description", "estimatedBudget", "evaluationCriteria", "requirements", "submissionDeadline", "title"]); // no brokerId / status: the server decides
  });
  it("deadline conversion round-trips and rejects junk", () => {
    expect(localToIso("nonsense")).toBeNull();
    const iso = localToIso("2031-05-06T07:08") as string;
    expect(isoToLocal(iso)).toBe("2031-05-06T07:08");
    expect(lines(" a \r\n\r\nb")).toEqual(["a", "b"]);
  });
  it("offers lifecycle actions only for managers and the right status", () => {
    expect(actionsFor("Draft", true)).toEqual(["edit", "publish", "delete"]);
    expect(actionsFor("Published", true)).toEqual(["close", "cancel"]);
    for (const s of ["Closed", "Awarded", "Cancelled", "weird"]) expect(actionsFor(s, true)).toEqual([]);
    expect(actionsFor("Draft", false)).toEqual([]);
  });
  it("text search is local and case-insensitive", () => {
    const t = (title: string) => ({ tenderId: title, title, category: "x", description: "" }) as TenderDto;
    expect(filterByText([t("Road works"), t("Laptops")], " ROAD ").map((x) => x.title)).toEqual(["Road works"]);
    expect(filterByText([t("a")], "")).toHaveLength(1);
  });
});

describe("bids, suppliers, contracts, awards, authority, evaluation helpers", () => {
  it("bid form", () => {
    expect(Object.keys(bidProblems({ technicalProposal: "", financialProposal: "-1" }))).toEqual(["technicalProposal", "financialProposal"]);
    expect(bidBody({ technicalProposal: " t ", financialProposal: "12.5" })).toEqual({ technicalProposal: "t", financialProposal: 12.5 });
    expect(canChangeBid("Submitted")).toBe(true); expect(canChangeBid("Accepted")).toBe(false);
  });
  it("supplier form", () => {
    expect(Object.keys(supplierProblems({ companyName: "", registrationNumber: "1", email: "bad", phoneNumber: "1", address: "a" }))).toEqual(["companyName", "email"]);
  });
  it("contract and milestone actions follow status; forms validate dates", () => {
    expect(contractActions("Draft")).toEqual(["activate"]);
    expect(contractActions("Active")).toEqual(["suspend", "complete", "terminate"]);
    for (const s of ["Completed", "Terminated"]) expect(contractActions(s)).toEqual([]);
    expect(milestoneActions("Pending", "supplier")).toEqual(["start"]);
    expect(milestoneActions("In Progress", "supplier")).toEqual(["submit-deliverable"]);
    expect(milestoneActions("In Progress", "staff")).toEqual(["verify", "approve", "reject"]);
    expect(milestoneActions("Completed", "staff")).toEqual([]);
    expect(milestoneProblems({ milestoneName: "", description: "", dueDate: "x", paymentAmount: "-1" })).toHaveProperty("dueDate");
    const base = { awardId: "a", contractTitle: "t", contractDescription: "d", contractAmount: "5", startDate: "2031-01-02", endDate: "2031-01-01", termsAndConditions: "x" };
    expect(contractProblems(base).endDate).toMatch(/before/);
    expect(contractProblems({ ...base, endDate: "2031-02-01" })).toEqual({});
  });
  it("award decisions need a justification", () => {
    expect(justificationProblem("  ")).not.toBeNull(); expect(justificationProblem("because")).toBeNull(); expect(justificationProblem("x".repeat(2001))).not.toBeNull();
  });
  it("authority form and payload tolerance", () => {
    expect(Object.keys(authorityProblems({ userEmail: "", tenderId: "a b", expiresAt: "zz" }))).toEqual(["userEmail", "tenderId", "expiresAt"]);
    expect(authorityProblems({ userEmail: "broker@example.com", tenderId: "t-1", expiresAt: "" })).toEqual({});
    expect(authorityRows(null)).toEqual([]); expect(authorityRows({ assignments: [{ authorityId: "1" }] })).toHaveLength(1);
  });
  it("evaluation scoring: 0-100, compliance required, body carries no evaluator or status", () => {
    expect(Object.keys(scoreProblems({ technicalScore: "101", financialScore: "", complianceResult: "", comments: "" }))).toEqual(["technicalScore", "financialScore", "complianceResult"]);
    const f = { technicalScore: "80", financialScore: "70", complianceResult: "Compliant", comments: " ok " };
    expect(scoreProblems(f)).toEqual({}); expect(scoreBody(f)).toEqual({ technicalScore: 80, financialScore: 70, complianceResult: "Compliant", comments: "ok" });
    // lowest-evaluated-price tenders have no financial score: not required, and never sent (the API rejects it)
    const noFin = { ...f, financialScore: "" };
    expect(scoreProblems(noFin, false)).toEqual({}); expect(scoreBody(noFin, false)).not.toHaveProperty("financialScore");
    expect(formFromEvaluation({ technicalScore: null, financialScore: 5, complianceResult: null, comments: "" } as never).technicalScore).toBe("");
    expect(sortFindings([{ severity: "Low" }, { severity: "High" }, { severity: "Info" }] as never).map((x) => x.severity)).toEqual(["High", "Low", "Info"]);
  });
});

describe("shared UI primitives (static markup)", () => {
  it("confirm dialog is an accessible alertdialog with Cancel first and escapes text", () => {
    const out = renderToStaticMarkup(createElement(ConfirmDialog, { title: "<i>T</i>", body: "b", confirmLabel: "Go", onConfirm: () => undefined, onCancel: () => undefined }));
    expect(out).toContain('role="alertdialog"'); expect(out).toContain('aria-modal="true"'); expect(out).not.toContain("<i>T</i>");
    expect(out.indexOf("Cancel")).toBeLessThan(out.indexOf("Go"));
  });
  it("table has caption and column headers; pager disables edges; badge renders status text", () => {
    expect(renderToStaticMarkup(createElement(Table, { caption: "Cap", head: ["A"] }, null))).toMatch(/<caption[^>]*>Cap<\/caption>.*scope="col"/);
    const pager = renderToStaticMarkup(createElement(Pager, { skip: 0, limit: 20, count: 5, onSkip: () => undefined }));
    expect((pager.match(/disabled/g) ?? []).length).toBe(2);
    expect(renderToStaticMarkup(createElement(StatusBadge, { status: "Approved" }))).toContain("Approved");
  });
  it("an embedded document panel uses a section heading, not a second page title", () => {
    const base = { entityType: "bid", entityId: "b", screen: { kind: "empty" }, category: "technical_proposal", description: "", uploading: false, progress: 0, message: null, onRetry: () => undefined, onCategory: () => undefined, onDescription: () => undefined, onFile: () => undefined, onUpload: () => undefined, onDelete: () => undefined, onReplace: () => undefined } as never;
    expect(renderToStaticMarkup(createElement(DocumentPanelView, { ...(base as object), embedded: true } as never))).toMatch(/<h2>/);
    expect(renderToStaticMarkup(createElement(DocumentPanelView, { ...(base as object), embedded: true } as never))).not.toMatch(/<h1>/);
    expect(renderToStaticMarkup(createElement(DocumentPanelView, base))).toMatch(/<h1>/);
  });
});

