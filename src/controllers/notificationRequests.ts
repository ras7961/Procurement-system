import { z } from "zod";
import { ApiRequestException } from "./apiResponse";

/** Request validation for notifications (Stage 7). Strict: the recipient, read state and timestamps can never be supplied by a client. */
const id = z.string({ error: () => "must be a string" }).trim().min(1).max(200).regex(/^\S+$/, "must not contain spaces");
const bulk = z.object({ notificationIds: z.array(id).min(1, "must contain at least one id").max(100, "must contain at most 100 ids") }).strict();
const markAll = z.object({ all: z.literal(true) }).strict();

function fail(error: z.ZodError): never {
  const problems = new Set(error.issues.map((i) => (i.code === "unrecognized_keys" ? "the request contains fields that are not allowed" : `${i.path.map(String).join(".")} ${i.message}`.trim())));
  throw new ApiRequestException("INVALID_REQUEST", `The request is invalid: ${[...problems].join("; ")}.`);
}

export function parseBulkRead(body: Record<string, unknown>): { notificationIds: string[] } | { all: true } {
  if ("all" in body) {
    const r = markAll.safeParse(body);
    if (!r.success) fail(r.error);
    return { all: true };
  }
  const r = bulk.safeParse(body);
  if (!r.success) fail(r.error);
  return r.data;
}

export function parseNotificationListQuery(params: URLSearchParams): { unreadOnly?: boolean; limit?: number; cursor?: string } {
  const out: { unreadOnly?: boolean; limit?: number; cursor?: string } = {};
  const unread = params.get("unread");
  if (unread !== null) {
    if (unread !== "true" && unread !== "false") throw new ApiRequestException("INVALID_REQUEST", "The request is invalid: unread must be true or false.");
    out.unreadOnly = unread === "true";
  }
  const limit = params.get("limit");
  if (limit !== null) {
    const v = Number(limit);
    if (limit.trim() === "" || !Number.isInteger(v) || v < 1 || v > 100) throw new ApiRequestException("INVALID_REQUEST", "The request is invalid: limit must be a whole number from 1 to 100.");
    out.limit = v;
  }
  const cursor = params.get("cursor");
  if (cursor !== null) {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(cursor)) throw new ApiRequestException("INVALID_REQUEST", "The request is invalid: cursor is not valid.");
    out.cursor = cursor;
  }
  return out;
}
