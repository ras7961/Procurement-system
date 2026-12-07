import type { ProcurementRequest, RequestStatus } from "@/entities/ProcurementRequest";

export interface ProcurementRequestFilters {
  status?: RequestStatus | readonly RequestStatus[];
  brokerId?: string;
  requestedBy?: string;
  limit?: number;
  skip?: number;
}
export const DEFAULT_REQUEST_PAGE = 50;
export const MAX_REQUEST_PAGE = 200;
export function normalizeRequestPaging(f?: { limit?: number; skip?: number }): { limit: number; skip: number } {
  const limit = f?.limit === undefined ? DEFAULT_REQUEST_PAGE : Math.min(Math.max(Math.trunc(Number(f.limit)) || DEFAULT_REQUEST_PAGE, 1), MAX_REQUEST_PAGE);
  const skip = f?.skip === undefined ? 0 : Math.max(Math.trunc(Number(f.skip)) || 0, 0);
  return { limit, skip };
}

/**
 * Stage 18 (a new interface; the ODD does not define one). Stores procurement requests.
 *  - findById returns null when nothing matches.
 *  - create stores a new request; update replaces it only if `expectedVersion` still matches (ProcurementRequestModifiedException otherwise).
 *  - findAll filters by status, broker and requester; newest first; paged.
 */
export interface ProcurementRequestRepositoryInterface {
  create(request: ProcurementRequest): Promise<ProcurementRequest>;
  findById(requestId: string): Promise<ProcurementRequest | null>;
  findAll(filters?: ProcurementRequestFilters): Promise<ProcurementRequest[]>;
  update(request: ProcurementRequest, condition: { expectedVersion: number }): Promise<ProcurementRequest>;
}
