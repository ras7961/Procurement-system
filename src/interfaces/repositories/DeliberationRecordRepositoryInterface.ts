import type { DeliberationRecord } from "@/entities/DeliberationRecord";

/** Stage 10.3A. Append-only: there is deliberately no update or delete. */
export interface DeliberationRecordRepositoryInterface {
  create(record: DeliberationRecord): Promise<DeliberationRecord>;
  /** Oldest first. */
  findByTenderId(tenderId: string, round: number, limit: number): Promise<DeliberationRecord[]>;
}
