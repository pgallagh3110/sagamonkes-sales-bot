import type { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../../utils/mongoConnect";
import { requireAdmin } from "../../../../utils/adminAuth";

export const dynamic = "force-dynamic";

const STUCK_AFTER_MS = 5 * 60_000;

// Bot status for the dashboard: last run, recent posts, retries, stuck claims
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!(await requireAdmin(req, res))) return;

  const db = (await getClient()).db();
  const state = db.collection<any>("monke_state");
  const sales = db.collection("sales");
  const listings = db.collection("listings");

  const [lastRun, lock, recentSales, recentListings, pending, stuckSales, stuckListings] =
    await Promise.all([
      state.findOne({ _id: "saga-monke-last-run" }),
      state.findOne({ _id: "saga-monke-run-lock" }),
      sales
        .find({ signature: { $type: "string" } })
        .sort({ createdAt: -1 })
        .limit(10)
        .project({ _id: 0, signature: 1, tokenMint: 1, price: 1, marketplace: 1, blockTime: 1, status: 1, createdAt: 1 })
        .toArray(),
      listings
        .find({ signature: { $type: "string" } })
        .sort({ createdAt: -1 })
        .limit(10)
        .project({ _id: 0, signature: 1, nft_id: 1, "nft_details.name": 1, price: 1, marketplace: 1, blockTime: 1, status: 1, createdAt: 1 })
        .toArray(),
      db
        .collection("sales_pending")
        .find({ skipped: { $ne: true } })
        .sort({ createdAt: -1 })
        .limit(20)
        .project({ _id: 0, signature: 1, attempts: 1, createdAt: 1 })
        .toArray(),
      sales.countDocuments({ status: "claimed", createdAt: { $lt: new Date(Date.now() - STUCK_AFTER_MS) } }),
      listings.countDocuments({ status: "claimed", createdAt: { $lt: new Date(Date.now() - STUCK_AFTER_MS) } }),
    ]);

  return res.status(200).json({
    lastRun: lastRun
      ? { at: lastRun.at, ok: lastRun.ok, scanned: lastRun.scanned, posted: lastRun.posted, error: lastRun.error }
      : null,
    runningNow: !!lock && new Date(lock.expiresAt).getTime() > Date.now(),
    recentSales,
    recentListings,
    pendingImages: pending,
    stuck: { sales: stuckSales, listings: stuckListings },
  });
}
