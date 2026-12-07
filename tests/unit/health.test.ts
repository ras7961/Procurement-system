import { afterEach, describe, expect, it, vi } from "vitest";
import { HealthController } from "@/controllers/HealthController";
import { createContainer } from "@/infrastructure/container";
import { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import type { SystemHealthProbe } from "@/interfaces/services/SystemHealthProbe";
import { SystemHealthProbeAdapter } from "@/services/SystemHealthProbeAdapter";
import type { AIStatus, ConfigurationStatus, DatabaseStatus } from "@/shared/types/health";
import { CheckSystemHealthUseCase } from "@/usecases/health/CheckSystemHealthUseCase";

function fakeProbe(configuration: ConfigurationStatus, database: DatabaseStatus | Error, ai: AIStatus | Error = { status: "not_configured" }) {
  const checkDatabase = vi.fn(async () => {
    if (database instanceof Error) throw database;
    return database;
  });
  const probe: SystemHealthProbe = {
    checkConfiguration: () => configuration,
    checkDatabase,
    checkAi: async () => {
      if (ai instanceof Error) throw ai;
      return ai;
    },
    getEnvironment: () => "test",
  };
  return { probe, checkDatabase };
}

const fixedNow = () => new Date("2026-11-10T00:00:00.000Z");

describe("CheckSystemHealthUseCase", () => {
  it("is healthy when configuration is valid and the database is up", async () => {
    const { probe } = fakeProbe({ valid: true, issues: [] }, { status: "up", latencyMs: 3 });
    const report = await new CheckSystemHealthUseCase(probe, fixedNow).execute();
    expect(report).toEqual({
      status: "healthy",
      timestamp: "2026-11-10T00:00:00.000Z",
      environment: "test",
      checks: { application: "up", configuration: { valid: true, issues: [] }, database: { status: "up", latencyMs: 3 }, ai: { status: "not_configured" } },
    });
  });

  it("is unhealthy and skips the database check when configuration is invalid", async () => {
    const { probe, checkDatabase } = fakeProbe({ valid: false, issues: ["MONGODB_URI: is required"] }, { status: "up" });
    const report = await new CheckSystemHealthUseCase(probe, fixedNow).execute();
    expect(report.status).toBe("unhealthy");
    expect(report.checks.database.status).toBe("not_configured");
    expect(checkDatabase).not.toHaveBeenCalled();
  });

  it("is unhealthy when the database is down", async () => {
    const { probe } = fakeProbe({ valid: true, issues: [] }, { status: "down" });
    expect((await new CheckSystemHealthUseCase(probe).execute()).status).toBe("unhealthy");
  });

  it("treats a throwing probe as database down instead of crashing", async () => {
    const { probe } = fakeProbe({ valid: true, issues: [] }, new Error("adapter bug"));
    const report = await new CheckSystemHealthUseCase(probe).execute();
    expect(report.checks.database.status).toBe("down");
    expect(report.status).toBe("unhealthy");
  });
});

describe("AI status in the health report (Stage 22)", () => {
  const ok = { valid: true, issues: [] } as ConfigurationStatus;

  it("reports the AI separately: available", async () => {
    const report = await new CheckSystemHealthUseCase(fakeProbe(ok, { status: "up" }, { status: "available", latencyMs: 4 }).probe, fixedNow).execute();
    expect(report.checks.ai).toEqual({ status: "available", latencyMs: 4 });
    expect(report.status).toBe("healthy");
  });

  it("not configured is reported without making the application unhealthy", async () => {
    const report = await new CheckSystemHealthUseCase(fakeProbe(ok, { status: "up" }, { status: "not_configured" }).probe, fixedNow).execute();
    expect(report.checks.ai).toEqual({ status: "not_configured" });
    expect(report.status).toBe("healthy");
  });

  it("an unavailable AI server (down or timed out) leaves the application healthy: non-AI functions keep working", async () => {
    const report = await new CheckSystemHealthUseCase(fakeProbe(ok, { status: "up" }, { status: "unavailable" }).probe, fixedNow).execute();
    expect(report.checks.ai.status).toBe("unavailable");
    expect(report.checks.database.status).toBe("up");
    expect(report.status).toBe("healthy");
    const controller = new HealthController(new CheckSystemHealthUseCase(fakeProbe(ok, { status: "up" }, { status: "unavailable" }).probe));
    expect((await controller.getHealth()).statusCode).toBe(200);
  });

  it("a database that is down is still unhealthy while the AI is available, and the two are reported independently", async () => {
    const report = await new CheckSystemHealthUseCase(fakeProbe(ok, { status: "down" }, { status: "available" }).probe, fixedNow).execute();
    expect(report.status).toBe("unhealthy");
    expect(report.checks.database.status).toBe("down");
    expect(report.checks.ai.status).toBe("available");
  });

  it("the AI is checked even when the configuration is invalid", async () => {
    const report = await new CheckSystemHealthUseCase(fakeProbe({ valid: false, issues: ["MONGODB_URI: is required"] }, { status: "up" }, { status: "available" }).probe, fixedNow).execute();
    expect(report.checks.ai.status).toBe("available");
  });

  it("treats a throwing AI probe as unavailable instead of crashing", async () => {
    const report = await new CheckSystemHealthUseCase(fakeProbe(ok, { status: "up" }, new Error("C:\\models\\secret.gguf exploded")).probe, fixedNow).execute();
    expect(report.checks.ai).toEqual({ status: "unavailable" });
    expect(JSON.stringify(report)).not.toContain("secret");
  });

  it("the probe adapter reports not_configured without an AI client, delegates to one, and hides its failures", async () => {
    const configuration = new EnvironmentConfiguration({ NODE_ENV: "test" });
    expect(await new SystemHealthProbeAdapter(configuration, {} as never).checkAi()).toEqual({ status: "not_configured" });
    expect(await new SystemHealthProbeAdapter(configuration, {} as never, { check: async () => ({ status: "available" }) }).checkAi()).toEqual({ status: "available" });
    expect(await new SystemHealthProbeAdapter(configuration, {} as never, { check: async () => { throw new Error("boom /secret/path"); } }).checkAi()).toEqual({ status: "unavailable" });
  });
});

describe("HealthController", () => {
  it("maps healthy to 200 and unhealthy to 503", async () => {
    const healthy = fakeProbe({ valid: true, issues: [] }, { status: "up" }).probe;
    const unhealthy = fakeProbe({ valid: true, issues: [] }, { status: "down" }).probe;
    expect((await new HealthController(new CheckSystemHealthUseCase(healthy)).getHealth()).statusCode).toBe(200);
    expect((await new HealthController(new CheckSystemHealthUseCase(unhealthy)).getHealth()).statusCode).toBe(503);
  });
});

describe("SystemHealthProbeAdapter", () => {
  it("hides the names of invalid settings in production", () => {
    const configuration = new EnvironmentConfiguration({ NODE_ENV: "production" });
    const probe = new SystemHealthProbeAdapter(configuration, {} as never);
    expect(probe.checkConfiguration()).toEqual({ valid: false, issues: [] });
  });

  it("lists the names of invalid settings outside production", () => {
    const configuration = new EnvironmentConfiguration({ NODE_ENV: "development" });
    const probe = new SystemHealthProbeAdapter(configuration, {} as never);
    expect(probe.checkConfiguration().issues.join(" ")).toContain("MONGODB_URI");
  });
});

describe("composition root", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reports unhealthy without attempting a connection when configuration is missing", async () => {
    const { healthController } = createContainer({ NODE_ENV: "test" });
    const { statusCode, body } = await healthController.getHealth();
    expect(statusCode).toBe(503);
    expect(body.checks.configuration.valid).toBe(false);
    expect(body.checks.database.status).toBe("not_configured");
  });

  it("Stage 22: the container reports the AI as not_configured when no LLAMA_SERVER_URL is set, and as unavailable (never an error) when the server cannot be reached", async () => {
    const env = { NODE_ENV: "test", MONGODB_URI: "mongodb://127.0.0.1:1", MONGODB_DB_NAME: "procurement_test", MONGODB_SERVER_SELECTION_TIMEOUT_MS: "300" };
    const none = createContainer(env);
    expect((await none.healthController.getHealth()).body.checks.ai).toEqual({ status: "not_configured" });
    await none.mongoDB.closeConnection();
    const unreachable = createContainer({ ...env, LLAMA_SERVER_URL: "http://127.0.0.1:2", AI_HEALTH_TIMEOUT_MS: "300" });
    const { statusCode, body } = await unreachable.healthController.getHealth();
    await unreachable.mongoDB.closeConnection();
    expect(body.checks.ai).toEqual({ status: "unavailable" });
    expect(statusCode).toBe(503); // the unreachable database, not the AI, makes it unhealthy
    expect(JSON.stringify(body)).not.toContain("127.0.0.1:2");
  });

  it("reports the database as down, without leaking credentials, when MongoDB is unreachable", async () => {
    const logged: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: unknown) => void logged.push(String(line)));
    vi.spyOn(console, "log").mockImplementation((line: unknown) => void logged.push(String(line)));

    const { healthController, mongoDB } = createContainer({
      NODE_ENV: "test",
      MONGODB_URI: "mongodb://admin:SuperSecretPw@127.0.0.1:1",
      MONGODB_DB_NAME: "procurement_test",
      MONGODB_SERVER_SELECTION_TIMEOUT_MS: "300",
    });

    const { statusCode, body } = await healthController.getHealth();
    await mongoDB.closeConnection();

    expect(statusCode).toBe(503);
    expect(body.checks.configuration.valid).toBe(true);
    expect(body.checks.database.status).toBe("down");
    expect(JSON.stringify(body)).not.toContain("SuperSecretPw");
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join("\n")).not.toContain("SuperSecretPw");
  });
});
