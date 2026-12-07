/** Small pure helpers for reading API payloads defensively (a changed or hostile payload must never crash a screen). */
export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export function listOf<T>(data: unknown, key: string): T[] {
  return isObj(data) && Array.isArray(data[key]) ? (data[key] as T[]) : [];
}
export const str = (v: unknown): string => (typeof v === "string" ? v : "");
