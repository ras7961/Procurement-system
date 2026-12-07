import type { SystemHealthProbe } from "@/interfaces/services/SystemHealthProbe";
import type { EnvironmentConfiguration } from "@/infrastructure/configuration/EnvironmentConfiguration";
import type { MongoDBConnection } from "@/infrastructure/database/MongoDBConnection";
import type { AIStatus, ConfigurationStatus, DatabaseStatus } from "@/shared/types/health";

/**
 * Implements SystemHealthProbe on top of the infrastructure classes.
 *
 * In production the names of invalid settings are hidden from the response so the
 * public endpoint does not reveal how the deployment is configured; they are
 * still written to the server log.
 */
export class SystemHealthProbeAdapter implements SystemHealthProbe {
  constructor(
    private readonly configuration: EnvironmentConfiguration,
    private readonly database: MongoDBConnection,
    /** Stage 22: reports whether the local AI server answers. Optional so older wiring keeps working (then AI reports "not_configured"). */
    private readonly aiHealth: { check(): Promise<AIStatus> } | null = null,
  ) {}

  checkConfiguration(): ConfigurationStatus {
    const status = this.configuration.validateConfiguration();
    return this.configuration.isProduction() ? { valid: status.valid, issues: [] } : status;
  }

  checkDatabase(): Promise<DatabaseStatus> {
    return this.database.checkConnection();
  }

  async checkAi(): Promise<AIStatus> {
    if (this.aiHealth === null) return { status: "not_configured" };
    try {
      return await this.aiHealth.check();
    } catch {
      return { status: "unavailable" };
    }
  }

  getEnvironment(): string {
    return this.configuration.getEnvironment();
  }
}
