/**
 * Stage 14 — backup and restore of the application database (see docs/OPERATIONS_BACKUP.md).
 *
 *   npm run backup:db                         read-only export of MONGODB_DB_NAME into backups/<name>-<timestamp>/
 *   npm run backup:restore -- <backup dir> --confirm-restore=<target db name>
 *                                             restore into the EMPTY database named by MONGODB_RESTORE_URI / MONGODB_RESTORE_DB_NAME
 *
 * A backup never changes the source. A restore never targets the source database, needs the exact confirmation flag, refuses a database
 * that already holds data, and verifies checksums first. Connection strings and credentials are never printed.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { createContainer } from "@/infrastructure/container";
import { exportDatabase, importDatabase } from "@/infrastructure/database/DatabaseBackup";

for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

const args = process.argv.slice(2);
const restoring = args[0] === "restore";
const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const quiet = { LOG_LEVEL: "error", JWT_SECRET: "backup-tool-never-signs-anything-0123456789" };

try {
  if (!restoring) {
    const uri = process.env.MONGODB_URI;
    const dbName = process.env.MONGODB_DB_NAME;
    if (!uri || !dbName) fail("Backup refused: MONGODB_URI and MONGODB_DB_NAME must be set.");
    const container = createContainer({ NODE_ENV: "development", MONGODB_URI: uri!, MONGODB_DB_NAME: dbName!, ...quiet });
    const target = path.join(process.env.BACKUP_DIR ?? "backups", `${dbName}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    const manifest = await exportDatabase(await container.mongoDB.getDatabase(), target);
    await container.mongoDB.closeConnection();
    const documents = Object.values(manifest.collections).reduce((sum, c) => sum + c.documents, 0);
    console.log(`Backup written to ${target}: ${Object.keys(manifest.collections).length} collections, ${documents} documents. Keep it private: it contains real data.`);
  } else {
    const directory = args[1];
    const uri = process.env.MONGODB_RESTORE_URI;
    const dbName = process.env.MONGODB_RESTORE_DB_NAME;
    if (!directory || directory.startsWith("--")) fail("Restore refused: give the backup directory as the first argument.");
    if (!uri || !dbName) fail("Restore refused: MONGODB_RESTORE_URI and MONGODB_RESTORE_DB_NAME must be set (the restore never falls back to MONGODB_URI).");
    if (uri === process.env.MONGODB_URI && dbName === process.env.MONGODB_DB_NAME) fail("Restore refused: the target is the live application database. Restore into a separate, empty database.");
    if (!args.includes(`--confirm-restore=${dbName}`)) fail(`Restore refused: add --confirm-restore=${dbName} to confirm the target database. Nothing was changed.`);
    const container = createContainer({ NODE_ENV: "development", MONGODB_URI: uri!, MONGODB_DB_NAME: dbName!, ...quiet });
    const result = await importDatabase(await container.mongoDB.getDatabase(), path.resolve(directory!));
    await container.mongoDB.closeConnection();
    console.log(`Restore finished into "${dbName}": ${result.collections} collections, ${result.documents} documents. Checksums matched.`);
  }
  process.exit(0);
} catch (error) {
  console.error(`${restoring ? "Restore" : "Backup"} failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
}
