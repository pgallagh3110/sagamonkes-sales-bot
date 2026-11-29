import type { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../../utils/mongoConnect";
import { requireAdmin } from "../../../../utils/adminAuth";
import { getTextChannels } from "../../../../utils/discordAdmin";
import { getAlertSettings, lastResult, runChecks, saveAlertSettings, sendAlerts, sendTestAlert } from "../../../../utils/watchdog";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// The overview tab.
//   GET                                    last check results, alert settings, channels
//   POST { action: "run" }                 check now (and send any alerts)
//   POST { action: "test", channelId }     send a test alert
//   PUT  { enabled, channelId }            save alert settings
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  res.setHeader("Cache-Control", "no-store");
  const db = (await getClient()).db();
  const body = req.body ?? {};
  const channelId = typeof body.channelId === "string" && /^\d{17,20}$/.test(body.channelId) ? body.channelId : null;

  if (req.method === "GET") {
    const [result, alerts, channels] = await Promise.all([lastResult(db), getAlertSettings(db), getTextChannels().catch(() => [])]);
    return res.status(200).json({ result, alerts, channels, scheduled: !!process.env.WATCHDOG_SECRET });
  }

  if (req.method === "POST" && body.action === "run") {
    const result = await runChecks(db);
    await sendAlerts(db, result);
    return res.status(200).json({ result });
  }

  if (req.method === "POST" && body.action === "test") {
    if (!channelId) return res.status(400).json({ error: "Pick a channel first" });
    try {
      await sendTestAlert(channelId, admin.name);
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }
    return res.status(200).json({ ok: true });
  }

  if (req.method === "PUT") {
    const enabled = !!body.enabled;
    if (enabled && !channelId) return res.status(400).json({ error: "Pick a channel for the alerts" });
    await saveAlertSettings(db, { enabled, channelId }, admin.name);
    console.log(`Alert settings saved by ${admin.name} (${admin.discordId}): ${enabled ? `on, channel ${channelId}` : "off"}`);
    return res.status(200).json({ alerts: await getAlertSettings(db) });
  }

  return res.status(405).json({ error: "Method Not Allowed" });
}
