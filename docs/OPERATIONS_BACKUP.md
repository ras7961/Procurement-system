# Backup and restore (SRS: Reliability)

## What is backed up
The application database named by `MONGODB_DB_NAME`: every collection and every index. Uploaded document files are stored outside MongoDB (the directory set for document storage) and must be copied separately.

## Built-in tool (Node.js only)
```
npm run backup:db
```
Writes `backups/<db>-<timestamp>/` (git-ignored, owner-only permissions): one `.jsonl` file per collection (types preserved), `indexes.json`, and `manifest.json` with document counts and SHA-256 checksums. It only reads the database. The backup contains real data: store it encrypted and private.

Restore into an **empty, separate** database:
```
MONGODB_RESTORE_URI=<target server> MONGODB_RESTORE_DB_NAME=<empty target db> \
  npm run backup:restore -- backups/<folder> --confirm-restore=<target db name>
```
It refuses when: the target is the live database, the confirmation flag is missing or differs, the target already holds data, or a file does not match its checksum. After a restore, point `MONGODB_URI`/`MONGODB_DB_NAME` at the restored database (or copy it back with the same tool) and restart the app.

## For production size or point-in-time recovery
Use `mongodump` / `mongorestore` (MongoDB Database Tools), or your provider's snapshots (Atlas continuous backup). The built-in tool is for small and medium databases and for proving a restore.

## Suggested routine
1. Nightly `npm run backup:db` from a scheduled job; copy the folder and the document storage directory to separate storage; keep 7 daily and 4 weekly copies.
2. Once a month, restore the latest backup into a scratch database and compare counts (the restore command prints them; checksums are verified automatically).
3. Never test restores against the live database.

## What was verified
A real-MongoDB test (`tests/integration/database-backup-realmongo.test.ts`) exports, restores into an empty database, compares documents, types and indexes, refuses a non-empty target and refuses an edited backup. The command-line tool was also run on the seeded demo database (23 collections, 282 documents restored with matching counts). A scheduled job and off-site copy are your deployment's responsibility and are not set up here.
