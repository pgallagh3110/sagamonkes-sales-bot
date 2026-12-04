import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdmin } from "../../../../../utils/adminAuth";
import {
  advocateAudiences,
  approvedCommunity,
  bounceAudiences,
  collectorBands,
  discordAudiences,
  firstTimeBuyers,
  holderAdvocateAudience,
  studioAudiences,
  waitingStudio,
} from "../../../../../utils/crmAudiences";
import { loadBounceWeekly } from "../../../../../utils/bounceStats";
import { HOLDER_ROLE_ID_DEFAULT, loadAdvocatePosts, loadCommunity, loadDiscord, loadDiscordChannelChoices, loadDiscordHistory, loadHolders, loadSales } from "../../../../../utils/crmSources";
import { getClient } from "../../../../../utils/mongoConnect";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method Not Allowed" });
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  res.setHeader("Cache-Control", "no-store");

  const now = new Date();
  const since = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
  const client = await getClient();
  const bounce = await loadBounceWeekly();
  const [advocates, holders, sales, community, discord, discordHistory, discordChannelChoices] = await Promise.all([
    loadAdvocatePosts(),
    loadHolders(client),
    loadSales(client, since),
    loadCommunity(admin.discordId),
    loadDiscord(client),
    loadDiscordHistory(client),
    loadDiscordChannelChoices(client),
  ]);

  return res.status(200).json({
    ruleVersion: "crm-audiences-v1",
    audiences: [
      ...advocateAudiences({ posts: advocates.posts, holders, now }),
      holderAdvocateAudience({ posts: advocates.posts, holders, now }),
      firstTimeBuyers({ sales: sales.sales, missingBuyer: sales.missingBuyer, now }),
      ...collectorBands(holders, now),
      approvedCommunity(community.cases, now),
      ...bounceAudiences({ report: bounce.report, failed: bounce.state === "unavailable", now }),
      ...studioAudiences({ ...waitingStudio, now }),
      ...discordAudiences({
        enabled: discord.enabled,
        mode: discord.mode,
        current: discord.current,
        previous: discord.previous,
        now,
        waitingCoverage: discord.waitingCoverage,
        unavailableReason: discord.unavailableReason,
      }),
    ],
    discordMode: discord.mode,
    discordMessagesThisWeek: discord.messagesThisWeek,
    holderRoleId: discord.holderRoleId ?? HOLDER_ROLE_ID_DEFAULT,
    discordChannels: discord.channelIds,
    discordChannelChoices,
    discordHistory,
    bounce: { state: bounce.state, coverage: bounce.coverage, sessionsSince: bounce.report?.sessionsSince ?? null, funnel: bounce.funnel },
  });
}
