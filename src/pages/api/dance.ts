import type { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../utils/mongoConnect";
import { getDanceSettings, publicDanceSettings } from "../../../utils/danceSettings";

export const dynamic = "force-dynamic";

// Public, read-only: what MonkeDance shows (Christmas, hidden options, ticker).
// Read by the static site from any origin; cached for a minute at the edge.
// Nothing here is secret: it's what the public page displays.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).json({ error: "Method Not Allowed" });
  try {
    const db = (await getClient()).db();
    const s = await getDanceSettings(db);
    res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
    return res.status(200).json(publicDanceSettings(s));
  } catch (err: any) {
    console.error("dance settings:", err?.message);
    res.setHeader("Cache-Control", "no-store");
    return res.status(503).json({ error: "settings unavailable" });
  }
}
