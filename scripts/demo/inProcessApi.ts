/// <reference types="vite/client" />
/**
 * Stage 10.2 — calls the application's OWN route handlers in-process (no HTTP server needed).
 *
 * The demo seeder uses this so every record is created through the real controllers, use cases, entities and validation, exactly as the
 * running app would create it. Nothing is inserted into MongoDB directly. Each simulated user keeps their own session cookie.
 */
type RouteHandler = (request: Request, context: { params: Promise<Record<string, string>> }) => Response | Promise<Response>;
type RouteModule = Partial<Record<"GET" | "POST" | "PUT" | "PATCH" | "DELETE", RouteHandler>>;

const loaders = import.meta.glob<RouteModule>("../../src/app/api/**/route.ts");

interface Route {
  readonly segments: readonly string[];
  readonly load: () => Promise<RouteModule>;
}

const isDynamic = (segment: string) => segment.startsWith("[") && segment.endsWith("]");
// Static segments win over dynamic ones (for example committee/declaration before committee/[evaluatorId]), as in Next.js.
const routes: Route[] = Object.entries(loaders)
  .map(([file, load]) => ({ segments: file.replace("../../src/app/api/", "").replace(/\/route\.ts$/, "").split("/"), load }))
  .sort((a, b) => a.segments.filter(isDynamic).length - b.segments.filter(isDynamic).length);

function matchRoute(path: string): { route: Route; params: Record<string, string> } | null {
  const parts = path.split("/").filter((part) => part !== "");
  for (const route of routes) {
    if (route.segments.length !== parts.length) continue;
    const params: Record<string, string> = {};
    const ok = route.segments.every((segment, index) => {
      const part = parts[index] ?? "";
      if (segment.startsWith("[") && segment.endsWith("]")) {
        params[segment.slice(1, -1)] = decodeURIComponent(part);
        return true;
      }
      return segment === part;
    });
    if (ok) return { route, params };
  }
  return null;
}

export interface ApiResult<T = Record<string, unknown>> {
  readonly status: number;
  readonly data: T;
  readonly errorMessage: string | null;
}

export class InProcessApi {
  readonly #cookies = new Map<string, string>();
  constructor(private readonly origin: string) {}

  /** Sends one request as the named simulated user (their session cookie is attached automatically). */
  async call<T = Record<string, unknown>>(as: string, method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    const clean = path.replace(/^\/api/, "");
    const [pathname = ""] = clean.split("?");
    const found = matchRoute(pathname);
    if (found === null) throw new Error(`demo seeder: no route for ${method} ${pathname}`);
    const handler = (await found.route.load())[method as keyof RouteModule];
    if (handler === undefined) throw new Error(`demo seeder: ${pathname} does not support ${method}`);

    const headers: Record<string, string> = { origin: this.origin };
    const cookie = this.#cookies.get(as);
    if (cookie !== undefined) headers.cookie = cookie;
    if (body !== undefined) headers["content-type"] = "application/json";
    const request = new Request(`${this.origin}/api${clean}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const response = await handler(request, { params: Promise.resolve(found.params) });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie !== null) {
      const pair = setCookie.split(";")[0] ?? "";
      if (pair.endsWith("=") || /Max-Age=0/i.test(setCookie)) this.#cookies.delete(as);
      else this.#cookies.set(as, pair);
    }
    const json = (await response.json().catch(() => ({}))) as { data?: T; error?: { message?: string } };
    return { status: response.status, data: (json.data ?? ({} as T)) as T, errorMessage: json.error?.message ?? null };
  }

  /** Like call(), but a failure stops the seed with a clear message (no secrets are ever in these messages). */
  async must<T = Record<string, unknown>>(label: string, as: string, method: string, path: string, body?: unknown): Promise<T> {
    const result = await this.call<T>(as, method, path, body);
    if (result.status < 200 || result.status >= 300) {
      throw new Error(`demo seeder step "${label}" failed (HTTP ${result.status}): ${result.errorMessage ?? "no message"}`);
    }
    return result.data;
  }
}
