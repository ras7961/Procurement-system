import { createContainer } from "@/infrastructure/container";
const c = createContainer({ NODE_ENV: "development", MONGODB_URI: "mongodb://127.0.0.1:27017", MONGODB_DB_NAME: "procurement_demo", LOG_LEVEL: "error" });
try {
  const page = await c.notificationRepository.findPageForUser("cd083230-4f5d-4678-b1c9-d88802e6e607", { limit: 20 });
  console.log("page ok", page.items.length, page.nextCursor);
} catch (e) {
  console.log("page error", (e as Error).name, (e as Error).message, JSON.stringify((e as { details?: unknown }).details));
}
await c.mongoDB.closeConnection();
