import { describe, expect, it } from "vitest";
import { errorResponse } from "@/controllers/apiResponse";
import { DatabaseOperationException } from "@/entities/exceptions";

/** Stage 26: a database outage is a 503 "try again later", other database failures stay a generic 500, and nothing technical leaks. */
describe("errorResponse during a database outage", () => {
  it("answers 503 SERVICE_UNAVAILABLE when the driver could not reach the server", async () => {
    for (const driverError of ["MongoServerSelectionError", "MongoNetworkError", "MongoNetworkTimeoutError"]) {
      const response = errorResponse(new DatabaseOperationException({ details: { driverError } }), undefined, "listTenders");
      expect(response.status).toBe(503);
      const body = JSON.stringify(await response.json());
      expect(body).toContain("SERVICE_UNAVAILABLE");
      expect(body).not.toMatch(/Mongo|127\.0\.0\.1|ECONN/);
    }
  });
  it("keeps other database failures as a generic 500", async () => {
    const response = errorResponse(new DatabaseOperationException({ details: { driverError: "MongoServerError", driverCode: 121 } }), undefined, "x");
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).toContain("INTERNAL_ERROR");
  });
});
