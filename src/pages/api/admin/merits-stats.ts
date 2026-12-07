import type { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../../utils/mongoConnect";
import { requireAdmin } from "../../../../utils/adminAuth";

export const dynamic = "force-dynamic";

// MonkeMerits community stats (monkemerits → community).
//   GET   the summary merits-back saves after every update (merits_stats
//         "current") and the daily ones for the last 90 days, oldest first.
// The same summary the website's /stats page and Mecha Monke show, read
// straight from the database: nothing is worked out here.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") return res.status(405).json({ error: "GET only" });
  const col = (await getClient()).db().collection<any>("merits_stats");
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  const [current, days] = await Promise.all([
    col.findOne({ _id: "current" }),
    col.find({ _id: { $gte: `day:${since}`, $lt: "day;" } }).sort({ _id: 1 }).toArray(),
  ]);
  return res.status(200).json({
    current,
    history: days.map((d) => ({
      day: d.day,
      rulesVersion: d.rulesVersion,
      holders: d.holders,
      earners: d.earners,
      medianScore: d.score?.median ?? 0,
      meanScore: d.score?.mean ?? 0,
      categories: (d.categories ?? []).map((c: any) => ({ key: c.key, pct: c.pct, holders: c.holders })),
      coverage: d.coverage ?? null,
    })),
  });
}
