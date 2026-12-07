// Child process for the real crash test: performs ONE award decision and kills ITSELF (SIGKILL, no cleanup, no exception handling)
// at the chosen step. Run with vite-node by tests/integration/mongo-award-decision.test.ts. Not a test file.
import { Award } from "@/entities/Award";
import { AwardDecision } from "@/entities/AwardDecision";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import { LoggingAndDeploymentConfiguration } from "@/infrastructure/logging/LoggingAndDeploymentConfiguration";
import { MongoAwardDecisionRepository } from "@/repositories/MongoAwardDecisionRepository";
import { MongoAwardRepository } from "@/repositories/MongoAwardRepository";
import { withFaults, type Faults } from "./mongoFaults";

const { CRASH_URI, CRASH_DB, CRASH_AWARD, CRASH_DECISION, CRASH_AT } = process.env as Record<string, string>;
const configuration = new EnvironmentConfiguration({ NODE_ENV: "test", MONGODB_URI: CRASH_URI, MONGODB_DB_NAME: CRASH_DB });
const real = new MongoDBConnection(configuration, new LoggingAndDeploymentConfiguration(configuration, { write: () => undefined }));
const kill = (): never => {
  process.kill(process.pid, "SIGKILL");
  throw new Error("unreachable");
};
const faults: Faults = { [CRASH_AT as string]: kill }; // "awards" = die before the award update, "tenders" = die before the tender update
const award = (await new MongoAwardRepository(real).findById(CRASH_AWARD as string))!;
const next = Award.restore(award.toProps());
const now = new Date();
const decision = AwardDecision.record({ decisionId: `d-${Date.now()}`, awardBefore: Award.restore(award.toProps()), decision: CRASH_DECISION as "Approved", decidedBy: "official-1", now, justification: "killed mid-flight" });
next.applyDecision(CRASH_DECISION as "Approved", now);
await new MongoAwardDecisionRepository(withFaults(real, faults)).record({ award: next, expectedVersion: award.version, decision, awardTender: CRASH_DECISION === "Approved" });
process.exit(0); // only reached if the crash point was never hit
