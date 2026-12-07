import type { SupplierBidTrackingUseCase } from "@/usecases/bid/SupplierBidTrackingUseCase";
import { BID_STATUSES, type BidStatus } from "@/entities/Bid";
import { ApiRequestException, errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import type { TenderControllerOptions } from "./TenderController";

/** controllers.SupplierBidTrackingController (Stage 18): read-only "My bids". Entry needs `bid:submit` (Suppliers only); a supplier only ever sees their own bids. */
export class SupplierBidTrackingController {
  constructor(private readonly tracking: SupplierBidTrackingUseCase, private readonly guard: AuthorizationGuard, private readonly options: TenderControllerOptions) {}

  listMyBids(request: Request) {
    return this.#run("listMyBids", async () => {
      const caller = await this.guard.require(request, "bid:submit");
      const params = new URL(request.url).searchParams;
      const status = params.get("status");
      if (status !== null && !(BID_STATUSES as readonly string[]).includes(status)) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: status must be one of: ${BID_STATUSES.join(", ")}.`);
      const num = (k: string) => { const v = params.get(k); if (v === null) return undefined; if (!/^\d{1,6}$/.test(v)) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${k} must be a whole number.`); return Number(v); };
      return successResponse(200, await this.tracking.listMyBids({ actingUserId: caller.user.userId, status: (status ?? undefined) as BidStatus | undefined, limit: num("limit"), skip: num("skip") }), "Your bids retrieved.");
    });
  }
  getMyBid(request: Request, bidId: string) {
    return this.#run("getMyBid", async () => {
      const caller = await this.guard.require(request, "bid:submit");
      return successResponse(200, await this.tracking.getMyBid({ actingUserId: caller.user.userId, bidId }), "Your bid retrieved.");
    });
  }
  async #run(name: string, run: () => Promise<Response>): Promise<Response> {
    try { return await run(); } catch (error) { return errorResponse(error, this.options.logger, name); }
  }
}
