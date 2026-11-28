import type { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../../utils/mongoConnect";
import { requireAdmin } from "../../../../utils/adminAuth";
import { getSettings, rolesForAttributes } from "../../../../utils/botSettings";
import { downloadFirstImage } from "../../../../utils/media";
import { Sale, getAttributes, sendListingToDiscord } from "../activity";

export const maxDuration = 30; // seconds
export const dynamic = "force-dynamic";

// Re-sends the most recent posted listing to the listings channel as a
// clearly marked test, using the CURRENT trait-ping settings. Pings are
// suppressed, so nobody is notified; the post shows who would be pinged.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method Not Allowed" });

  const db = (await getClient()).db();
  const latest = await db
    .collection<any>("listings")
    .find({ signature: { $type: "string" }, status: "posted" })
    .sort({ createdAt: -1 })
    .limit(1)
    .next();
  if (!latest) return res.status(404).json({ error: "No posted listing yet to use for a test" });

  // Fresh asset data (image + traits) from Helius
  const rpc = await fetch(`https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "test", method: "getAsset", params: { id: latest.nft_id } }),
  });
  const asset = (await rpc.json())?.result;

  const image = await downloadFirstImage(
    [asset?.content?.links?.image, asset?.content?.files?.[0]?.uri, asset?.content?.files?.[0]?.cdn_uri],
    { attempts: 2, delayMs: 1_000, deadline: Date.now() + 15_000 }
  );
  if (!image) return res.status(502).json({ error: "Couldn't download the Monke's image, try again" });

  const settings = await getSettings(db);
  const attributes = getAttributes(asset, latest.nft_id);
  const roles = rolesForAttributes(attributes, settings.traitRoles);

  const listing: Sale = {
    kind: "listing",
    signature: latest.signature,
    assetId: latest.nft_id,
    buyer: "",
    seller: latest.seller_address,
    price: latest.price,
    marketplace: latest.marketplace ?? "Tensor",
    blockTime: latest.blockTime ?? Math.floor(Date.now() / 1000),
  };

  const sent = await sendListingToDiscord(
    listing,
    asset?.content?.metadata?.name ?? latest.nft_details?.name ?? "Saga Monke",
    attributes,
    roles,
    image,
    { test: true }
  );
  if (!sent) return res.status(500).json({ error: "Listings webhook (DISCORD_WEBHOOK_2) isn't set" });

  console.log(`Test listing post sent by ${admin.name} (${admin.discordId})`);
  return res.status(200).json({ ok: true, monke: listing.assetId, wouldPing: roles.length });
}
