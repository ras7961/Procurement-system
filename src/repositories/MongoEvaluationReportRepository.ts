import type { Collection } from "mongodb";
import { EvaluationReport } from "@/entities/EvaluationReport";
import type { RankedBid } from "@/entities/EvaluationResults";
import { AppError, DatabaseOperationException, EvaluationPreconditionException, EvaluationRepositoryException } from "@/entities/exceptions";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { EvaluationReportRepositoryInterface } from "@/interfaces/repositories/EvaluationReportRepositoryInterface";
import { describeDriverError } from "./mongoErrors";
import type { MongoRepositoryOptions } from "./MongoUserRepository";
import { toDomainDate } from "./userDocumentMapper";

export const EVALUATION_REPORTS_COLLECTION = "evaluationReports";

export const REPORT_VERSION_INDEX = "tenderId_version_unique";
export const REPORT_SUPERSEDES_INDEX = "supersedesReportId_unique";
/** Version 1 keeps `_id` = tenderId (as before Stage 6F, so existing documents are untouched); version N>1 is `tenderId#vN`. */
export const reportDocumentId = (tenderId: string, version: number) => (version === 1 ? tenderId : `${tenderId}#v${version}`);

interface ReportDocument {
  _id: string; // see reportDocumentId: the primary key is the first unique guard (one report per tender and version)
  /** Written by Stage 6F; absent on older documents, whose tenderId is the `_id`. */
  tenderId?: string;
  version?: number;
  supersedesReportId?: string | null;
  reevaluationId?: string | null;
  reportId: string;
  submittedBy: string;
  submittedAt: Date;
  recommendedBidId: string | null;
  summary: string;
  ranking: RankedBid[];
  status: "Submitted";
}

/** A tender's reports: the Stage 6F documents carry `tenderId`; a version-1 document from before it has the tenderId as `_id`. */
const forTender = (tenderId: string) => ({ $or: [{ tenderId }, { _id: tenderId }] }) as never;

function toEntity(d: ReportDocument): EvaluationReport {
  try {
    const { _id, submittedAt, ...rest } = d;
    return EvaluationReport.restore({ ...rest, tenderId: d.tenderId ?? String(_id), version: d.version ?? 1, supersedesReportId: d.supersedesReportId ?? null, reevaluationId: d.reevaluationId ?? null, submittedAt: toDomainDate(submittedAt) });
  } catch (error) {
    throw new EvaluationRepositoryException({ cause: error, details: { reason: "stored evaluation report is invalid", ...describeDriverError(error) } });
  }
}

/**
 * repositories.MongoEvaluationReportRepository. `_id` (tenderId, or tenderId#vN) plus the unique (tenderId, version) index make the database
 * refuse a second report of the same version, and the unique supersedesReportId index a second replacement of the same report, even under
 * concurrent requests. findByTenderId returns the highest version (the current report). Documents are never updated or deleted.
 */
export class MongoEvaluationReportRepository implements EvaluationReportRepositoryInterface {
  readonly #connection: MongoDBConnection;
  readonly #collectionName: string;
  #indexes: Promise<void> | null = null;

  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#connection = connection;
    this.#collectionName = options.collectionName ?? EVALUATION_REPORTS_COLLECTION;
  }

  create(report: EvaluationReport) {
    return this.#run(async (c) => {
      const { tenderId, submittedAt, ...rest } = report.toJSON();
      const document: ReportDocument = { _id: reportDocumentId(tenderId, report.version), tenderId, ...rest, submittedAt: new Date(submittedAt) };
      await c.insertOne(document);
      return toEntity(document);
    });
  }

  findByTenderId(tenderId: string) {
    return this.#run(async (c) => {
      const [d] = await c.find(forTender(tenderId)).sort({ version: -1, _id: 1 }).limit(1).toArray();
      return d ? toEntity(d) : null;
    });
  }

  findAllByTenderId(tenderId: string) {
    return this.#run(async (c) => (await c.find(forTender(tenderId)).sort({ version: 1, _id: 1 }).toArray()).map(toEntity));
  }

  findByTenderIdAndVersion(tenderId: string, version: number) {
    return this.#run(async (c) => {
      const d = await c.findOne({ _id: reportDocumentId(tenderId, version) });
      return d ? toEntity(d) : null;
    });
  }

  async #run<T>(operation: (c: Collection<ReportDocument>) => Promise<T>): Promise<T> {
    try {
      const collection = (await this.#connection.getDatabase()).collection<ReportDocument>(this.#collectionName);
      this.#indexes ??= Promise.all([
        // Partial: documents written before Stage 6F have no tenderId field (their `_id` is the tenderId) and are guarded by `_id` itself.
        collection.createIndex({ tenderId: 1, version: 1 }, { name: REPORT_VERSION_INDEX, unique: true, partialFilterExpression: { tenderId: { $type: "string" } } }),
        collection.createIndex({ supersedesReportId: 1 }, { name: REPORT_SUPERSEDES_INDEX, unique: true, partialFilterExpression: { supersedesReportId: { $type: "string" } } }),
      ])
        .then(() => undefined)
        .catch((error: unknown) => { this.#indexes = null; throw error; });
      await this.#indexes;
      return await operation(collection);
    } catch (error) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: unknown } | null)?.code === 11000) throw new EvaluationPreconditionException("a report has already been submitted for this tender", { cause: error });
      throw new DatabaseOperationException({ cause: error, details: describeDriverError(error) });
    }
  }
}
