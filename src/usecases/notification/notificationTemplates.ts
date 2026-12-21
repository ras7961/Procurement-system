import type { StoredWorkflowEventType } from "@/entities/WorkflowEvent";

/**
 * Fixed, generic notification texts (Stage 7). They are written here, never assembled from stored or client text, so a notification can
 * never contain a score, price, justification, supplier name, bid content or any other restricted data. What happened is stated; the
 * details stay behind the related record's own authorization.
 */
export const NOTIFICATION_TEXT: Readonly<Record<StoredWorkflowEventType, { title: string; message: string }>> = {
  "account.login": { title: "New sign-in", message: "You signed in to your account. If this was not you, change your password and tell an administrator." },
  "tender.published": { title: "Tender published", message: "A tender you manage has been published." },
  "tender.closed": { title: "Tender closed", message: "A tender you are involved in has been closed for submissions." },
  "tender.cancelled": { title: "Tender cancelled", message: "A tender you are involved in has been cancelled." },
  "bid.submitted": { title: "Bid submitted", message: "A bid was submitted on one of your tenders." },
  "bid.withdrawn": { title: "Bid withdrawn", message: "A bid was withdrawn from one of your tenders." },
  "evaluation.report.completed": { title: "Evaluation report completed", message: "The evaluation report of a tender you are involved in is complete." },
  "evaluation.report.replaced": { title: "Replacement evaluation report completed", message: "A replacement evaluation report was completed for a tender you are involved in." },
  "award.pending_approval": { title: "Award awaiting approval", message: "An award is waiting for a decision." },
  "award.approved": { title: "Award approved", message: "An award you are involved in has been approved." },
  "award.not_selected": { title: "Tender result", message: "The tender you bid on was awarded to another bid. Your bid was not selected." },
  "award.rejected": { title: "Award rejected", message: "An award on one of your tenders has been rejected." },
  "award.returned": { title: "Award returned for reevaluation", message: "An award was returned for reevaluation." },
  "reevaluation.initiated": { title: "Reevaluation started", message: "A reevaluation was started for a tender you are involved in." },
  "contract.created": { title: "Contract created", message: "A contract was created from an approved award." },
  "contract.activated": { title: "Contract activated", message: "A contract you are party to is now active." },
  "contract.suspended": { title: "Contract suspended", message: "A contract you are party to has been suspended." },
  "contract.resumed": { title: "Contract resumed", message: "A suspended contract you are party to has been resumed." },
  "contract.completed": { title: "Contract completed", message: "A contract you are party to has been completed." },
  "contract.terminated": { title: "Contract terminated", message: "A contract you are party to has been terminated." },
  "milestone.upcoming": { title: "Milestone due soon", message: "A contract milestone is coming due." },
  "milestone.overdue": { title: "Milestone overdue", message: "A contract milestone is past its due date." },
  "committee.assigned": { title: "New evaluation assignment", message: "You have been assigned to an evaluation committee. Declare any conflict of interest before you begin." },
  "committee.assignment_changed": { title: "Evaluation assignment changed", message: "The deadline or terms of one of your evaluation assignments have changed." },
  "committee.assignment_removed": { title: "Evaluation assignment removed", message: "You have been removed from an evaluation committee." },
  "committee.deadline_approaching": { title: "Evaluation deadline approaching", message: "An evaluation you are assigned to is due soon." },
  "account.daily_summary": { title: "Daily briefing", message: "Your daily briefing: " },
  "account.password_changed": { title: "Password changed", message: "The password of your account was changed. If this was not you, tell an administrator at once." },
  "committee.collective_ready": { title: "Collective evaluation ready", message: "All individual evaluations are complete; the collective evaluation can begin." },
};
