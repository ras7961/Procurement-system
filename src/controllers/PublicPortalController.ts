import { ApiRequestException, errorResponse, successResponse } from "./apiResponse";
import type { PublicPortalUseCase } from "@/usecases/publicportal/PublicPortalUseCase";
import type { TenderControllerOptions } from "./TenderController";

/** The only controller with no session check. GET only; short public caching; the use case returns an allow-listed shape, so nothing private can be added here by accident. */
const CACHE = { "Cache-Control": "public, max-age=60, stale-while-revalidate=120" };

export class PublicPortalController {
  constructor(private readonly portal: PublicPortalUseCase, private readonly options: Pick<TenderControllerOptions, "logger">) {}

  listTenders(request: Request) {
    return this.#run("publicListTenders", async () => {
      const p = new URL(request.url).searchParams;
      for (const k of ["limit", "skip"]) { const v = p.get(k); if (v !== null && !/^\d{1,6}$/.test(v)) throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${k} must be a whole number.`); }
      const status = p.get("status");
      if (status !== null && !["Published", "Closed", "Awarded"].includes(status)) throw new ApiRequestException("INVALID_REQUEST", "The request is invalid: status must be Published, Closed or Awarded.");
      return this.#ok(await this.portal.listTenders({ status: status ?? undefined, category: p.get("category") ?? undefined, limit: p.get("limit") ?? undefined, skip: p.get("skip") ?? undefined }), "Public tenders retrieved.");
    });
  }
  getTender(_request: Request, tenderId: string) { return this.#run("publicGetTender", async () => this.#ok({ tender: await this.portal.getTender(tenderId) }, "Public tender retrieved.")); }
  statistics() { return this.#run("publicStatistics", async () => this.#ok(await this.portal.statistics(), "Public statistics retrieved.")); }

  #ok(data: unknown, message: string) { const r = successResponse(200, data, message); for (const [k, v] of Object.entries(CACHE)) r.headers.set(k, v); return r; }
  async #run(name: string, run: () => Promise<Response>): Promise<Response> { try { return await run(); } catch (error) { return errorResponse(error, this.options.logger, name); } }
}
