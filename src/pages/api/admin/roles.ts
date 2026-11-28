import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdmin } from "../../../../utils/adminAuth";
import { getGuildRoles } from "../../../../utils/discordAdmin";

export const dynamic = "force-dynamic";

// The server's roles, for the trait-ping dropdowns
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!(await requireAdmin(req, res))) return;
  try {
    return res.status(200).json({ roles: await getGuildRoles() });
  } catch (err) {
    console.error("Failed to load Discord roles:", err);
    return res.status(502).json({ error: "Couldn't load roles from Discord" });
  }
}
