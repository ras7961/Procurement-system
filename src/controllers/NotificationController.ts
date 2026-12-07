import type { NotificationUseCase } from "@/usecases/notification/NotificationUseCase";
import { errorResponse, successResponse } from "./apiResponse";
import type { AuthorizationGuard } from "./AuthorizationGuard";
import { parseBulkRead, parseNotificationListQuery } from "./notificationRequests";
import { assertTrustedOrigin, readJsonObject } from "./requestSecurity";
import type { TenderControllerOptions } from "./TenderController";

/**
 * controllers.NotificationController (Stage 7): a signed-in user's OWN in-app notifications. Authentication only (no role permission: a
 * notification is informational and grants nothing). The recipient is ALWAYS the session user; no request field can name another one.
 * State-changing calls also require the application's own origin.
 */
export class NotificationController {
  constructor(
    private readonly notifications: NotificationUseCase,
    private readonly guard: AuthorizationGuard,
    private readonly options: TenderControllerOptions,
  ) {}

  list(request: Request) {
    return this.#run(request, "listNotifications", false, async (u) => successResponse(200, await this.notifications.list({ actingUserId: u, ...parseNotificationListQuery(new URL(request.url).searchParams) }), "Notifications retrieved."));
  }
  unreadCount(request: Request) {
    return this.#run(request, "notificationUnreadCount", false, async (u) => successResponse(200, await this.notifications.unreadCount({ actingUserId: u }), "Unread count retrieved."));
  }
  markRead(request: Request, notificationId: string) {
    return this.#run(request, "markNotificationRead", true, async (u) => {
      await readJsonObject(request).catch(() => ({})); // no body is needed; tolerate an empty one
      return successResponse(200, await this.notifications.markRead({ actingUserId: u, notificationId }), "Notification marked as read.");
    });
  }
  markManyRead(request: Request) {
    return this.#run(request, "markNotificationsRead", true, async (u) => {
      const body = parseBulkRead(await readJsonObject(request));
      const result = "all" in body ? await this.notifications.markAllRead({ actingUserId: u }) : await this.notifications.markManyRead({ actingUserId: u, notificationIds: body.notificationIds });
      return successResponse(200, result, "Notifications marked as read.");
    });
  }

  async #run(request: Request, name: string, stateChanging: boolean, run: (userId: string) => Promise<Response>): Promise<Response> {
    try {
      if (stateChanging) assertTrustedOrigin(request, this.options.allowedOrigin());
      const caller = await this.guard.requireAuthenticated(request);
      return await run(caller.userId);
    } catch (error) {
      return errorResponse(error, this.options.logger, name);
    }
  }
}
