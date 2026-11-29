import type { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../../utils/mongoConnect";
import { requireAdmin } from "../../../../utils/adminAuth";
import { getTextChannels } from "../../../../utils/discordAdmin";

export const dynamic = "force-dynamic";

// The weekly "biggest climbers" post (monkemerits → weekly post). MechaMonke
// posts it (utils/weeklyClimbers.js there) from these settings.
//   GET                                       settings, channels, preview
//   PUT { enabled, channelId, weekday, hour }  save (weekday 0 = Sunday; UK time)
const ID = "weekly-climbers";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  res.setHeader("Cache-Control", "no-store");
  const db = (await getClient()).db();
  const col = db.collection<any>("community_posts");

  if (req.method === "GET") {
    const [doc, channels, climbers] = await Promise.all([
      col.findOne({ _id: ID }),
      getTextChannels().catch(() => []),
      db
        .collection("meritsmerits")
        .find({ rankChange7d: { $gt: 0 }, totalMonkes: { $gt: 0 } })
        .sort({ rankChange7d: -1, scoreChange7d: -1, _id: 1 })
        .limit(10)
        .project({ _id: 0, username: 1, rank: 1, rankChange7d: 1, scoreChange7d: 1, rankChangeSince: 1 })
        .toArray(),
    ]);
    return res.status(200).json({
      settings: {
        enabled: !!doc?.enabled,
        channelId: doc?.channelId ?? null,
        weekday: doc?.weekday ?? 1,
        hour: doc?.hour ?? 18,
        lastPostedAt: doc?.lastPostedAt ?? null,
        updatedAt: doc?.updatedAt ?? null,
        updatedBy: doc?.updatedBy ?? null,
      },
      channels,
      preview: climbers,
    });
  }

  if (req.method === "PUT") {
    const b = req.body ?? {};
    const enabled = !!b.enabled;
    const channelId = typeof b.channelId === "string" && /^\d{17,20}$/.test(b.channelId) ? b.channelId : null;
    const weekday = Number(b.weekday);
    const hour = Number(b.hour);
    if (enabled && !channelId) return res.status(400).json({ error: "Pick a channel for the post" });
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return res.status(400).json({ error: "Bad day" });
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) return res.status(400).json({ error: "Bad hour" });
    await col.updateOne(
      { _id: ID },
      { $set: { enabled, channelId, weekday, hour, updatedAt: new Date(), updatedBy: admin.name } },
      { upsert: true }
    );
    console.log(`Weekly climbers post ${enabled ? "on" : "off"} (by ${admin.name}, ${admin.discordId})`);
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: "Method Not Allowed" });
}
