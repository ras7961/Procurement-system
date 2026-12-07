import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
import { Award } from "@/entities/Award";
import { CommitteeAssignment } from "@/entities/CommitteeAssignment";
import { EvaluationSetup } from "@/entities/EvaluationSetup";
import { AwardAuthorityModifiedException, DuplicateAwardAuthorityException, DuplicateSupplierAffiliationException } from "@/entities/exceptions";
import { SupplierAffiliation } from "@/entities/SupplierAffiliation";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { MongoAwardApprovalAuthorityRepository } from "@/repositories/MongoAwardApprovalAuthorityRepository";
import { MongoAwardDecisionRepository } from "@/repositories/MongoAwardDecisionRepository";
import { MongoAwardRepository } from "@/repositories/MongoAwardRepository";
import { MongoBidRepository } from "@/repositories/MongoBidRepository";
import { MongoCommitteeAssignmentRepository } from "@/repositories/MongoCommitteeAssignmentRepository";
import { MongoEvaluationReportRepository } from "@/repositories/MongoEvaluationReportRepository";
import { MongoEvaluationRepository } from "@/repositories/MongoEvaluationRepository";
import { MongoEvaluationSetupRepository } from "@/repositories/MongoEvaluationSetupRepository";
import { MongoRoleRepository } from "@/repositories/MongoRoleRepository";
import { MongoSupplierAffiliationRepository } from "@/repositories/MongoSupplierAffiliationRepository";
import { MongoSupplierRepository } from "@/repositories/MongoSupplierRepository";
import { MongoTenderRepository } from "@/repositories/MongoTenderRepository";
import { MongoUserRepository } from "@/repositories/MongoUserRepository";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { AwardConflictValidator } from "@/usecases/award/AwardConflictValidator";
import { DecideAwardUseCase } from "@/usecases/award/DecideAwardUseCase";
import { PrepareAwardUseCase } from "@/usecases/award/PrepareAwardUseCase";
import { ValidateAwardApprovalAuthorityUseCase } from "@/usecases/award/ValidateAwardApprovalAuthorityUseCase";
import { generateId } from "@/shared/utilities/uuid";
import { addUser, buildAwardScenario, type ScenarioRepos } from "../support/awardScenario";
import { catchAsyncError, makeBid, makeSupplier, TENDER_NOW } from "../support/fixtures";

/**
 * REAL MongoDB tests for Stage 6E: affiliation persistence and indexes, authority assignment / revocation persistence and races, the
 * conflict validator's queries (including paging past 500 records) and the full decision workflow. They run only against servers named by
 * environment variables and are SKIPPED otherwise (never reported as passed):
 *   MONGODB_TEST_REPLICA_URI     a replica set    MONGODB_TEST_STANDALONE_URI  a standalone mongod
 * Every repository here is the REAL Mongo one (users, roles, tenders, bids, suppliers, setups, assignments, reports, evaluations,
 * awards, decisions, authorities, affiliations); only throw-away databases with random names are created and dropped.
 */
const TARGETS = [
  { name: "replica set", uri: process.env.MONGODB_TEST_REPLICA_URI?.trim() || null },
  { name: "standalone", uri: process.env.MONGODB_TEST_STANDALONE_URI?.trim() || null },
];
for (const t of TARGETS) console.info(`[integration] Award governance tests: ${t.name} ${t.uri ? "AVAILABLE" : "none (SKIPPED)"}`);

const open: MongoDBConnection[] = [];
afterAll(async () => { for (const c of open) { await (await c.getDatabase()).dropDatabase(); await c.closeConnection(); } });
function connect(uri: string): MongoDBConnection {
  const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: uri, MONGODB_DB_NAME: `procurement_test_${randomBytes(6).toString("hex")}` });
  const connection = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
  open.push(connection);
  return connection;
}
const HOUR = 3_600_000;
const NOW = new Date(TENDER_NOW.getTime() + HOUR);

/** The whole real stack on one throw-away database. */
async function stack(uri: string) {
  const c = connect(uri);
  const r = {
    users: new MongoUserRepository(c), roles: new MongoRoleRepository(c), tenders: new MongoTenderRepository(c), bids: new MongoBidRepository(c), suppliers: new MongoSupplierRepository(c),
    reports: new MongoEvaluationReportRepository(c), setups: new MongoEvaluationSetupRepository(c), assignments: new MongoCommitteeAssignmentRepository(c), evaluations: new MongoEvaluationRepository(c),
    awards: new MongoAwardRepository(c), decisions: new MongoAwardDecisionRepository(c), authorities: new MongoAwardApprovalAuthorityRepository(c), affiliations: new MongoSupplierAffiliationRepository(c),
  };
  await new SeedRolesUseCase(r.roles).execute();
  const validator = new AwardConflictValidator(r.assignments, r.setups, r.evaluations, r.reports, r.bids, r.suppliers, r.affiliations);
  const rules = { users: r.users, tenders: r.tenders, reports: r.reports, bids: r.bids, suppliers: r.suppliers };
  const decide = new DecideAwardUseCase(rules, r.awards, r.decisions, validator, new ValidateAwardApprovalAuthorityUseCase(r.users, r.roles, r.tenders, r.authorities, () => NOW), () => NOW);
  const prepare = new PrepareAwardUseCase(rules, r.awards, () => undefined, () => NOW);
  const scenarioRepos = r as unknown as ScenarioRepos;
  const grant = (userId: string, tenderId: string) => r.authorities.create(AwardApprovalAuthority.assign({ authorityId: generateId(), userId, tenderId, assignedBy: "test-admin", now: TENDER_NOW, expiresAt: new Date(NOW.getTime() + 24 * HOUR) }));
  return { c, r, validator, decide, prepare, scenarioRepos, grant };
}

for (const target of TARGETS) {
  describe.skipIf(!target.uri)(`REAL MongoDB (${target.name}): award governance`, () => {
    it("affiliations: unique (supplier, user) and userId indexes exist, duplicates are translated, concurrent creates leave one, 520 records page correctly", async () => {
      const { c, r } = await stack(target.uri!);
      await r.affiliations.create(SupplierAffiliation.record({ affiliationId: "a-0", supplierId: "s-0", userId: "u-many", basis: "Board", recordedBy: "reg", now: TENDER_NOW }));
      const indexes = await (await c.getDatabase()).collection("supplierAffiliations").indexes();
      expect(Object.fromEntries(indexes.map((i) => [i.name, { unique: i.unique === true, key: i.key }]))).toMatchObject({
        supplierId_userId_unique: { unique: true, key: { supplierId: 1, userId: 1 } }, userId_recordedAt: { unique: false, key: { userId: 1, recordedAt: 1, _id: 1 } },
      });
      expect(await catchAsyncError(() => r.affiliations.create(SupplierAffiliation.record({ affiliationId: "a-dup", supplierId: "s-0", userId: "u-many", basis: "x", recordedBy: "reg", now: TENDER_NOW })))).toBeInstanceOf(DuplicateSupplierAffiliationException);
      const race = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => r.affiliations.create(SupplierAffiliation.record({ affiliationId: `race-${i}`, supplierId: "s-race", userId: "u-race", basis: "x", recordedBy: "reg", now: TENDER_NOW }))));
      expect(race.filter((p) => p.status === "fulfilled")).toHaveLength(1);
      for (let i = 1; i < 520; i += 1) await r.affiliations.create(SupplierAffiliation.record({ affiliationId: `a-${String(i).padStart(4, "0")}`, supplierId: `s-${i}`, userId: "u-many", basis: "x", recordedBy: "reg", now: new Date(TENDER_NOW.getTime() + i * 1000) }));
      const first = await r.affiliations.findByUserId("u-many", { limit: 500 });
      const rest = await r.affiliations.findByUserId("u-many", { limit: 500, skip: 500 });
      expect([first.length, rest.length]).toEqual([500, 20]);
      expect(new Set([...first, ...rest].map((a) => a.affiliationId)).size).toBe(520); // no record lost or repeated across pages
      expect((await r.affiliations.findBySupplierId("s-0"))[0]!.toJSON()).toMatchObject({ userId: "u-many", basis: "Board", recordedBy: "reg" });
    }, 60_000);

    it("authority: assignment and revocation persist, one active authority per official and tender under 10 simultaneous assignments, and a revoked one can be replaced", async () => {
      const { r } = await stack(target.uri!);
      const make = () => AwardApprovalAuthority.assign({ authorityId: generateId(), userId: "official-1", tenderId: "tender-1", assignedBy: "admin-1", now: TENDER_NOW, expiresAt: new Date(NOW.getTime() + HOUR) });
      const results = await Promise.allSettled(Array.from({ length: 10 }, () => r.authorities.create(make())));
      expect(results.filter((p) => p.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((p) => p.status === "rejected").every((p) => (p as PromiseRejectedResult).reason instanceof DuplicateAwardAuthorityException)).toBe(true);
      const active = (await r.authorities.findActiveByUserAndTender("official-1", "tender-1"))!;
      expect(active.toJSON(NOW)).toMatchObject({ status: "Active", assignedBy: "admin-1" });

      // two simultaneous revocations of the same authority: exactly one wins (version-conditional write)
      const a = (await r.authorities.findById(active.authorityId))!;
      const b = (await r.authorities.findById(active.authorityId))!;
      a.revoke("admin-1", "Conflict found.", NOW);
      b.revoke("admin-2", "Duplicate attempt.", NOW);
      const revokes = await Promise.allSettled([r.authorities.revoke(a, { expectedVersion: 1 }), r.authorities.revoke(b, { expectedVersion: 1 })]);
      expect(revokes.filter((p) => p.status === "fulfilled")).toHaveLength(1);
      expect((revokes.find((p) => p.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(AwardAuthorityModifiedException);
      const stored = (await r.authorities.findById(active.authorityId))!;
      expect(stored.status).toBe("Revoked");
      expect(stored.toProps().events.map((e) => e.type)).toEqual(["Assigned", "Revoked"]);
      expect(await r.authorities.findActiveByUserAndTender("official-1", "tender-1")).toBeNull();
      await r.authorities.create(make()); // a revoked authority no longer blocks a new one
      expect((await r.authorities.findAll({ userId: "official-1", tenderId: "tender-1" })).map((x) => x.status).sort()).toEqual(["Active", "Revoked"]);
    });

    it("conflict queries against real data: assigner, remover, configurator, bidder account, withdrawn bidder and recorded affiliate are refused; an uninvolved official is not", async () => {
      const { r, validator, scenarioRepos } = await stack(target.uri!);
      const refused = async (tenderId: string, actor: string) => {
        const tender = (await r.tenders.findById(tenderId))!;
        return (await catchAsyncError(() => validator.assertNoConflict(actor, tender))) as { details?: { reason?: string } };
      };
      const s = await buildAwardScenario(scenarioRepos);
      const tender = (await r.tenders.findById(s.tenderId))!;
      expect((await validator.assertNoConflict("uninvolved", tender)).length).toBeGreaterThan(0);

      await r.assignments.create(CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: s.tenderId, evaluatorId: "member-1", assignedBy: "assigner-1", now: TENDER_NOW }));
      expect((await refused(s.tenderId, "assigner-1")).details?.reason).toBe("EVALUATION_SETUP_PARTICIPANT");
      const removed = CommitteeAssignment.assign({ assignmentId: generateId(), tenderId: s.tenderId, evaluatorId: "member-2", assignedBy: "x", now: TENDER_NOW });
      removed.remove("remover-1", NOW);
      await r.assignments.create(removed);
      expect((await refused(s.tenderId, "remover-1")).details?.reason).toBe("EVALUATION_SETUP_PARTICIPANT");
      expect((await refused(s.tenderId, "member-1")).details?.reason).toBe("EVALUATION_PARTICIPANT");
      await r.setups.save(EvaluationSetup.restore({ tenderId: s.tenderId, procurementType: "Goods", method: "LowestEvaluatedPrice", minimumTechnicalScore: 60, technicalWeight: null, financialWeight: null, updatedBy: "configurator-1", updatedAt: NOW }));
      expect((await refused(s.tenderId, "configurator-1")).details?.reason).toBe("EVALUATION_SETUP_PARTICIPANT");

      const winnerAccount = (await r.suppliers.findById(s.supplier.supplierId))!.userId;
      expect((await refused(s.tenderId, winnerAccount)).details?.reason).toBe("BIDDER_AFFILIATED");
      const loserAccount = (await r.suppliers.findById(s.rival.supplierId))!.userId;
      expect((await refused(s.tenderId, loserAccount)).details?.reason).toBe("BIDDER_AFFILIATED");
      await r.bids.updateStatus(s.rival.bidId, "Withdrawn"); // a withdrawn bidder is still a bidder
      expect((await refused(s.tenderId, loserAccount)).details?.reason).toBe("BIDDER_AFFILIATED");
      await r.affiliations.create(SupplierAffiliation.record({ affiliationId: generateId(), supplierId: s.rival.supplierId, userId: "affiliate-1", basis: "Adviser", recordedBy: "reg", now: NOW }));
      expect((await refused(s.tenderId, "affiliate-1")).details?.reason).toBe("BIDDER_AFFILIATED");

      // a different tender is unaffected by all of the above
      const other = await buildAwardScenario(scenarioRepos);
      const otherTender = (await r.tenders.findById(other.tenderId))!;
      for (const actor of ["assigner-1", "remover-1", "configurator-1", "affiliate-1", winnerAccount]) expect((await validator.assertNoConflict(actor, otherTender)).length).toBeGreaterThan(0);
    }, 60_000);

    it("conflict queries page past 500 bids: a bidder that is only on the second page is still found", async () => {
      const { r, validator, scenarioRepos } = await stack(target.uri!);
      const s = await buildAwardScenario(scenarioRepos);
      const tender = (await r.tenders.findById(s.tenderId))!;
      const lastUser = `late-bidder-user`;
      for (let i = 0; i < 502; i += 1) {
        const supplier = makeSupplier({ supplierId: `bulk-s-${i}`, userId: i === 501 ? lastUser : `bulk-u-${i}` });
        await r.suppliers.create(supplier);
        await r.bids.create(makeBid({ tenderId: s.tenderId, supplierId: supplier.supplierId, submissionDate: new Date(TENDER_NOW.getTime() + (i + 1) * 1000) }));
      }
      expect((await r.bids.findByTenderId(s.tenderId, { limit: 500 })).length).toBe(500);
      expect(((await catchAsyncError(() => validator.assertNoConflict(lastUser, tender))) as { details?: { reason?: string } }).details?.reason).toBe("BIDDER_AFFILIATED");
      expect((await validator.assertNoConflict("uninvolved", tender)).length).toBeGreaterThan(0);
    }, 120_000);

    it("the decision workflow on real MongoDB: conflicted officials are refused on approve, reject and return with nothing written; an uninvolved official approves and the tender is Awarded", async () => {
      const { r, decide, prepare, scenarioRepos, grant } = await stack(target.uri!);
      const bidderAdmin = await addUser(r, "Administrator");
      const s = await buildAwardScenario(scenarioRepos, { supplierUserId: bidderAdmin.userId });
      const award = await prepare.prepare(s.tenderId);
      await grant(bidderAdmin.userId, s.tenderId);
      for (const d of ["approve", "reject", "returnForReevaluation"] as const) {
        expect(await catchAsyncError(() => decide[d]({ actingUserId: bidderAdmin.userId, awardId: award.awardId, justification: "x" }))).toMatchObject({ code: "AWARD_DECISION_NOT_PERMITTED", details: { reason: "BIDDER_AFFILIATED" } });
      }
      expect(await r.decisions.findByAwardId(award.awardId)).toEqual([]);
      expect((await r.tenders.findById(s.tenderId))!.status).toBe("Closed");
      expect((await r.awards.findById(award.awardId))!.status).toBe("PendingApproval");

      const clean = await addUser(r, "Administrator");
      await grant(clean.userId, s.tenderId);
      const done = await decide.approve({ actingUserId: clean.userId, awardId: award.awardId, justification: "All criteria met." });
      expect(done).toMatchObject({ tenderAwarded: true, award: { status: "Approved" }, decision: { decision: "Approved", decidedBy: clean.userId } });
      expect((await r.tenders.findById(s.tenderId))!.status).toBe("Awarded");
      expect(await r.decisions.findByAwardId(award.awardId)).toHaveLength(1);
      expect(Award).toBeDefined();
    }, 60_000);
  });
}
