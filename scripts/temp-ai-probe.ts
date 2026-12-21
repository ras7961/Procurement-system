import { existsSync } from "node:fs";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import { OpenAICompatibleCloudAIServiceAdapter } from "@/infrastructure/ai/OpenAICompatibleCloudAIServiceAdapter";

for (const file of [".env.local", ".env"]) if (existsSync(file)) process.loadEnvFile(file);

const config = new EnvironmentConfiguration(process.env);
const settings = config.getCloudAISettings();
console.log("cloud configured:", settings !== null, settings === null ? "" : { model: settings.modelName, baseUrl: settings.baseUrl, timeoutMs: settings.timeoutMs, maxOutputTokens: settings.maxOutputTokens });
if (settings === null) process.exit(1);

const adapter = new OpenAICompatibleCloudAIServiceAdapter(settings);
const started = Date.now();
try {
  const out = await adapter.assistantGuidance({
    sources: [{ ref: "GUIDE.workflow", text: "A procurement broker creates tenders, publishes them and manages bids. A supplier submits bids." }],
    question: "What is my role in one sentence?",
    analysisSummary: null,
    roleName: "Procurement Broker",
  });
  console.log("OK", Date.now() - started, "ms", JSON.stringify(out).slice(0, 600));
} catch (error) {
  const e = error as { name?: string; code?: string; message?: string; details?: unknown; cause?: unknown };
  console.log("FAIL", Date.now() - started, "ms", { name: e.name, code: e.code, message: e.message, details: e.details, cause: e.cause instanceof Error ? { name: e.cause.name, message: e.cause.message } : e.cause });
}
