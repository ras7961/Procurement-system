/**
 * Stage 10.2 — builds, inspects and resets the isolated DEMO database.
 *
 * Safety model (the callers resolve the settings with resolveDemoDatabase() first; this file re-checks the database name itself):
 *  - Only the database named by MONGODB_DEMO_DB_NAME is ever touched. The server and other databases are never listed, dropped or reset.
 *  - Every record is created through the application's own route handlers (controllers → use cases → entities), so validation, authorization,
 *    conflict-of-interest rules and the workflow state machines all apply. The only direct repository use is bootstrapping the roles and
 *    the single Administrator account (there is no public way to create an Administrator).
 *  - No password, connection string or token is ever logged.
 */
import { randomBytes } from "node:crypto";
import { createContainer, type Container } from "@/infrastructure/container";
import { DEMO_DB_NAME_PATTERN, type DemoDatabaseSettings } from "@/infrastructure/configuration/DemoDatabaseGuard";
import { MongoRoleRepository } from "@/repositories/MongoRoleRepository";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { provisionAccount } from "@/usecases/authentication/provisionAccount";
import { InProcessApi } from "./inProcessApi";
import { ADMIN, ALL_PEOPLE, APPROVER_FOR, BROKERS, COMMITTEE, SCORE_TABLE, SUPPLIERS, TENDERS, type DemoPerson, type DemoTender } from "./data";

export const DEMO_MARKER_COLLECTION = "demo_seed_state";
const MARKER_ID = "demo-seed";
const CONTAINER_KEY = Symbol.for("procurement-system.container");
const DEMO_ORIGIN = "http://localhost:3000";
/** Tenders that must be closed get a deadline this far ahead; the seeder waits for it to pass (it never edits the database directly). */
const CLOSING_LEAD_MS = 45_000;
const DAY = 86_400_000;

export type SeedOutcome = "seeded" | "already-seeded";
export interface SeedSummary {
  readonly outcome: SeedOutcome;
  readonly users: number;
  readonly tenders: number;
}

type Log = (line: string) => void;
type Json = Record<string, unknown>;

function demoContainer(settings: DemoDatabaseSettings, awardAdminIds?: string): Container {
  const env: Record<string, string> = {
    NODE_ENV: "development",
    MONGODB_URI: settings.uri,
    MONGODB_DB_NAME: settings.dbName,
    JWT_SECRET: randomBytes(32).toString("hex"),
    APP_ORIGIN: DEMO_ORIGIN,
    LOG_LEVEL: "error",
  };
  if (awardAdminIds !== undefined) env.AWARD_AUTHORITY_ADMIN_USER_IDS = awardAdminIds;
  return createContainer(env);
}

function install(container: Container): void {
  (globalThis as unknown as Record<symbol, unknown>)[CONTAINER_KEY] = container;
}

/** Second line of defence: the database the container really opened must be the validated demo name. */
async function assertDemoDatabase(container: Container, settings: DemoDatabaseSettings): Promise<void> {
  const actual = (await container.mongoDB.getDatabase()).databaseName;
  if (actual !== settings.dbName || !DEMO_DB_NAME_PATTERN.test(actual)) {
    throw new Error("demo seeder: refusing to continue because the opened database is not the validated demo database");
  }
}

async function stateOf(container: Container): Promise<"empty" | "seeded" | "partial"> {
  const db = await container.mongoDB.getDatabase();
  const marker = await db.collection(DEMO_MARKER_COLLECTION).findOne({ _id: MARKER_ID } as never);
  if (marker !== null) return "seeded";
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
  for (const name of names) {
    if (name !== DEMO_MARKER_COLLECTION && (await db.collection(name).estimatedDocumentCount()) > 0) return "partial";
  }
  return "empty";
}

/** Drops every collection of the demo database (and nothing else). The caller has already validated the settings and the confirmation flag. */
export async function resetDemoDatabase(settings: DemoDatabaseSettings, log: Log): Promise<number> {
  const container = demoContainer(settings);
  try {
    await assertDemoDatabase(container, settings);
    const db = await container.mongoDB.getDatabase();
    const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith("system."));
    for (const name of names) await db.dropCollection(name);
    log(`Reset: dropped ${names.length} collection(s) in the demo database "${settings.dbName}" (no other database was touched).`);
    return names.length;
  } finally {
    await container.mongoDB.closeConnection().catch(() => undefined);
  }
}

/** Reports whether the demo database is empty, seeded, or holds data that this seeder did not create. */
export async function inspectDemoDatabase(settings: DemoDatabaseSettings): Promise<"empty" | "seeded" | "partial"> {
  const container = demoContainer(settings);
  try {
    await assertDemoDatabase(container, settings);
    return await stateOf(container);
  } finally {
    await container.mongoDB.closeConnection().catch(() => undefined);
  }
}

const idOf = (data: Json, wrapper: string, key: string): string => {
  const inner = (data[wrapper] ?? data) as Json;
  const value = inner[key];
  if (typeof value !== "string") throw new Error(`demo seeder: response had no ${key}`);
  return value;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function seedDemoDatabase(settings: DemoDatabaseSettings, password: string, log: Log): Promise<SeedSummary> {
  // ---- Phase 1: bootstrap (roles + the single Administrator) with a container that has no award-authority administrator yet.
  const bootstrap = demoContainer(settings);
  await assertDemoDatabase(bootstrap, settings);
  const state = await stateOf(bootstrap);
  if (state === "seeded") {
    await bootstrap.mongoDB.closeConnection().catch(() => undefined);
    log("The demo database is already seeded. Nothing was changed. (Use the reset command to start again.)");
    return { outcome: "already-seeded", users: 0, tenders: 0 };
  }
  if (state === "partial") {
    await bootstrap.mongoDB.closeConnection().catch(() => undefined);
    throw new Error("the demo database contains data that was not created by the demo seeder (or an earlier seed was interrupted); run the reset command first");
  }

  let adminId: string;
  try {
    const roles = new MongoRoleRepository(bootstrap.mongoDB);
    await roles.ensureIndexes();
    await new SeedRolesUseCase(roles).execute();
    const adminRole = await roles.findByName("Administrator");
    if (adminRole === null) throw new Error("demo seeder: the Administrator role is missing");
    const admin = await provisionAccount(bootstrap.userRepository, bootstrap.passwordService, {
      fullName: ADMIN.fullName,
      email: ADMIN.email,
      password,
      role: adminRole,
      status: "Active",
    });
    adminId = admin.userId;
  } finally {
    await bootstrap.mongoDB.closeConnection().catch(() => undefined);
  }
  log("Roles and the demo Administrator created.");

  // ---- Phase 2: everything else through the real API, with the Administrator named as the award-authority administrator.
  const container = demoContainer(settings, adminId);
  install(container);
  const api = new InProcessApi(DEMO_ORIGIN);
  try {
    await assertDemoDatabase(container, settings);
    await api.must("login admin", "admin", "POST", "/auth/login", { email: ADMIN.email, password });

    const userIds = new Map<string, string>();
    const idForEmail = async (person: DemoPerson): Promise<string> => {
      const user = await container.userRepository.findByEmail(person.email);
      if (user === null) throw new Error(`demo seeder: user ${person.key} was not created`);
      userIds.set(person.key, user.userId);
      return user.userId;
    };
    const login = (person: DemoPerson) => api.must(`login ${person.key}`, person.key, "POST", "/auth/login", { email: person.email, password });

    // --- Users
    for (const person of [...BROKERS, ...COMMITTEE, ...SUPPLIERS.filter((s) => s.key !== "supplier6")]) {
      await api.must(`create ${person.key}`, "admin", "POST", "/users", { fullName: person.fullName, email: person.email, password, roleName: person.role });
      await idForEmail(person);
    }
    const pending = SUPPLIERS.find((s) => s.key === "supplier6");
    if (pending !== undefined) {
      await api.must("register supplier6", "supplier6", "POST", "/auth/register", { fullName: pending.fullName, email: pending.email, password });
      await idForEmail(pending);
    }
    await idForEmail(ADMIN);
    log("Users created (Administrator, 2 Brokers, 5 Committee, 7 Suppliers).");

    // --- Supplier profiles and verification
    const supplierIds = new Map<string, string>();
    for (const supplier of SUPPLIERS.filter((s) => s.company !== "")) {
      await login(supplier);
      const created = await api.must<Json>(`profile ${supplier.key}`, supplier.key, "POST", "/suppliers", {
        companyName: supplier.company,
        registrationNumber: supplier.registration,
        email: `contact.${supplier.key}@${"demo.test"}`,
        phoneNumber: "+251911000000",
        address: "Demo Street 1, Addis Ababa (synthetic)",
      });
      supplierIds.set(supplier.key, idOf(created, "supplier", "supplierId"));
    }
    await login(BROKERS[0]!);
    await login(BROKERS[1]!);
    for (const key of ["supplier1", "supplier2", "supplier3", "supplier4", "supplier7"]) {
      await api.must(`verify ${key}`, "broker1", "POST", `/suppliers/${supplierIds.get(key)}/verification`, { status: "Verified" });
    }
    log("Supplier profiles created; 5 verified, 1 left unverified, 1 self-registered Pending with no profile.");

    // Account states that are not Active.
    await api.must("suspend supplier7", "admin", "PATCH", `/users/${userIds.get("supplier7")}/status`, { status: "Suspended" });
    await api.must("deactivate committee5", "admin", "PATCH", `/users/${userIds.get("committee5")}/status`, { status: "Inactive" });

    for (const person of [...COMMITTEE.filter((c) => c.key !== "committee5")]) await login(person);

    // --- Tenders
    const tenderIds = new Map<string, string>();
    const needsClosing = (t: DemoTender) => !["draft", "open", "cancelled"].includes(t.stage);
    const closingDeadline = new Date(Date.now() + CLOSING_LEAD_MS).toISOString();
    for (const t of TENDERS) {
      const deadline = needsClosing(t) ? closingDeadline : new Date(Date.now() + (t.stage === "draft" ? 60 : 45) * DAY).toISOString();
      const created = await api.must<Json>(`create tender ${t.key}`, t.broker, "POST", "/tenders", {
        title: t.title,
        description: t.description,
        category: t.category,
        estimatedBudget: t.budget,
        requirements: [...t.requirements],
        evaluationCriteria: ["Technical merit", "Financial proposal"],
        submissionDeadline: deadline,
      });
      tenderIds.set(t.key, idOf(created, "tender", "tenderId"));
    }
    log("Tenders created.");

    const bidIds = new Map<string, string>(); // `${tenderKey}:${supplierKey}`
    for (const t of TENDERS) {
      if (t.stage === "draft") continue;
      const tid = tenderIds.get(t.key)!;
      await api.must(`publish ${t.key}`, t.broker, "POST", `/tenders/${tid}/publish`, {});
      if (t.stage === "cancelled") {
        await api.must(`cancel ${t.key}`, t.broker, "POST", `/tenders/${tid}/cancel`, {});
        continue;
      }
      await api.must(`setup ${t.key}`, t.broker, "PUT", `/tenders/${tid}/evaluation-setup`, {
        procurementType: t.procurementType,
        minimumTechnicalScore: 50,
        ...(t.criteria ? { criteria: t.criteria } : {}),
        ...(t.procurementType === "Consultancy" ? { technicalWeight: 70, financialWeight: 30 } : {}),
      });
      for (const bid of t.bids) {
        const placed = await api.must<Json>(`bid ${t.key}/${bid.supplier}`, bid.supplier, "POST", "/bids", { tenderId: tid, technicalProposal: bid.technical, financialProposal: bid.amount });
        const bidId = idOf(placed, "bid", "bidId");
        bidIds.set(`${t.key}:${bid.supplier}`, bidId);
        if (bid.withdraw === true) await api.must(`withdraw ${t.key}/${bid.supplier}`, bid.supplier, "POST", `/bids/${bidId}/withdraw`, {});
      }
    }
    log("Tenders published, evaluation set up, bids placed (one withdrawn).");

    // --- Wait for the closing deadline (the API has no early close), then close.
    const waitMs = new Date(closingDeadline).getTime() - Date.now() + 1500;
    if (waitMs > 0) {
      log(`Waiting ${Math.ceil(waitMs / 1000)}s for the closing deadline of the tenders that need to be closed...`);
      await sleep(waitMs);
    }
    for (const t of TENDERS.filter(needsClosing)) await api.must(`close ${t.key}`, t.broker, "POST", `/tenders/${tenderIds.get(t.key)}/close`, {});

    // --- Evaluation pipeline
    const approverIds = new Map<string, string>();
    const awards = new Map<string, string>();
    for (const t of TENDERS.filter((x) => ["closed", "evaluating", "pending-award", "approved-contract", "returned", "rejected"].includes(x.stage))) {
      const tid = tenderIds.get(t.key)!;
      const members = t.stage === "evaluating" ? ["committee1", "committee2", "committee3", "committee4"] : ["committee1", "committee2", "committee3"];
      for (const member of members) await api.must(`assign ${member} to ${t.key}`, "admin", "POST", `/tenders/${tid}/committee`, { evaluatorEmail: ALL_PEOPLE.find((p) => p.key === member)!.email });
      for (const member of members) {
        const conflict = t.key === "T5" && member === "committee4";
        await api.must(`declaration ${member} ${t.key}`, member, "POST", `/tenders/${tid}/committee/declaration`, conflict ? { hasConflict: true, details: "Former employer of one of the bidders (synthetic example)." } : { hasConflict: false });
      }
      if (t.stage === "closed") continue;

      const bids = t.bids.filter((b) => b.withdraw !== true);
      const scoreFor = (member: string, bidIndex: number) => {
        const base = SCORE_TABLE[bidIndex % SCORE_TABLE.length]!;
        const jitter = Number(member.slice(-1)) - 2;
        return { technicalScore: Math.min(100, Math.max(0, base.technical + jitter)), ...(t.procurementType === "Consultancy" ? { financialScore: base.financial } : {}), complianceResult: "Compliant", comments: "Synthetic demo score." };
      };
      const evaluate = async (member: string, complete: boolean, only?: number) => {
        for (const [index, bid] of bids.entries()) {
          if (only !== undefined && index !== only) continue;
          const started = await api.must<Json>(`start evaluation ${t.key}/${member}/${index}`, member, "POST", "/evaluations", { bidId: bidIds.get(`${t.key}:${bid.supplier}`) });
          const evaluationId = idOf(started, "evaluation", "evaluationId");
          await api.must(`score ${t.key}/${member}/${index}`, member, "PATCH", `/evaluations/${evaluationId}`, scoreFor(member, index));
          if (complete) await api.must(`complete ${t.key}/${member}/${index}`, member, "POST", `/evaluations/${evaluationId}/complete`, {});
        }
      };
      if (t.stage === "evaluating") {
        await evaluate("committee1", true); // fully scored by one member
        await evaluate("committee2", false, 0); // one draft evaluation, not completed
        continue;
      }
      for (const member of ["committee1", "committee2", "committee3"]) await evaluate(member, true);

      // Goods and Works: lowest evaluated price among the qualified bids. Consultancy: highest weighted technical/financial score.
      const ranked = bids.map((bid, index) => ({ bid, score: SCORE_TABLE[index % SCORE_TABLE.length]!.technical * 0.7 + SCORE_TABLE[index % SCORE_TABLE.length]!.financial * 0.3 }));
      const best = (t.procurementType === "Consultancy" ? ranked.sort((a, b) => b.score - a.score) : ranked.sort((a, b) => a.bid.amount - b.bid.amount))[0]!.bid;
      await api.must(`report ${t.key}`, "committee1", "POST", `/tenders/${tid}/evaluation-report`, {
        recommendedBidId: bidIds.get(`${t.key}:${best.supplier}`),
        summary: `The committee recommends the bid of ${SUPPLIERS.find((s) => s.key === best.supplier)?.company ?? best.supplier} as the highest-ranked compliant proposal. This is a recommendation for the approver, not an award decision. (Synthetic demo data.)`,
      });

      const approver = APPROVER_FOR[t.broker]!;
      if (!approverIds.has(approver)) approverIds.set(approver, userIds.get(approver)!);
      await api.must(`authority ${t.key}`, "admin", "POST", "/authority-assignments", { userId: userIds.get(approver), tenderId: tid });
      if (t.stage === "pending-award") continue;

      const list = await api.must<{ awards: Json[] }>(`find award ${t.key}`, "admin", "GET", `/awards?tenderId=${tid}`);
      const awardId = String(list.awards[0]?.awardId ?? "");
      if (awardId === "") throw new Error(`demo seeder: no award found for ${t.key}`);
      awards.set(t.key, awardId);
      if (t.stage === "approved-contract") await api.must(`approve ${t.key}`, approver, "POST", `/awards/${awardId}/approve`, { justification: "Highest-ranked compliant bid and within the budget. (Synthetic demo decision.)" });
      if (t.stage === "returned") {
        await api.must(`return ${t.key}`, approver, "POST", `/awards/${awardId}/return`, { justification: "The technical scoring needs a second look before an award can be approved. (Synthetic demo decision.)" });
        await api.must(`reevaluation ${t.key}`, "committee1", "POST", `/awards/${awardId}/reevaluation`, {});
      }
      if (t.stage === "rejected") await api.must(`reject ${t.key}`, approver, "POST", `/awards/${awardId}/reject`, { justification: "The recommended price is not supported by the market review. (Synthetic demo decision.)" });
    }
    log("Evaluations, reports, awards and authority assignments created (Pending, Approved, Returned, Rejected).");

    // --- Contract for the approved award (T7), with milestones, an amendment and performance records.
    const t7 = TENDERS.find((t) => t.key === "T7")!;
    const winnerAmount = 735_000;
    const contract = await api.must<Json>("create contract", t7.broker, "POST", "/contracts", {
      awardId: awards.get("T7"),
      contractTitle: "District Office Renovation Works Contract",
      contractDescription: "Renovation of the district administration office as tendered (synthetic demo contract).",
      contractAmount: winnerAmount,
      startDate: new Date(Date.now() + 7 * DAY).toISOString().slice(0, 10),
      endDate: new Date(Date.now() + 300 * DAY).toISOString().slice(0, 10),
      termsAndConditions: "Standard demo terms: staged payments against verified milestones; two-year defects liability. Synthetic text for testing only.",
    });
    const contractId = idOf(contract, "contract", "contractId");
    await api.must("activate contract", t7.broker, "POST", `/contracts/${contractId}/status`, { action: "activate" });
    const milestoneIds: string[] = [];
    for (const [name, days, pay] of [["Site mobilisation", 30, 150_000], ["Structural repairs", 120, 320_000], ["Finishing and handover", 240, 252_000]] as const) {
      const m = await api.must<Json>(`milestone ${name}`, t7.broker, "POST", `/contracts/${contractId}/milestones`, {
        milestoneName: name, description: `${name} (synthetic demo milestone)`, dueDate: new Date(Date.now() + days * DAY).toISOString().slice(0, 10), paymentAmount: pay,
      });
      milestoneIds.push(idOf(m, "milestone", "milestoneId"));
    }
    const winnerKey = "supplier1";
    const step = (label: string, action: string, actors: readonly string[], index: number) => tryActors(api, label, actors, "POST", `/contracts/${contractId}/milestones/${milestoneIds[index]}/progress`, { action, notes: "Synthetic demo progress.", ...(action === "start" ? {} : { evidenceReferences: ["DEMO-EVIDENCE-001"] }) });
    await step("m1 start", "start", [winnerKey, t7.broker], 0);
    await step("m1 submit", "submit-deliverable", [winnerKey, t7.broker], 0);
    await step("m1 verify", "verify", [t7.broker, "admin"], 0);
    await step("m1 approve", "approve", [t7.broker, "admin"], 0);
    await step("m2 start", "start", [winnerKey, t7.broker], 1);
    await api.must("amendment", t7.broker, "POST", `/contracts/${contractId}/amendments`, {
      reason: "Additional structural repairs found during inspection; both parties agreed (synthetic).",
      effectiveDate: new Date().toISOString().slice(0, 10),
      changes: { contractAmount: winnerAmount + 24_000 },
    });
    const perf1 = await api.must<Json>("performance 1", t7.broker, "POST", `/contracts/${contractId}/performance`, { deliveryScore: 85, qualityScore: 80, complianceScore: 90, communicationScore: 75, comments: "Mobilisation completed on time." });
    await api.must("complete performance 1", t7.broker, "POST", `/contracts/${contractId}/performance/${idOf(perf1, "record", "performanceId")}/complete`, {});
    await api.must("performance 2", t7.broker, "POST", `/contracts/${contractId}/performance`, { deliveryScore: 70, qualityScore: 78, comments: "Interim review, still in progress." });
    log("Contract (Active) with 3 milestones, an amendment and performance records created.");

    // --- Notifications from the recorded workflow events (the same runner the notification worker uses).
    const summary = await container.notificationRunner.run({ limit: 500 });
    log(`Notifications processed: ${JSON.stringify(summary)}`);

    await (await container.mongoDB.getDatabase()).collection(DEMO_MARKER_COLLECTION).replaceOne(
      { _id: MARKER_ID } as never,
      { _id: MARKER_ID, seededAt: new Date(), version: 1, tenders: TENDERS.length, users: userIds.size } as never,
      { upsert: true },
    );
    return { outcome: "seeded", users: userIds.size, tenders: TENDERS.length };
  } finally {
    delete (globalThis as unknown as Record<symbol, unknown>)[CONTAINER_KEY];
    await container.mongoDB.closeConnection().catch(() => undefined);
  }
}

async function tryActors(api: InProcessApi, label: string, actors: readonly string[], method: string, path: string, body: unknown): Promise<void> {
  let last = "";
  for (const actor of actors) {
    const result = await api.call(actor, method, path, body);
    if (result.status >= 200 && result.status < 300) return;
    last = `${actor}: HTTP ${result.status} ${result.errorMessage ?? ""}`;
  }
  throw new Error(`demo seeder step "${label}" failed (${last})`);
}
