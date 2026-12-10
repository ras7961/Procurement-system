import { describe, expect, it } from "vitest";
import { AwardApprovalAuthority } from "@/entities/AwardApprovalAuthority";
import {
  AwardAuthorityDeniedException, AwardAuthorityModifiedException, AwardAuthorityNotFoundException, DatabaseOperationException, DuplicateAwardAuthorityException,
  InvalidAwardAuthorityDataException, InvalidAwardAuthorityStatusException, UnauthorizedAccessException,
} from "@/entities/exceptions";
import { User } from "@/entities/User";
import type { AwardApprovalAuthorityRepositoryInterface } from "@/interfaces/repositories/AwardApprovalAuthorityRepositoryInterface";
import type { AwardAuthorityPolicyInterface } from "@/interfaces/services/AwardAuthorityPolicyInterface";
import { MongoAwardApprovalAuthorityRepository } from "@/repositories/MongoAwardApprovalAuthorityRepository";
import { generateId } from "@/shared/utilities/uuid";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { AssignAwardApprovalAuthorityUseCase } from "@/usecases/award/AssignAwardApprovalAuthorityUseCase";
import { RevokeAwardApprovalAuthorityUseCase } from "@/usecases/award/RevokeAwardApprovalAuthorityUseCase";
import { ValidateAwardApprovalAuthorityUseCase } from "@/usecases/award/ValidateAwardApprovalAuthorityUseCase";
import { catchAsyncError, catchError, makeTender, TENDER_NOW } from "../support/fixtures";
import { fakeConnection, FakeMongoCollection } from "../support/fakeMongoCollection";
import { InMemoryAwardApprovalAuthorityRepository } from "../support/InMemoryAwardApprovalAuthorityRepository";
import { InMemoryRoleRepository } from "../support/InMemoryRoleRepository";
import { InMemoryTenderRepository } from "../support/InMemoryTenderRepository";
import { InMemoryUserRepository } from "../support/InMemoryUserRepository";

const at = (d: number) => new Date(TENDER_NOW.getTime() + d * 86_400_000);

describe("AwardApprovalAuthority entity", () => {
  const base = { authorityId: "a-1", userId: "u-1", tenderId: "t-1", assignedBy: "admin", now: at(0) };
  it("assigns an Active, tender-scoped authority with an Assigned audit event and no organization", () => {
    const a = AwardApprovalAuthority.assign({ ...base, expiresAt: at(30) });
    expect(a.toProps()).toMatchObject({ status: "Active", scope: { type: "Tender", tenderId: "t-1" }, organizationId: null, revokedAt: null, version: 1 });
    expect(a.toProps().events).toEqual([{ type: "Assigned", at: at(0), by: "admin", targetUserId: "u-1", scope: { type: "Tender", tenderId: "t-1" }, expiresAt: at(30), reason: null }]);
  });
  it("rejects incomplete or invalid assignments", () => {
    for (const bad of [{ userId: "" }, { tenderId: " " }, { assignedBy: "" }, { expiresAt: at(0) }, { expiresAt: new Date("x") }, { userId: "admin" }, { organizationId: " " }]) {
      expect(catchError(() => AwardApprovalAuthority.assign({ ...base, ...bad }))).toBeInstanceOf(InvalidAwardAuthorityDataException);
    }
  });
  it("revokes once with a reason, records the event, and derives expiry from the clock", () => {
    const a = AwardApprovalAuthority.assign({ ...base, expiresAt: at(10) });
    expect(a.isEffective(at(5))).toBe(true);
    expect(a.isEffective(at(10))).toBe(false);
    expect(catchError(() => a.revoke("admin", " ", at(1)))).toBeInstanceOf(InvalidAwardAuthorityDataException);
    a.revoke("admin2", "Conflict of interest", at(2));
    expect(a.toProps()).toMatchObject({ status: "Revoked", revokedBy: "admin2", revocationReason: "Conflict of interest", version: 2 });
    expect(a.toProps().events.at(-1)).toMatchObject({ type: "Revoked", by: "admin2", targetUserId: "u-1", reason: "Conflict of interest" });
    expect(a.isEffective(at(1))).toBe(false);
    expect(catchError(() => a.revoke("admin", "again", at(3)))).toBeInstanceOf(InvalidAwardAuthorityStatusException);
  });
  it("covers only its own tender and does not leak internal state", () => {
    const a = AwardApprovalAuthority.assign(base);
    expect(a.coversTender("t-1")).toBe(true);
    expect(a.coversTender("t-2")).toBe(false);
    a.toProps().events.length = 0;
    expect(a.toProps().events).toHaveLength(1);
  });
});

function repositorySuite(name: string, make: () => AwardApprovalAuthorityRepositoryInterface) {
  describe(`AwardApprovalAuthorityRepositoryInterface: ${name}`, () => {
    const auth = (id: string, userId = "u-1", tenderId = "t-1", minutes = 0) => AwardApprovalAuthority.assign({ authorityId: id, userId, tenderId, assignedBy: "admin", now: new Date(TENDER_NOW.getTime() + minutes * 60_000) });
    it("round-trips and finds the active authority for a user and tender", async () => {
      const repo = make();
      const a = auth("a-1");
      await repo.create(a);
      expect((await repo.findById("a-1"))?.toJSON()).toEqual(a.toJSON());
      expect((await repo.findActiveByUserAndTender("u-1", "t-1"))?.authorityId).toBe("a-1");
      expect(await repo.findActiveByUserAndTender("u-1", "t-2")).toBeNull();
      expect(await repo.findActiveByUserAndTender("u-2", "t-1")).toBeNull();
      expect(await repo.findById("nope")).toBeNull();
    });
    it("refuses a second ACTIVE authority for the same user and tender, even concurrently, but allows other users, other tenders and re-assignment after revocation", async () => {
      const repo = make();
      await repo.create(auth("a-1"));
      expect(await catchAsyncError(() => repo.create(auth("a-2")))).toBeInstanceOf(DuplicateAwardAuthorityException);
      await repo.create(auth("a-3", "u-2"));
      await repo.create(auth("a-4", "u-1", "t-2"));
      const race = await Promise.allSettled([repo.create(auth("r-1", "u-9", "t-9")), repo.create(auth("r-2", "u-9", "t-9"))]);
      expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const first = (await repo.findById("a-1"))!;
      first.revoke("admin", "Re-scoped", at(1));
      await repo.revoke(first, { expectedVersion: 1 });
      expect(await repo.findActiveByUserAndTender("u-1", "t-1")).toBeNull();
      await repo.create(auth("a-5")); // the scope is free again
      expect((await repo.findById("a-1"))?.status).toBe("Revoked"); // history kept
    });
    it("revokes only against the version that was read, and reports a missing record", async () => {
      const repo = make();
      await repo.create(auth("a-1"));
      const one = (await repo.findById("a-1"))!;
      const two = (await repo.findById("a-1"))!;
      one.revoke("admin", "x", at(1));
      await repo.revoke(one, { expectedVersion: 1 });
      two.revoke("admin", "y", at(2));
      expect(await catchAsyncError(() => repo.revoke(two, { expectedVersion: 1 }))).toBeInstanceOf(AwardAuthorityModifiedException);
      expect((await repo.findById("a-1"))?.toProps().revocationReason).toBe("x");
      expect(await catchAsyncError(() => repo.revoke(auth("ghost"), { expectedVersion: 1 }))).toBeInstanceOf(AwardAuthorityNotFoundException);
    });
    it("lists newest first with user, tender and status filters and paging", async () => {
      const repo = make();
      await repo.create(auth("old", "u-1", "t-1", 0));
      await repo.create(auth("new", "u-2", "t-1", 10));
      await repo.create(auth("other", "u-1", "t-2", 20));
      expect((await repo.findAll()).map((a) => a.authorityId)).toEqual(["other", "new", "old"]);
      expect((await repo.findAll({ tenderId: "t-1" })).map((a) => a.authorityId)).toEqual(["new", "old"]);
      expect((await repo.findAll({ userId: "u-1" })).map((a) => a.authorityId)).toEqual(["other", "old"]);
      expect(await repo.findAll({ status: "Revoked" })).toEqual([]);
      expect(await repo.findAll({ limit: 1, skip: 1 })).toHaveLength(1);
    });
  });
}
repositorySuite("in-memory", () => new InMemoryAwardApprovalAuthorityRepository());
repositorySuite("Mongo repository on a fake collection (not a real MongoDB)", () => new MongoAwardApprovalAuthorityRepository(fakeConnection(new FakeMongoCollection())));

describe("Mongo award authority repository", () => {
  it("creates its unique partial index on first use, and turns driver failures into safe errors", async () => {
    const collection = new FakeMongoCollection();
    const repo = new MongoAwardApprovalAuthorityRepository(fakeConnection(collection));
    await repo.findById("x");
    expect(collection.indexes.find((i) => i.name === "activeKey_unique")).toMatchObject({ unique: true, partialFilterExpression: { activeKey: { $type: "string" } } });
    collection.failWith = new Error("mongodb://user:pw@host lost");
    const error = await catchAsyncError(() => repo.findById("x"));
    expect(error).toBeInstanceOf(DatabaseOperationException);
    expect(error.message).not.toMatch(/pw@host/);
  });
});

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ use cases â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const allowAll: AwardAuthorityPolicyInterface = { canAdministerAuthority: async () => true };
async function world(policy: AwardAuthorityPolicyInterface = allowAll) {
  const users = new InMemoryUserRepository();
  const roles = new InMemoryRoleRepository();
  await new SeedRolesUseCase(roles).execute();
  const tenders = new InMemoryTenderRepository();
  const authorities = new InMemoryAwardApprovalAuthorityRepository();
  const clock = { now: TENDER_NOW };
  let n = 0;
  const addUser = async (roleName: string, status: "Active" | "Inactive" = "Active") => {
    const role = (await roles.findByName(roleName as never))!;
    return users.create(User.restore({ userId: generateId(), fullName: "T", email: `u${(n += 1)}@example.com`, passwordHash: "x".repeat(60), roleId: role.roleId, status, createdAt: TENDER_NOW }));
  };
  const tender = makeTender({ brokerId: "broker-1" });
  await tenders.create(tender);
  const other = makeTender({ brokerId: "broker-1" });
  await tenders.create(other);
  const actor = await addUser("Administrator");
  const official = await addUser("Evaluation Committee");
  const assign = new AssignAwardApprovalAuthorityUseCase(users, roles, tenders, authorities, policy, () => clock.now);
  const revoke = new RevokeAwardApprovalAuthorityUseCase(users, roles, authorities, policy, () => clock.now);
  const validate = new ValidateAwardApprovalAuthorityUseCase(users, roles, tenders, authorities, () => clock.now);
  return { users, roles, tenders, authorities, clock, addUser, tender, other, actor, official, assign, revoke, validate };
}
const reasonOf = async (p: Promise<unknown>) => ((await catchAsyncError(() => p)) as AwardAuthorityDeniedException).details?.reason;

describe("assigning award approval authority", () => {
  it("assigns authority and records the audit event (actor, time, target, scope)", async () => {
    const w = await world();
    const r = await w.assign.execute({ actingUserId: w.actor.userId, userId: w.official.userId, tenderId: w.tender.tenderId, expiresAt: at(30) });
    expect(r).toMatchObject({ userId: w.official.userId, assignedBy: w.actor.userId, status: "Active", effective: true, scope: { type: "Tender", tenderId: w.tender.tenderId }, organizationId: null, userEmail: w.official.email, userFullName: w.official.fullName, userRoleName: "Evaluation Committee" });
    expect(r.events).toEqual([expect.objectContaining({ type: "Assigned", by: w.actor.userId, targetUserId: w.official.userId, at: TENDER_NOW, scope: { type: "Tender", tenderId: w.tender.tenderId } })]);
    expect((await w.authorities.findById(r.authorityId))?.toJSON().events).toHaveLength(1); // persisted
  });
  it("assigns authority by user email (case-insensitive)", async () => {
    const w = await world();
    const r = await w.assign.execute({ actingUserId: w.actor.userId, userEmail: w.official.email.toUpperCase(), tenderId: w.tender.tenderId });
    expect(r).toMatchObject({ userId: w.official.userId, status: "Active", userEmail: w.official.email });
  });
  it("refuses a duplicate active assignment for the same official and tender, but not for another tender", async () => {
    const w = await world();
    const input = { actingUserId: w.actor.userId, userId: w.official.userId, tenderId: w.tender.tenderId };
    await w.assign.execute(input);
    expect(await catchAsyncError(() => w.assign.execute(input))).toBeInstanceOf(DuplicateAwardAuthorityException);
    await expect(w.assign.execute({ ...input, tenderId: w.other.tenderId })).resolves.toBeDefined();
  });
  it("refuses an unknown or inactive official, a Supplier, self-assignment, an unknown tender and a bad expiry", async () => {
    const w = await world();
    const base = { actingUserId: w.actor.userId, userId: w.official.userId, tenderId: w.tender.tenderId };
    const inactive = await w.addUser("Procurement Broker", "Inactive");
    const supplier = await w.addUser("Supplier");
    for (const bad of [{ userId: "ghost" }, { userId: inactive.userId }, { userId: supplier.userId }, { userId: w.actor.userId }, { tenderId: "no-such-tender" }, { tenderId: "" }, { userId: "" }, { expiresAt: at(-1) }, { expiresAt: new Date("x") }]) {
      expect(await catchAsyncError(() => w.assign.execute({ ...base, ...bad }))).toBeInstanceOf(InvalidAwardAuthorityDataException);
    }
    expect(await w.authorities.findAll()).toEqual([]);
  });
  it("fails closed for an unauthorized actor: closed policy, policy refusal, unknown, inactive or missing actor", async () => {
    const closed = await world(( { async canAdministerAuthority() { return false; } } as AwardAuthorityPolicyInterface ));
    const input = (w: Awaited<ReturnType<typeof world>>, actingUserId: string) => ({ actingUserId, userId: w.official.userId, tenderId: w.tender.tenderId });
    expect(await catchAsyncError(() => closed.assign.execute(input(closed, closed.actor.userId)))).toBeInstanceOf(UnauthorizedAccessException);
    const w = await world({ canAdministerAuthority: async (a) => a.roleName === "Administrator" });
    const broker = await w.addUser("Procurement Broker");
    const inactiveAdmin = await w.addUser("Administrator", "Inactive");
    for (const id of [broker.userId, inactiveAdmin.userId, "ghost", "", undefined as unknown as string]) {
      expect(await catchAsyncError(() => w.assign.execute(input(w, id)))).toBeInstanceOf(UnauthorizedAccessException);
    }
    const throwing = await world({ canAdministerAuthority: async () => { throw new Error("policy store down"); } });
    await expect(throwing.assign.execute(input(throwing, throwing.actor.userId))).rejects.toThrow("policy store down"); // an error is never a grant
    expect(await w.authorities.findAll()).toEqual([]);
    expect(await closed.authorities.findAll()).toEqual([]);
    await expect(w.assign.execute(input(w, w.actor.userId))).resolves.toBeDefined();
  });
});

describe("revoking award approval authority", () => {
  it("revokes with a reason, records the audit event, and frees the scope", async () => {
    const w = await world();
    const made = await w.assign.execute({ actingUserId: w.actor.userId, userId: w.official.userId, tenderId: w.tender.tenderId });
    w.clock.now = at(2);
    const r = await w.revoke.execute({ actingUserId: w.actor.userId, authorityId: made.authorityId, reason: "Official recused" });
    expect(r).toMatchObject({ status: "Revoked", revokedBy: w.actor.userId, revocationReason: "Official recused", revokedAt: at(2), effective: false });
    expect(r.events.map((e) => e.type)).toEqual(["Assigned", "Revoked"]);
    expect(r.events[1]).toMatchObject({ by: w.actor.userId, targetUserId: w.official.userId, reason: "Official recused", scope: { type: "Tender", tenderId: w.tender.tenderId } });
    await expect(w.assign.execute({ actingUserId: w.actor.userId, userId: w.official.userId, tenderId: w.tender.tenderId })).resolves.toBeDefined();
  });
  it("requires a reason, refuses a second revocation and an unknown id, and refuses unauthorized actors", async () => {
    const w = await world();
    const made = await w.assign.execute({ actingUserId: w.actor.userId, userId: w.official.userId, tenderId: w.tender.tenderId });
    const go = (extra: object) => w.revoke.execute({ actingUserId: w.actor.userId, authorityId: made.authorityId, reason: "r", ...extra });
    expect(await catchAsyncError(() => go({ reason: " " }))).toBeInstanceOf(InvalidAwardAuthorityDataException);
    expect(await catchAsyncError(() => go({ authorityId: "ghost" }))).toBeInstanceOf(AwardAuthorityNotFoundException);
    await go({});
    expect(await catchAsyncError(() => go({}))).toBeInstanceOf(InvalidAwardAuthorityStatusException);
    const roleBased = await world({ canAdministerAuthority: async (a) => a.roleName === "Administrator" });
    const second = await roleBased.assign.execute({ actingUserId: roleBased.actor.userId, userId: roleBased.official.userId, tenderId: roleBased.tender.tenderId });
    expect(await catchAsyncError(() => roleBased.revoke.execute({ actingUserId: roleBased.official.userId, authorityId: second.authorityId, reason: "r" }))).toBeInstanceOf(UnauthorizedAccessException);
    expect((await roleBased.authorities.findById(second.authorityId))?.status).toBe("Active");
    const closed = await world(( { async canAdministerAuthority() { return false; } } as AwardAuthorityPolicyInterface ));
    const row = AwardApprovalAuthority.assign({ authorityId: "x", userId: closed.official.userId, tenderId: closed.tender.tenderId, assignedBy: closed.actor.userId, now: TENDER_NOW });
    await closed.authorities.create(row);
    expect(await catchAsyncError(() => closed.revoke.execute({ actingUserId: closed.actor.userId, authorityId: "x", reason: "r" }))).toBeInstanceOf(UnauthorizedAccessException);
    expect((await closed.authorities.findById("x"))?.status).toBe("Active");
  });
});

describe("validating award approval authority (fail closed)", () => {
  async function granted(expiresAt?: Date) {
    const w = await world();
    const made = await w.assign.execute({ actingUserId: w.actor.userId, userId: w.official.userId, tenderId: w.tender.tenderId, expiresAt });
    return { w, made, check: (extra: object = {}) => w.validate.execute({ userId: w.official.userId, tenderId: w.tender.tenderId, ...extra }) };
  }
  it("accepts an active, unexpired authority that covers the tender", async () => {
    const { check, made } = await granted(at(30));
    expect(await check()).toMatchObject({ valid: true, authorityId: made.authorityId, tenderId: expect.any(String) });
  });
  it("denies with a specific reason: wrong tender, expired, revoked, no authority", async () => {
    const { w, made, check } = await granted(at(5));
    expect(await reasonOf(check({ tenderId: w.other.tenderId }))).toBe("NO_ACTIVE_AUTHORITY");
    w.clock.now = at(6);
    expect(await reasonOf(check())).toBe("AUTHORITY_EXPIRED");
    w.clock.now = at(1);
    await check();
    await w.revoke.execute({ actingUserId: w.actor.userId, authorityId: made.authorityId, reason: "r" });
    expect(await reasonOf(check())).toBe("NO_ACTIVE_AUTHORITY");
    const other = await w.addUser("Administrator");
    expect(await reasonOf(w.validate.execute({ userId: other.userId, tenderId: w.tender.tenderId }))).toBe("NO_ACTIVE_AUTHORITY");
  });
  it("denies an unknown, deactivated or Supplier official and an unknown tender", async () => {
    const { w, check } = await granted();
    expect(await reasonOf(check({ userId: "ghost" }))).toBe("USER_NOT_FOUND");
    expect(await reasonOf(check({ tenderId: "ghost" }))).toBe("TENDER_NOT_FOUND");
    await w.users.updateStatus(w.official.userId, "Inactive");
    expect(await reasonOf(check())).toBe("USER_NOT_ELIGIBLE");
  });
  it("denies missing or malformed input", async () => {
    const { w } = await granted();
    for (const bad of [{}, { userId: "", tenderId: "t" }, { userId: "u", tenderId: undefined }, { userId: "u s", tenderId: "t" }, { userId: w.official.userId, tenderId: w.tender.tenderId, organizationId: " " }]) {
      expect(await reasonOf(w.validate.execute(bad as never))).toBe("INVALID_INPUT");
    }
    expect(await reasonOf(w.validate.execute(undefined as never))).toBe("INVALID_INPUT");
  });
  it("fails closed on organization scope: no organization model, so a requested or stored organization never matches", async () => {
    const { w, check } = await granted();
    expect(await reasonOf(check({ organizationId: "org-1" }))).toBe("ORGANIZATION_MISMATCH");
    // a stored grant that carries an organization cannot be matched to a request without one
    await w.authorities.create(AwardApprovalAuthority.assign({ authorityId: "org-a", userId: "x-user", tenderId: w.tender.tenderId, assignedBy: w.actor.userId, now: TENDER_NOW, organizationId: "org-1" }));
    const orgUser = await w.addUser("Evaluation Committee");
    await w.authorities.create(AwardApprovalAuthority.assign({ authorityId: "org-b", userId: orgUser.userId, tenderId: w.tender.tenderId, assignedBy: w.actor.userId, now: TENDER_NOW, organizationId: "org-1" }));
    expect(await reasonOf(w.validate.execute({ userId: orgUser.userId, tenderId: w.tender.tenderId }))).toBe("ORGANIZATION_MISMATCH");
    await expect(w.validate.execute({ userId: orgUser.userId, tenderId: w.tender.tenderId, organizationId: "org-1" })).resolves.toMatchObject({ valid: true });
    expect(await reasonOf(w.validate.execute({ userId: orgUser.userId, tenderId: w.tender.tenderId, organizationId: "org-2" }))).toBe("ORGANIZATION_MISMATCH");
  });
  it("lets storage errors propagate instead of granting", async () => {
    const { w } = await granted();
    const broken = new ValidateAwardApprovalAuthorityUseCase(w.users, w.roles, w.tenders, { ...w.authorities, findActiveByUserAndTender: async () => { throw new Error("db down"); } } as never, () => w.clock.now);
    await expect(broken.execute({ userId: w.official.userId, tenderId: w.tender.tenderId })).rejects.toThrow("db down");
  });
});


