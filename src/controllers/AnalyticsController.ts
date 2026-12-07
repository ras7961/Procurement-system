import type { ProcurementAnalyticsUseCase } from "@/usecases/reporting/ProcurementAnalyticsUseCase";
import { errorResponse, successResponse } from "./apiResponse";
import { parsePeriodQuery, parseReportId } from "./analyticsRequests";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import type { TenderControllerOptions } from "./TenderController";

/**
 * controllers.AnalyticsController (Stage 9): dashboard, reports and CSV export. Read-only (GET only), so no origin check is needed; every call is
 * authenticated and the use case authorizes each section from the caller's STORED role. Nothing in a request can name a user, role or scope.
 */
export class AnalyticsController {
  constructor(
    private readonly analytics: ProcurementAnalyticsUseCase,
    private readonly guard: AuthorizationGuard,
    private readonly options: TenderControllerOptions,
  ) {}

  dashboard(request: Request) {
    return this.#run(request, "getDashboard", async (u) => successResponse(200, await this.analytics.getDashboard({ actingUserId: u, ...parsePeriodQuery(new URL(request.url).searchParams) }), "Dashboard retrieved."));
  }
  listReports(request: Request) {
    return this.#run(request, "listReports", async (u) => successResponse(200, await this.analytics.listReports({ actingUserId: u }), "Reports retrieved."));
  }
  report(request: Request, reportId: string) {
    return this.#run(request, "getReport", async (u) => successResponse(200, await this.analytics.getReport({ actingUserId: u, reportId: parseReportId(reportId), ...parsePeriodQuery(new URL(request.url).searchParams) }), "Report retrieved."));
  }
  exportReport(request: Request, reportId: string) {
    return this.#run(request, "exportReport", async (u) => {
      const file = await this.analytics.exportReportCsv({ actingUserId: u, reportId: parseReportId(reportId), ...parsePeriodQuery(new URL(request.url).searchParams) });
      return new Response(file.csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${file.filename.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
          "Cache-Control": "no-store, max-age=0",
          Pragma: "no-cache",
          Vary: "Cookie",
          "X-Content-Type-Options": "nosniff",
        },
      });
    });
  }

  async #run(request: Request, name: string, run: (userId: string) => Promise<Response>): Promise<Response> {
    try {
      const caller = await this.guard.requireAuthenticated(request);
      return await run(caller.userId);
    } catch (error) {
      return errorResponse(error, this.options.logger, name);
    }
  }
}
