import crypto from "crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../utils/mongoConnect";
import { runChecks, sendAlerts } from "../../../utils/watchdog";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// Runs the health checks and posts alerts. Called every 10 minutes by
// MechaMonke (header x-watchdog-secret: WATCHDOG_SECRET), or by a Vercel
// cron (Authorization: Bearer CRON_SECRET).
const same = (a: string, b: string) =>
  crypto.timingSafeEqual(crypto.createHash("sha256").update(a).digest(), crypto.createHash("sha256").update(b).digest());

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const secrets = [process.env.WATCHDOG_SECRET, process.env.CRON_SECRET].map((s) => s?.trim()).filter((s): s is string => !!s && s.length >= 16);
  if (!secrets.length) return res.status(503).json({ error: "WATCHDOG_SECRET is not set" });

  const header = req.headers["x-watchdog-secret"];
  const bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  const presented = (typeof header === "string" ? header : "") || bearer;
  if (!presented || !secrets.some((s) => same(s, presented))) return res.status(401).json({ error: "Unauthorized" });

  const db = (await getClient()).db();
  const result = await runChecks(db);
  const sent = await sendAlerts(db, result);
  const problems = result.checks.filter((c) => c.level === "bad").map((c) => c.id);
  return res.status(200).json({ checkedAt: result.checkedAt, problems, alertsSent: sent });
}
