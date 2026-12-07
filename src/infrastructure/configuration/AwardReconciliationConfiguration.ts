/**
 * Settings of the scheduled award reconciliation worker (Stage 6G). Kept SEPARATE from the application's own configuration schema on
 * purpose: a mistake in a worker setting must stop the worker from starting, never stop the web application from booting.
 *
 *   AWARD_RECONCILIATION_ENABLED           "true" or "false". Default false: nothing runs unless it is switched on explicitly.
 *   AWARD_RECONCILIATION_INTERVAL_SECONDS  whole seconds between the END of one run and the start of the next. 10..3600, default 60.
 *   AWARD_RECONCILIATION_BATCH_SIZE        most records handled per step in one run. 1..1000, default 200.
 *
 * Problems are reported by variable name only; values are never echoed (they could be anything, including something sensitive that was
 * pasted into the wrong variable). The worker reads no secret of its own.
 */
export const AWARD_RECONCILIATION_INTERVAL_MIN_SECONDS = 10;
export const AWARD_RECONCILIATION_INTERVAL_MAX_SECONDS = 3600;
export const AWARD_RECONCILIATION_INTERVAL_DEFAULT_SECONDS = 60;
export const AWARD_RECONCILIATION_BATCH_MIN = 1;
export const AWARD_RECONCILIATION_BATCH_MAX = 1000;
export const AWARD_RECONCILIATION_BATCH_DEFAULT = 200;

export interface AwardReconciliationSettings {
  readonly enabled: boolean;
  readonly intervalSeconds: number;
  readonly batchSize: number;
}

export type AwardReconciliationSettingsResult =
  | { ok: true; settings: AwardReconciliationSettings }
  | { ok: false; problems: string[] };

function wholeNumber(raw: string | undefined, name: string, min: number, max: number, fallback: number, problems: string[]): number {
  const text = raw?.trim() ?? "";
  if (text === "") return fallback;
  if (!/^\d{1,6}$/.test(text)) {
    problems.push(`${name} must be a whole number from ${min} to ${max}`);
    return fallback;
  }
  const value = Number(text);
  if (value < min || value > max) {
    problems.push(`${name} must be a whole number from ${min} to ${max}`);
    return fallback;
  }
  return value;
}

export function parseAwardReconciliationSettings(source: Readonly<Record<string, string | undefined>> = process.env): AwardReconciliationSettingsResult {
  const problems: string[] = [];
  const flag = source.AWARD_RECONCILIATION_ENABLED?.trim().toLowerCase() ?? "";
  let enabled = false;
  if (flag === "true") enabled = true;
  else if (flag !== "" && flag !== "false") problems.push('AWARD_RECONCILIATION_ENABLED must be "true" or "false"');
  const intervalSeconds = wholeNumber(source.AWARD_RECONCILIATION_INTERVAL_SECONDS, "AWARD_RECONCILIATION_INTERVAL_SECONDS", AWARD_RECONCILIATION_INTERVAL_MIN_SECONDS, AWARD_RECONCILIATION_INTERVAL_MAX_SECONDS, AWARD_RECONCILIATION_INTERVAL_DEFAULT_SECONDS, problems);
  const batchSize = wholeNumber(source.AWARD_RECONCILIATION_BATCH_SIZE, "AWARD_RECONCILIATION_BATCH_SIZE", AWARD_RECONCILIATION_BATCH_MIN, AWARD_RECONCILIATION_BATCH_MAX, AWARD_RECONCILIATION_BATCH_DEFAULT, problems);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, settings: { enabled, intervalSeconds, batchSize } };
}
