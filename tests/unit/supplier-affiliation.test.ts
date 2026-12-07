import { describe, expect, it } from "vitest";
import { DatabaseOperationException, DuplicateSupplierAffiliationException, InvalidSupplierAffiliationException } from "@/entities/exceptions";
import { SupplierAffiliation } from "@/entities/SupplierAffiliation";
import type { SupplierAffiliationRepositoryInterface } from "@/interfaces/repositories/SupplierAffiliationRepositoryInterface";
import { MongoSupplierAffiliationRepository } from "@/repositories/MongoSupplierAffiliationRepository";
import { fakeConnection, FakeMongoCollection } from "../support/fakeMongoCollection";
import { catchAsyncError, catchError, TENDER_NOW } from "../support/fixtures";
import { InMemorySupplierAffiliationRepository } from "../support/InMemorySupplierAffiliationRepository";

const at = (m: number) => new Date(TENDER_NOW.getTime() + m * 60_000);
const aff = (id: string, supplierId = "s-1", userId = "u-1", minutes = 0) => SupplierAffiliation.record({ affiliationId: id, supplierId, userId, basis: "Board member", recordedBy: "registrar", now: at(minutes) });

describe("SupplierAffiliation entity", () => {
  it("requires every field and a bounded basis, copies dates and exposes no mutator", () => {
    expect(aff("a")).toMatchObject({ affiliationId: "a", supplierId: "s-1", userId: "u-1" });
    for (const patch of [{ affiliationId: "" }, { supplierId: " " }, { userId: "" }, { recordedBy: "" }, { basis: "  " }, { basis: "x".repeat(501) }]) {
      expect(catchError(() => SupplierAffiliation.record({ affiliationId: "a", supplierId: "s", userId: "u", basis: "b", recordedBy: "r", now: TENDER_NOW, ...patch }))).toBeInstanceOf(InvalidSupplierAffiliationException);
    }
    expect(catchError(() => SupplierAffiliation.record({ affiliationId: "a", supplierId: "s", userId: "u", basis: "b", recordedBy: "r", now: new Date("x") }))).toBeInstanceOf(InvalidSupplierAffiliationException);
    const a = aff("a");
    a.toProps().recordedAt.setFullYear(1999);
    expect(a.toProps().recordedAt.getFullYear()).not.toBe(1999);
  });
});

function suite(name: string, make: () => SupplierAffiliationRepositoryInterface) {
  describe(`supplier affiliation repository: ${name}`, () => {
    it("round-trips, refuses a second record for the same supplier and user, and allows the same user for another supplier", async () => {
      const repo = make();
      const a = aff("a");
      await repo.create(a);
      expect((await repo.findByUserId("u-1"))[0]!.toJSON()).toEqual(a.toJSON());
      expect(await catchAsyncError(() => repo.create(aff("b", "s-1", "u-1")))).toBeInstanceOf(DuplicateSupplierAffiliationException);
      await repo.create(aff("c", "s-2", "u-1"));
      expect((await repo.findByUserId("u-1")).map((x) => x.affiliationId)).toEqual(["a", "c"]);
      expect((await repo.findBySupplierId("s-1")).map((x) => x.userId)).toEqual(["u-1"]);
      expect(await repo.findByUserId("nobody")).toEqual([]);
    });
    it("only one of two concurrent creates of the same pair succeeds", async () => {
      const repo = make();
      const r = await Promise.allSettled([repo.create(aff("x", "s", "u")), repo.create(aff("y", "s", "u"))]);
      expect(r.filter((p) => p.status === "fulfilled")).toHaveLength(1);
    });
    it("pages stably (oldest first), follows limit and skip, and covers more than 500 records", async () => {
      const repo = make();
      for (let i = 0; i < 520; i += 1) await repo.create(aff(`id-${String(i).padStart(4, "0")}`, `s-${i}`, "u-many", i));
      const first = await repo.findByUserId("u-many", { limit: 500 });
      const rest = await repo.findByUserId("u-many", { limit: 500, skip: 500 });
      expect([first.length, rest.length]).toEqual([500, 20]);
      expect(rest[0]!.affiliationId).toBe("id-0500");
      expect((await repo.findByUserId("u-many", { limit: 100000 })).length).toBe(500); // the page size is capped
    });
  });
}
suite("in-memory", () => new InMemorySupplierAffiliationRepository());
suite("Mongo repository on a fake collection (not a real MongoDB)", () => new MongoSupplierAffiliationRepository(fakeConnection(new FakeMongoCollection())));

describe("Mongo supplier affiliation repository driver errors", () => {
  it("turns an unexpected driver failure into a safe DatabaseOperationException (a security caller must treat it as 'cannot verify')", async () => {
    const collection = new FakeMongoCollection();
    const repo = new MongoSupplierAffiliationRepository(fakeConnection(collection));
    collection.failWith = new Error("secret host detail");
    const error = await catchAsyncError(() => repo.findByUserId("u"));
    expect(error).toBeInstanceOf(DatabaseOperationException);
    expect(error.message).not.toMatch(/secret/);
  });
});
