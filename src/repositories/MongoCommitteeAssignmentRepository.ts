import type { Collection } from "mongodb";
import { CommitteeAssignment } from "@/entities/CommitteeAssignment";
import { AppError, CommitteeAssignmentNotFoundException, DatabaseOperationException, DuplicateCommitteeAssignmentException, EvaluationRepositoryException, InvalidCommitteeAssignmentException } from "@/entities/exceptions";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { AssignmentWriteCondition, CommitteeAssignmentRepositoryInterface } from "@/interfaces/repositories/CommitteeAssignmentRepositoryInterface";
import { describeDriverError } from "./mongoErrors";
import type { MongoRepositoryOptions } from "./MongoUserRepository";
import { toDomainDate, toDomainId } from "./userDocumentMapper";

export const COMMITTEE_ASSIGNMENTS_COLLECTION = "committeeAssignments";
export const ASSIGNMENT_TENDER_EVALUATOR_INDEX = "tenderId_evaluatorId_unique";

interface AssignmentDocument {
  _id: string;
  tenderId: string;
  evaluatorId: string;
  assignedBy: string;
  assignedAt: Date;
  status: "Active" | "Removed";
  removedBy: string | null;
  removedAt: Date | null;
  declaration: { hasConflict: boolean; details: string; declaredAt: Date } | null;
  evaluationDeadline?: Date | null;
}

function toDocument(a: CommitteeAssignment): AssignmentDocument {
  const { assignmentId, assignedAt, removedAt, declaration, evaluationDeadline, ...rest } = a.toJSON();
  return {
    _id: assignmentId,
    ...rest,
    assignedAt: new Date(assignedAt),
    removedAt: removedAt ? new Date(removedAt) : null,
    evaluationDeadline: evaluationDeadline ? new Date(evaluationDeadline) : null,
    declaration: declaration ? { ...declaration, declaredAt: new Date(declaration.declaredAt) } : null,
  };
}

function toEntity(d: AssignmentDocument): CommitteeAssignment {
  try {
    return CommitteeAssignment.restore({
      assignmentId: toDomainId(d._id),
      tenderId: d.tenderId,
      evaluatorId: d.evaluatorId,
      assignedBy: d.assignedBy,
      assignedAt: toDomainDate(d.assignedAt),
      status: d.status,
      removedBy: d.removedBy ?? null,
      removedAt: d.removedAt ? toDomainDate(d.removedAt) : null,
      evaluationDeadline: d.evaluationDeadline ? toDomainDate(d.evaluationDeadline) : null,
      declaration: d.declaration ? { hasConflict: d.declaration.hasConflict, details: d.declaration.details, declaredAt: toDomainDate(d.declaration.declaredAt) } : null,
    });
  } catch (error) {
    throw new EvaluationRepositoryException({ cause: error, details: { reason: "stored committee assignment is invalid", ...describeDriverError(error) } });
  }
}

/** repositories.MongoCommitteeAssignmentRepository: unique (tenderId, evaluatorId); updates are conditional; records are never deleted. */
export class MongoCommitteeAssignmentRepository implements CommitteeAssignmentRepositoryInterface {
  readonly #connection: MongoDBConnection;
  readonly #collectionName: string;
  #indexes: Promise<void> | null = null;

  constructor(connection: MongoDBConnection, options: MongoRepositoryOptions = {}) {
    this.#connection = connection;
    this.#collectionName = options.collectionName ?? COMMITTEE_ASSIGNMENTS_COLLECTION;
  }

  create(assignment: CommitteeAssignment) {
    return this.#run(async (c) => {
      const document = toDocument(assignment);
      await c.insertOne(document);
      return toEntity(document);
    });
  }

  findById(assignmentId: string) {
    return this.#run(async (c) => {
      const d = await c.findOne({ _id: assignmentId });
      return d ? toEntity(d) : null;
    });
  }

  findActiveWithDeadlineBetween(from: Date, to: Date, limit: number) {
    return this.#run(async (c) => (await c.find({ status: "Active", evaluationDeadline: { $gte: from, $lte: to } }).sort({ evaluationDeadline: 1, _id: 1 }).limit(Math.max(1, Math.min(limit, 1000))).toArray()).map(toEntity));
  }

  findByTenderAndEvaluator(tenderId: string, evaluatorId: string) {
    return this.#run(async (c) => {
      const d = await c.findOne({ tenderId, evaluatorId });
      return d ? toEntity(d) : null;
    });
  }

  findByTenderId(tenderId: string) {
    return this.#run(async (c) => (await c.find({ tenderId }).sort({ assignedAt: 1, _id: 1 }).toArray()).map(toEntity));
  }

  findByEvaluatorId(evaluatorId: string) {
    return this.#run(async (c) => (await c.find({ evaluatorId }).sort({ assignedAt: -1, _id: 1 }).toArray()).map(toEntity));
  }

  update(assignment: CommitteeAssignment, condition: AssignmentWriteCondition = {}) {
    return this.#run(async (c) => {
      const { _id, ...changes } = toDocument(assignment);
      const filter: Record<string, unknown> = { _id };
      if (condition.expectedStatus !== undefined) filter.status = condition.expectedStatus;
      if (condition.expectedDeclared === false) filter.declaration = null;
      const updated = await c.findOneAndUpdate(filter, { $set: changes }, { returnDocument: "after" });
      if (updated) {
        if (condition.expectedDeclared === true && updated.declaration === null) throw new InvalidCommitteeAssignmentException(["the assignment was changed by another request"]);
        return toEntity(updated);
      }
      if (!(await c.findOne({ _id }))) throw new CommitteeAssignmentNotFoundException();
      throw new InvalidCommitteeAssignmentException(["the assignment was changed by another request"]);
    });
  }

  async #run<T>(operation: (c: Collection<AssignmentDocument>) => Promise<T>): Promise<T> {
    try {
      const collection = (await this.#connection.getDatabase()).collection<AssignmentDocument>(this.#collectionName);
      this.#indexes ??= collection
        .createIndex({ tenderId: 1, evaluatorId: 1 }, { name: ASSIGNMENT_TENDER_EVALUATOR_INDEX, unique: true })
        .then(() => undefined)
        .catch((error: unknown) => {
          this.#indexes = null;
          throw error;
        });
      await this.#indexes;
      return await operation(collection);
    } catch (error) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: unknown } | null)?.code === 11000) {
        const keyPattern = (error as { keyPattern?: Record<string, unknown> }).keyPattern;
        if (keyPattern && !("_id" in keyPattern)) throw new DuplicateCommitteeAssignmentException({ cause: error });
        throw new EvaluationRepositoryException({ cause: error, details: { reason: "duplicate assignmentId" } });
      }
      throw new DatabaseOperationException({ cause: error, details: describeDriverError(error) });
    }
  }
}
