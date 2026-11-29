// Post a sale the live bot missed (e.g. its transaction was read before the
// bot knew how to recognise it) to the sales channel, and save it the same
// way the bot does. Reads and parses the transaction with the bot's own code.
// A sale that's already saved is not posted again.
//
//   npx tsx --env-file=.env.local scripts/postSale.ts <signature> [<signature> ...]           # preview
//   npx tsx --env-file=.env.local scripts/postSale.ts <signature> [<signature> ...] --post    # post + save
//   (a signature can be shortened to its first 8+ characters)
//
// Posts to SALES_POST_WEBHOOK: the live sales channel's webhook (the
// DISCORD_WEBHOOK set in Vercel). Add it to .env.local; the DISCORD_WEBHOOK
// in .env.local is for testing. The script checks with Discord which server
// the webhook belongs to and refuses to post unless it's DISCORD_GUILD_ID.

import { MongoClient } from "mongodb";
import { SAGA_MONKE_TREE, parseTransactions, rpc, sendToDiscord, toEvent } from "../src/pages/api/activity";
import { downloadFirstImage } from "../utils/media";

const post = process.argv.includes("--post");
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));

// Signatures can be shortened to their first characters (8+), which are
// looked up among the Saga Monke tree's last 1000 transactions
async function resolveSignatures(): Promise<string[]> {
  let recent: string[] | undefined;
  const out: string[] = [];
  for (const arg of args) {
    if (arg.length >= 80) { out.push(arg); continue; }
    if (arg.length < 8) throw new Error(`"${arg}": give at least the first 8 characters`);
    recent ??= (await rpc("getSignaturesForAddress", [SAGA_MONKE_TREE, { limit: 1000 }])).map((s: any) => s.signature);
    const matches = recent!.filter((s) => s.startsWith(arg));
    if (matches.length !== 1) throw new Error(`"${arg}" matches ${matches.length} recent transactions`);
    out.push(matches[0]);
  }
  return out;
}

// Make sure posts go to the live server's sales channel, never a test server
async function useLiveWebhook() {
  const webhook = process.env.SALES_POST_WEBHOOK?.trim();
  if (!webhook) throw new Error("Set SALES_POST_WEBHOOK in .env.local to the live sales channel's webhook (Vercel's DISCORD_WEBHOOK)");
  const guild = process.env.DISCORD_GUILD_ID?.match(/\d{15,}/)?.[0];
  if (!guild) throw new Error("DISCORD_GUILD_ID is not set");
  const info = await (await fetch(webhook)).json();
  if (info?.guild_id !== guild) {
    throw new Error(`SALES_POST_WEBHOOK posts to server ${info?.guild_id ?? "(unknown)"}, not the Saga Monkes server ${guild}; not posting`);
  }
  console.log(`Posting with webhook "${info.name}" to channel ${info.channel_id} in server ${guild}`);
  process.env.DISCORD_WEBHOOK = webhook; // what sendToDiscord posts to
}

async function main() {
  if (!args.length) throw new Error("Give at least one transaction signature");
  if (post) await useLiveWebhook();
  const signatures = await resolveSignatures();
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set");
  const client = await new MongoClient(uri).connect();
  const sales = client.db().collection("sales");

  const parsed = await parseTransactions(signatures);
  for (const signature of signatures) {
    const sale = toEvent(parsed.get(signature));
    if (sale?.kind !== "sale") {
      console.log(`${signature}: not a Saga Monke sale; skipped`);
      continue;
    }
    // A "backfilled" record was saved but never posted, so it can still be
    // posted. So can a "claimed" one left behind by a run that was stopped
    // mid-post (the control panel's checks say whether it reached Discord).
    const saved = await sales.findOne({ signature });
    const stuckClaim = saved?.status === "claimed" && Date.now() - new Date(saved.createdAt).getTime() > 10 * 60_000;
    if (saved && saved.status !== "backfilled" && !stuckClaim) {
      console.log(`${signature}: already posted (status ${saved.status}); not posting again`);
      continue;
    }

    const asset = await rpc("getAsset", { id: sale.assetId });
    const name: string = asset?.content?.metadata?.name ?? "";
    const monkeNumber = name.match(/#\s*(\d+)/)?.[1] ?? "?";
    const imageUrl: string | undefined = asset?.content?.links?.image ?? asset?.content?.files?.[0]?.uri;
    console.log(
      `${signature}: Monke #${monkeNumber} sold for ${sale.price} SOL on ${sale.marketplace} at ` +
        `${new Date(sale.blockTime * 1000).toISOString()}${post ? "" : " (preview; pass --post to post)"}`
    );
    if (!post) continue;

    const image = await downloadFirstImage(
      [asset?.content?.links?.image, asset?.content?.files?.[0]?.uri, asset?.content?.files?.[0]?.cdn_uri],
      { attempts: 3 }
    );
    if (!image) throw new Error(`Could not download the image for Monke #${monkeNumber}`);

    // Claim first, like the bot, so it can't double-post: a backfilled record
    // is claimed by switching its status, a new one by the unique insert
    if (stuckClaim) {
      console.log("  taking over a claim a stopped run left behind");
    } else if (saved) {
      const claimed = await sales.updateOne(
        { signature, status: "backfilled" },
        { $set: { status: "claimed", image: imageUrl ?? image.sourceUrl } }
      );
      if (!claimed.modifiedCount) throw new Error(`${signature} was claimed by someone else meanwhile`);
    } else await sales.insertOne({
      signature: sale.signature,
      tokenMint: sale.assetId,
      collection: process.env.COLLECTION ?? "sagamonkes",
      blockTime: sale.blockTime,
      buyer: sale.buyer,
      seller: sale.seller,
      price: sale.price,
      image: imageUrl ?? image.sourceUrl,
      marketplace: sale.marketplace,
      status: "claimed",
      createdAt: new Date(),
    });
    try {
      if (!(await sendToDiscord(sale, monkeNumber, image))) throw new Error("DISCORD_WEBHOOK is not set");
    } catch (err) {
      // Undo the claim so it can be tried again
      if (stuckClaim) { /* leave the old claim as it was */ }
      else if (saved) await sales.updateOne({ signature, status: "claimed" }, { $set: { status: "backfilled" } });
      else await sales.deleteOne({ signature: sale.signature, status: "claimed" });
      throw err;
    }
    await sales.updateOne({ signature: sale.signature }, { $set: { status: "posted", postedAt: new Date() } });
    console.log("  posted");
  }
  await client.close();
}

main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
