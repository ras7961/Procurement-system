import { DeliberationRecord } from "@/entities/DeliberationRecord";
import type { DeliberationRecordRepositoryInterface } from "@/interfaces/repositories/DeliberationRecordRepositoryInterface";

/** Test double: insert and read only, like the real repository. */
export class InMemoryDeliberationRecordRepository implements DeliberationRecordRepositoryInterface {
  readonly items: DeliberationRecord[] = [];
  async create(record: DeliberationRecord) {
    this.items.push(DeliberationRecord.restore(JSON.parse(JSON.stringify(record.toJSON()), (k, v) => (k === "recordedAt" ? new Date(v) : v))));
    return record;
  }
  async findByTenderId(tenderId: string, round: number, limit: number) {
    return this.items.filter((r) => r.tenderId === tenderId && r.round === round).slice(0, limit);
  }
}
