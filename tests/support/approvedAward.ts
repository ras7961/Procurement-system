import { AwardDecision } from "@/entities/AwardDecision";
import { Award } from "@/entities/Award";
import type { createInMemoryEvaluationApiWorld } from "./inMemoryEvaluationApiWorld";

type World = Awaited<ReturnType<typeof createInMemoryEvaluationApiWorld>>;

/**
 * Test support for Stage 6D: prepares the award for a Closed tender (the real internal preparation) and, unless `decision` is null,
 * records a human decision through the real decision repository, exactly as Stage 6C does (an approval also moves the tender to Awarded).
 * It stands in for the 6C workflow, whose authority assignment policy is still closed.
 */
export async function prepareAndDecide(world: World, tenderId: string, decision: "Approved" | "Rejected" | "ReturnedForReevaluation" | null, now: Date, decidedBy = "test-official") {
  const prepared = await world.prepareAward.prepare(tenderId);
  if (decision === null) return prepared;
  const stored = (await world.awards.findById(prepared.awardId))!;
  const before = Award.restore(stored.toProps());
  const record = AwardDecision.record({ decisionId: `d-${prepared.awardId}`, awardBefore: before, decision, decidedBy, now, justification: "Test decision." });
  const next = Award.restore(stored.toProps());
  next.applyDecision(decision, now);
  await world.awardDecisions.record({ award: next, expectedVersion: before.version, decision: record, awardTender: decision === "Approved" });
  return (await world.awards.findById(prepared.awardId))!.toJSON();
}
