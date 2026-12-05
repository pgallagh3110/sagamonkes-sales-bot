import type { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../../utils/mongoConnect";
import { requireAdmin } from "../../../../utils/adminAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // a preview scores every holder (about 10s)

// MonkeMerits points table (monkemerits → points).
//   GET                                     the table in force and earlier versions
//   POST { action: "preview", rules }       who'd go up or down (nothing saved)
//   POST { action: "publish", rules, baseVersion, note }
//                                           save it as the next version; scores
//                                           are recalculated straight away
// Preview and publish go through merits-back (MERITS_BACK_URL and
// MERITS_UPDATE_SECRET), which owns the table and the scoring.
const backUrl = () => (process.env.MERITS_BACK_URL ?? "").trim().replace(/\/$/, "");
const secret = () => (process.env.MERITS_UPDATE_SECRET ?? "").trim();

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  res.setHeader("Cache-Control", "no-store");
  const canPublish = !!backUrl() && !!secret();

  if (req.method === "GET") {
    const db = (await getClient()).db();
    const [table, history] = await Promise.all([
      db.collection<any>("merits_rules").findOne({ _id: "current" }),
      db.collection<any>("merits_rules_history").find({}).sort({ version: -1 }).limit(20).toArray(),
    ]);
    const version = (d: any) => d && { version: d.version, rules: d.rules, updatedAt: d.updatedAt ?? null, updatedBy: d.updatedBy ?? null, note: d.note ?? "", replacedAt: d.replacedAt ?? null, replacedBy: d.replacedBy ?? null };
    return res.status(200).json({ table: version(table), history: history.map(version), canPublish });
  }

  if (req.method === "POST") {
    const { action, rules, baseVersion, note } = req.body ?? {};
    if (!Array.isArray(rules)) return res.status(400).json({ error: "No rules sent" });
    if (action !== "preview" && action !== "publish") return res.status(400).json({ error: "Unknown action" });
    if (!canPublish) return res.status(503).json({ error: "Set MERITS_BACK_URL and MERITS_UPDATE_SECRET in the sales bot's Vercel settings first" });

    const body = action === "preview" ? { rules } : { rules, baseVersion, note: String(note ?? "").slice(0, 300), by: admin.name };
    let r: Response;
    try {
      r = await fetch(`${backUrl()}/rules/${action}`, {
        method: "POST",
        headers: { "x-update-secret": secret(), "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(50_000),
      });
    } catch (err: any) {
      return res.status(502).json({ error: `Couldn't reach merits-back: ${err.message}` });
    }
    const out = await r.json().catch(() => ({}));
    if (r.status === 401 || r.status === 403) return res.status(502).json({ error: "merits-back refused the secret: check MERITS_UPDATE_SECRET matches its UPDATE_SECRET" });
    if (r.status === 404) return res.status(502).json({ error: "merits-back doesn't know /rules yet: redeploy it in Coolify" });
    // Refused tables (400) and conflicts (409) come back with the reasons
    if (r.status === 400 || r.status === 409) return res.status(r.status).json({ error: (out.problems ?? []).join(" · ") || "Refused", problems: out.problems ?? [] });
    if (!r.ok) return res.status(502).json({ error: out.error ?? `merits-back answered ${r.status}` });
    if (action === "publish" && !out.unchanged) console.log(`MonkeMerits points table v${out.version} published by ${admin.name} (${admin.discordId})`);
    return res.status(200).json(out);
  }

  return res.status(405).json({ error: "Method Not Allowed" });
}
