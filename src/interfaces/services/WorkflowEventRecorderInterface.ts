import type { WorkflowEventInput } from "@/entities/WorkflowEvent";

/**
 * PORT (Stage 7): how a use case reports that a workflow step has COMMITTED. Call it only AFTER the underlying write succeeded.
 *
 * `record` NEVER throws and never changes the business outcome: if the event cannot be stored it returns "failed" (and the failure is
 * logged by code). Recording the same event twice is harmless (`"duplicate"`).
 */
export type WorkflowEventRecordResult = "recorded" | "duplicate" | "failed";
export interface WorkflowEventRecorderInterface {
  record(input: WorkflowEventInput): Promise<WorkflowEventRecordResult>;
}
export const noWorkflowEvents: WorkflowEventRecorderInterface = { record: async () => "recorded" };
