import type { ClientSession, Collection } from "mongodb";
import { toAward, toAwardDocument, type AwardDocument } from "./awardDocumentMapper";
import { AwardApprovalIncompleteException, AwardInconsistentException, AwardModifiedException, AwardNotFoundException } from "@/entities/exceptions";
import { DuplicateAwardDecisionException } from "@/entities/exceptions";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { AwardDecisionOutcome, AwardDecisionRepositoryInterface, AwardReconciliation } from "@/interfaces/repositories/AwardDecisionRepositoryInterface";
import type { Award } from "@/entities/Award";
import type { AwardDecision } from "@/entities/AwardDecision";
import { toAwardDecision, toAwardDecisionDocument, type AwardDecisionDocument } from "./awardDecisionDocumentMapper";
import { AWARDS_COLLECTION } from "./MongoAwardRepository";
import { createCollectionRunner, type CollectionRunner } from "./mongoCollectionRunner";
import { isDuplicateKeyOn } from "./mongoErrors";
import { TENDERS_COLLECTION } from "./MongoTenderRepository";

export const AWARD_DECISIONS_COLLECTION = "awardDecisions";
export const AWARD_DECISION_UNIQUE_INDEX = "awardId_unique";

/** Documents here are keyed by string ids (the domain ids), never ObjectIds. */
type StringKeyed = { _id: string } & Record<string, unknown>;
type Collections = { awards: Collection<StringKeyed>; tenders: Collection<StringKeyed>; decisions: Collection<StringKeyed> };

/**
 * MongoDB implementation of AwardDecisionRepositoryInterface, on the shared connection. It writes three collections (awardDecisions,
 * awards, tenders). See the interface for the full contract. In short:
 *  - transactions available (replica set / mongos): one transaction, `atomic: true`;
 *  - standalone: DECISION-FIRST. The decision is inserted first (unique awardId = exclusive claim), then the award, then the tender,
 *    each step conditional and idempotent. Any interruption leaves a decision that reconcile() completes. No atomicity is claimed.
 * Decisions are inserted once and never updated or deleted.
 */
export class MongoAwardDecisionRepository implements AwardDecisionRepositoryInterface {
  readonly #connection: MongoDBConnection;
  readonly #names: { awards: string; tenders: string };
  readonly #decisions: CollectionRunner<AwardDecisionDocument>;

  constructor(connection: MongoDBConnection, options: { awardsCollection?: string; decisionsCollection?: string; tendersCollection?: string } = {}) {
    this.#connection = connection;
    this.#names = { awards: options.awardsCollection ?? AWARDS_COLLECTION, tenders: options.tendersCollection ?? TENDERS_COLLECTION };
    this.#decisions = createCollectionRunner(
      connection,
      options.decisionsCollection ?? AWARD_DECISIONS_COLLECTION,
      [
        { key: { awardId: 1 }, name: AWARD_DECISION_UNIQUE_INDEX, unique: true },
        { key: { tenderId: 1, decidedAt: -1 }, name: "tenderId_decidedAt" },
      ],
      (e) => (isDuplicateKeyOn(e, "awardId", AWARD_DECISION_UNIQUE_INDEX) ? new DuplicateAwardDecisionException({ cause: e }) : null),
    );
  }

  async #collections(decisions: Collection<StringKeyed>): Promise<Collections> {
    const db = await this.#connection.getDatabase();
    return { awards: db.collection(this.#names.awards), tenders: db.collection(this.#names.tenders), decisions };
  }

  record(input: { award: Award; expectedVersion: number; decision: AwardDecision; awardTender: boolean }): Promise<AwardDecisionOutcome> {
    return this.#decisions.run(async (decisionsCollection) => {
      const c = await this.#collections(decisionsCollection as unknown as Collection<StringKeyed>);
      const doc = toAwardDecisionDocument(input.decision);
      const awardId = input.award.awardId;
      const result = (atomic: boolean): AwardDecisionOutcome => ({ award: toAward(toAwardDocumentWith(input.award)), decision: input.decision, tenderAwarded: input.awardTender, atomic });

      if (await this.#connection.supportsTransactions()) {
        await this.#connection.withTransaction(async (session) => {
          await c.decisions.insertOne(doc, { session });
          if ((await applyAward(c, doc, session)) !== "applied") throw new AwardModifiedException();
          if (input.awardTender && !(await applyTender(c, input.award.tenderId, session))) throw new AwardInconsistentException("the tender is no longer Closed");
        });
        return result(true);
      }

      // Standalone MongoDB: decision first (the exclusive claim), then the effects. See the class comment.
      const current = (await c.awards.findOne({ _id: awardId })) as AwardDocument | null;
      if (!current) throw new AwardNotFoundException();
      if (current.status !== "PendingApproval" || current.version !== input.expectedVersion) throw new AwardModifiedException();
      try {
        await c.decisions.insertOne(doc);
      } catch (error) {
        // Someone else already holds the claim. If their decision was interrupted, finish it now, then report the duplicate.
        if (isDuplicateKeyOn(error, "awardId", AWARD_DECISION_UNIQUE_INDEX)) await this.#reconcile(c, awardId).catch(() => undefined);
        throw error;
      }
      try {
        if ((await applyAward(c, doc)) === "conflict") throw new AwardInconsistentException("the award changed while its decision was being applied");
        if (input.awardTender && !(await applyTender(c, input.award.tenderId))) {
          if (!(await tenderIs(c, input.award.tenderId, "Awarded"))) throw new AwardInconsistentException("the tender is no longer Closed");
        }
      } catch (error) {
        throw new AwardApprovalIncompleteException({ cause: error }); // the decision is recorded; reconcile() completes it
      }
      return result(false);
    });
  }

  reconcile(awardId: string): Promise<AwardReconciliation> {
    return this.#decisions.run(async (d) => this.#reconcile(await this.#collections(d as unknown as Collection<StringKeyed>), awardId));
  }

  findReconciliationCandidates(limit = 200): Promise<string[]> {
    return this.#decisions.run(async (d) => this.#candidates(await this.#collections(d as unknown as Collection<StringKeyed>), normalizeLimit(limit)));
  }

  async #candidates(c: Collections, limit: number): Promise<string[]> {
    const ids = new Set<string>();
    // (1) PendingApproval awards that already have a decision. Pending awards are bounded (one per tender); read in keyset pages.
    let after: string | null = null;
    while (ids.size < limit) {
      const page = (await c.awards.find(after === null ? { status: "PendingApproval" } : { status: "PendingApproval", _id: { $gt: after } }).sort({ _id: 1 }).limit(SCAN_PAGE).toArray()) as AwardDocument[];
      if (page.length === 0) break;
      after = page[page.length - 1]!._id as string;
      const withDecision = (await c.decisions.find({ awardId: { $in: page.map((row) => row._id as string) } }).toArray()) as AwardDecisionDocument[];
      for (const row of withDecision) if (ids.size < limit) ids.add(row.awardId);
    }
    // (2) Approved awards whose tender is still Closed. Closed tenders are bounded (tenders awaiting a decision or a reevaluation), so
    //     the scan follows the tenders and does not grow with the number of finished awards.
    let tenderAfter: string | null = null;
    while (ids.size < limit) {
      const page = (await c.tenders.find(tenderAfter === null ? { status: "Closed" } : { status: "Closed", _id: { $gt: tenderAfter } }).sort({ _id: 1 }).limit(SCAN_PAGE).toArray()) as StringKeyed[];
      if (page.length === 0) break;
      tenderAfter = page[page.length - 1]!._id;
      const approved = (await c.awards.find({ status: "Approved", tenderId: { $in: page.map((row) => row._id) } }).toArray()) as AwardDocument[];
      for (const row of approved) if (ids.size < limit) ids.add(row._id as string);
    }
    return [...ids];
  }

  reconcileAll(limit = 200): Promise<AwardReconciliation[]> {
    return this.#decisions.run(async (d) => {
      const c = await this.#collections(d as unknown as Collection<StringKeyed>);
      const out: AwardReconciliation[] = [];
      for (const id of await this.#candidates(c, normalizeLimit(limit))) {
        try {
          const r = await this.#reconcile(c, id);
          if (r.repaired.length > 0 || !r.consistent) out.push(r);
        } catch {
          out.push({ awardId: id, repaired: [], consistent: false, issue: "the award could not be reconciled; it will be retried" });
        }
      }
      return out;
    });
  }

  async #reconcile(c: Collections, awardId: string): Promise<AwardReconciliation> {
    const decision = (await c.decisions.findOne({ awardId })) as AwardDecisionDocument | null;
    const award = (await c.awards.findOne({ _id: awardId })) as AwardDocument | null;
    if (!award) throw new AwardNotFoundException();
    if (!decision) {
      return award.status === "PendingApproval"
        ? { awardId, repaired: [], consistent: true }
        : { awardId, repaired: [], consistent: false, issue: "the award is decided but has no decision record" };
    }
    const repaired: Array<"award" | "tender"> = [];
    const applied = await applyAward(c, decision);
    if (applied === "applied") repaired.push("award");
    if (applied === "conflict") return { awardId, repaired, consistent: false, issue: "the award does not match its recorded decision" };
    if (decision.decision === "Approved") {
      if (await applyTender(c, decision.tenderId)) repaired.push("tender");
      else if (!(await tenderIs(c, decision.tenderId, "Awarded"))) return { awardId, repaired, consistent: false, issue: "the award is approved but the tender is no longer Closed" };
    }
    return { awardId, repaired, consistent: true };
  }

  findByAwardId(awardId: string) {
    return this.#decisions.run(async (c) => (await c.find({ awardId } as never).sort({ decidedAt: 1, _id: 1 }).toArray()).map((d) => toAwardDecision(d as unknown as AwardDecisionDocument)));
  }
  findByTenderId(tenderId: string) {
    return this.#decisions.run(async (c) => (await c.find({ tenderId } as never).sort({ decidedAt: 1, _id: 1 }).toArray()).map((d) => toAwardDecision(d as unknown as AwardDecisionDocument)));
  }
}

const SCAN_PAGE = 500;
const normalizeLimit = (limit: number) => Math.min(Math.max(Math.trunc(Number.isFinite(limit) ? limit : 200), 1), 1000);

const withSession = (session?: ClientSession) => (session ? { session } : {});

/** Moves the award to the recorded decision, only from PendingApproval at the recorded version. Idempotent. */
async function applyAward(c: Collections, d: AwardDecisionDocument, session?: ClientSession): Promise<"applied" | "already" | "conflict"> {
  const moved = await c.awards.findOneAndUpdate(
    { _id: d.awardId, version: d.awardVersionBefore, status: "PendingApproval" },
    { $set: { status: d.decision, updatedAt: d.decidedAt, version: d.awardVersionAfter } },
    withSession(session),
  );
  if (moved) return "applied";
  const now = (await c.awards.findOne({ _id: d.awardId }, withSession(session))) as AwardDocument | null;
  if (!now) throw new AwardNotFoundException();
  return now.status === d.decision && now.version === d.awardVersionAfter ? "already" : "conflict";
}

/** Closed -> Awarded, only if the tender is still Closed. True when this call moved it. */
async function applyTender(c: Collections, tenderId: string, session?: ClientSession): Promise<boolean> {
  return (await c.tenders.findOneAndUpdate({ _id: tenderId, status: "Closed" }, { $set: { status: "Awarded" } }, withSession(session))) !== null;
}
async function tenderIs(c: Collections, tenderId: string, status: string): Promise<boolean> {
  return ((await c.tenders.findOne({ _id: tenderId })) as { status?: string } | null)?.status === status;
}

/** The stored shape of the award after the decision (the caller already applied it to the entity). */
function toAwardDocumentWith(award: Award): AwardDocument {
  return toAwardDocument(award);
}
