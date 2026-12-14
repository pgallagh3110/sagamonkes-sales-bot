import type { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../../utils/mongoConnect";
import { requireAdmin } from "../../../../utils/adminAuth";
import { checkDanceSettings, danceSiteUrl, fetchDanceCatalog, getDanceSettings, saveDanceSettings } from "../../../../utils/danceSettings";

export const dynamic = "force-dynamic";

// MonkeDance (Control → monkedance → dance).
//   GET   the settings, plus the site's own list of options to choose from
//   PUT   save { seasons, hidden, ticker }; the site picks it up within a minute
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  res.setHeader("Cache-Control", "no-store");
  const db = (await getClient()).db();

  if (req.method === "GET") {
    const [settings, catalog] = await Promise.all([
      getDanceSettings(db),
      fetchDanceCatalog().then((c) => ({ c, error: null as string | null })).catch((e) => ({ c: null, error: String(e?.message ?? e) })),
    ]);
    return res.status(200).json({ settings, catalog: catalog.c, catalogError: catalog.error, site: danceSiteUrl() });
  }

  if (req.method !== "PUT") return res.status(405).json({ error: "Method Not Allowed" });
  const { settings, errors } = checkDanceSettings(req.body);
  if (!settings) return res.status(400).json({ error: errors.join("; ") });
  await saveDanceSettings(db, settings, admin.name);
  const on = Object.entries(settings.seasons).filter(([, c]) => c.on).map(([id]) => id);
  console.log(`MonkeDance settings saved by ${admin.name} (${admin.discordId}): seasons on: ${on.join(", ") || "none"}`);
  return res.status(200).json({ settings: await getDanceSettings(db) });
}
