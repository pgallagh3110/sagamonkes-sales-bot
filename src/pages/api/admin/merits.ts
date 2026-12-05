import type { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../../utils/mongoConnect";
import { requireAdmin } from "../../../../utils/adminAuth";

export const dynamic = "force-dynamic";

// MonkeMerits updates (monkemerits → updates tab).
//   GET                   the update job's status (merits_status, written by
//                         merits-back) and leaderboard totals
//   POST { job }          start "all" (full update), "leaderboard" (just
//                         recalculate scores) or "full-check" (a full update
//                         that asks Matrica about every Seeker wallet, before
//                         an airdrop) on merits-back. Needs MERITS_BACK_URL
//                         and MERITS_UPDATE_SECRET.
const JOBS: Record<string, string> = {
  all: "/update/all",
  leaderboard: "/update/leaderboard",
  "full-check": "/update/full-check",
  "seeker-snapshot": "/update/seeker-snapshot",
};

const backUrl = () => (process.env.MERITS_BACK_URL ?? "").trim().replace(/\/$/, "");
const secret = () => (process.env.MERITS_UPDATE_SECRET ?? "").trim();

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  res.setHeader("Cache-Control", "no-store");
  const db = (await getClient()).db();
  const canRun = !!backUrl() && !!secret();

  if (req.method === "GET") {
    const merits = db.collection("meritsmerits");
    const seekers = db.collection("meritsseekers");
    const syncs = db.collection("merits_sync");
    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    const [status, holders, scored, linked, verified, top, seekerCount, seekersLinked, syncsLastWeek, syncsWaiting] = await Promise.all([
      db.collection<any>("merits_status").findOne({ _id: "update-job" }),
      merits.countDocuments({ totalMonkes: { $gt: 0 } }),
      merits.estimatedDocumentCount(),
      merits.countDocuments({ discordId: { $nin: [null, ""] } }),
      merits.countDocuments({ discordVerified: true }),
      merits.find({}).sort({ finalScore: -1, _id: 1 }).limit(1).project({ _id: 0, username: 1, finalScore: 1 }).next(),
      seekers.estimatedDocumentCount(),
      seekers.countDocuments({ matricaId: { $nin: [null, ""] } }),
      // Members' "Sync my merits" (website profile): done this week, and not yet counted by an update
      syncs.countDocuments({ syncedAt: { $gt: weekAgo } }),
      syncs.countDocuments({ syncedAt: { $gt: weekAgo }, $expr: { $or: [{ $eq: ["$appliedAt", null] }, { $lt: ["$appliedAt", "$syncedAt"] }] } }),
    ]);
    const last = status?.last ?? null;
    return res.status(200).json({
      running: status?.running ?? null,
      last: last && { job: last.job, startedAt: last.startedAt, finishedAt: last.finishedAt, ok: last.ok, failed: last.result?.failed ?? [], error: last.error ?? null },
      scoresUpdatedAt: status?.scoresUpdatedAt ?? (last?.ok && ["all", "leaderboard"].includes(last.job) ? last.finishedAt : null),
      totals: { records: scored, holders, discordLinked: linked, discordVerified: verified, topScore: top?.finalScore ?? 0, topUser: top?.username ?? null, seekers: seekerCount, seekersLinked },
      // When every Seeker wallet was last asked about (a full check that published)
      lastFullCheck: status?.lastFullCheck ?? null,
      syncs: { lastWeek: syncsLastWeek, waiting: syncsWaiting },
      canRun,
    });
  }

  if (req.method === "POST") {
    const path = JOBS[String(req.body?.job)];
    if (!path) return res.status(400).json({ error: "Unknown job" });
    if (!canRun) return res.status(503).json({ error: "Set MERITS_BACK_URL and MERITS_UPDATE_SECRET in the sales bot's Vercel settings first" });

    let r: Response;
    try {
      r = await fetch(`${backUrl()}${path}`, { method: "POST", headers: { "x-update-secret": secret() }, signal: AbortSignal.timeout(10_000) });
    } catch (err: any) {
      return res.status(502).json({ error: `Couldn't reach merits-back: ${err.message}` });
    }
    const body = await r.json().catch(() => ({}));
    if (r.status === 409) return res.status(409).json({ error: "An update is already running" });
    if (r.status === 401 || r.status === 403) return res.status(502).json({ error: "merits-back refused the secret: check MERITS_UPDATE_SECRET matches its UPDATE_SECRET" });
    if (!r.ok) return res.status(502).json({ error: body.error ?? `merits-back answered ${r.status}` });
    console.log(`MonkeMerits ${req.body.job} update started by ${admin.name} (${admin.discordId})`);
    return res.status(202).json({ started: true, startedAt: body.startedAt ?? new Date().toISOString() });
  }

  return res.status(405).json({ error: "Method Not Allowed" });
}
