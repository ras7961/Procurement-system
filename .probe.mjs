import { MongoClient } from "mongodb";
const c = new MongoClient("mongodb://127.0.0.1:27017");
await c.connect();
const db = c.db("procurement_demo");
const recips = await db.collection("notifications").distinct("recipientUserId", { type: "account.login" });
for (const uid of recips) {
  const total = await db.collection("notifications").countDocuments({ recipientUserId: uid });
  const newer = await db.collection("notifications").countDocuments({ recipientUserId: uid, createdAt: { $gt: new Date("2026-12-14T14:08:40.397Z") } });
  const bad = await db.collection("notifications").countDocuments({ recipientUserId: uid, type: "account.login" });
  const user = await db.collection("users").findOne({ _id: uid }, { projection: { email: 1 } });
  console.log(uid, user?.email, "total", total, "bad", bad, "newerThanNewestBad", newer);
}
await c.close();
