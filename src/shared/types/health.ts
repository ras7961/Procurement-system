/** Plain data shapes for the health check. No logic and no imports. */

export type DatabaseState = "up" | "down" | "not_configured";

/** Stage 22: "not_configured" = no LLAMA_SERVER_URL or AI_ENABLED=false. The AI never affects the overall status. */
export type AIAvailability = "available" | "unavailable" | "not_configured";

export interface AIStatus {
  status: AIAvailability;
  latencyMs?: number;
}

export interface ConfigurationStatus {
  valid: boolean;
  /** Names of invalid or missing settings. Never contains setting values. */
  issues: string[];
}

export interface DatabaseStatus {
  status: DatabaseState;
  latencyMs?: number;
}

export interface HealthReport {
  status: "healthy" | "unhealthy";
  timestamp: string;
  environment: string;
  checks: {
    application: "up";
    configuration: ConfigurationStatus;
    database: DatabaseStatus;
    /** Stage 22. Informational: AI problems never make the application "unhealthy"; non-AI functions keep working. */
    ai: AIStatus;
  };
}
