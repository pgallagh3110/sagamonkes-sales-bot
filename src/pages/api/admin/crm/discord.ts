import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdmin } from "../../../../../utils/adminAuth";
import { cleanChannelIds, cleanDiscordMode, cleanDiscordRoleId } from "../../../../../utils/crmSources";
import { getClient } from "../../../../../utils/mongoConnect";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "PUT") return res.status(405).json({ error: "Method Not Allowed" });
  const mode = cleanDiscordMode(req.body?.mode);
  const channelIds = cleanChannelIds(req.body?.channelIds);
  const holderRoleId = cleanDiscordRoleId(req.body?.holderRoleId);
  if (!mode || !channelIds || !holderRoleId) return res.status(400).json({ error: "Choose a mode, holder role, and public channels" });
  await (await getClient()).db().collection("crm_settings").updateOne(
    { _id: "discord-channels" as never },
    { $set: { mode, holderRoleId, channelIds, updatedAt: new Date().toISOString(), updatedBy: admin.discordId } },
    { upsert: true },
  );
  return res.status(200).json({ mode, holderRoleId, channelIds });
}
