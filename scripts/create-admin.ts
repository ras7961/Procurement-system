import { existsSync } from "node:fs";
import { createContainer } from "@/infrastructure/container";
import { MongoRoleRepository } from "@/repositories/MongoRoleRepository";
import { SeedRolesUseCase } from "@/usecases/authorization/SeedRolesUseCase";
import { provisionAccount } from "@/usecases/authentication/provisionAccount";

for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

const email = process.env.ADMIN_EMAIL?.trim() ?? "";
const fullName = process.env.ADMIN_FULL_NAME?.trim() ?? "";
const password = process.env.ADMIN_PASSWORD ?? "";
if (!email || !fullName || !password) {
  console.error(
    "Set ADMIN_EMAIL, ADMIN_FULL_NAME and ADMIN_PASSWORD, then run again.",
  );
  process.exit(1);
}
if (/^procurement_demo/i.test(process.env.MONGODB_DB_NAME ?? "")) {
  console.error(
    "This is a demo database name; use the demo commands for demo data.",
  );
  process.exit(1);
}

const container = createContainer();
let exitCode = 0;
try {
  const roles = new MongoRoleRepository(container.mongoDB);
  await roles.ensureIndexes();
  await new SeedRolesUseCase(roles).execute();
  const adminRole = await roles.findByName("Administrator");
  if (adminRole === null) throw new Error("the Administrator role is missing");
  const existing = (await container.userRepository.findAll()).filter(
    (u) => u.roleId === adminRole.roleId,
  );
  if (existing.length > 0) {
    console.error(
      "An Administrator account already exists. Nothing was changed.",
    );
    exitCode = 1;
  } else {
    const admin = await provisionAccount(
      container.userRepository,
      container.passwordService,
      { fullName, email, password, role: adminRole, status: "Active" },
    );
    console.log("Administrator created.");
    console.log(`User id: ${admin.userId}`);
  }
} catch (error) {
  const name = error instanceof Error ? error.name : "UnknownError";
  const issues = (error as { issues?: unknown }).issues;
  console.error(
    `Could not create the Administrator (${name}).${Array.isArray(issues) ? " " + issues.join("; ") : ""}`,
  );
  exitCode = 1;
} finally {
  await container.mongoDB.closeConnection().catch(() => undefined);
}
process.exit(exitCode);
