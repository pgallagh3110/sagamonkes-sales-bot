// Post a sale the live bot missed (e.g. its transaction was read before the
// bot knew how to recognise it) to the sales channel, and save it the same
// way the bot does. Reads and parses the transaction with the bot's own code.
// A sale that's already saved is not posted again.
//
//   npx tsx --env-file=.env.local scripts/postSale.ts <signature> [<signature> ...]           # preview
//   npx tsx --env-file=.env.local scripts/postSale.ts <signature> [<signature> ...] --post    # post + save

import { MongoClient } from "mongodb";
import { parseTransactions, rpc, sendToDiscord, toEvent } from "../src/pages/api/activity";
import { downloadFirstImage } from "../utils/media";

const post = process.argv.includes("--post");
const signatures = process.argv.slice(2).filter((a) => !a.startsWith("--"));

async function main() {
  if (!signatures.length) throw new Error("Give at least one transaction signature");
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
    // A "backfilled" record was saved but never posted, so it can still be posted
    const saved = await sales.findOne({ signature });
    if (saved && saved.status !== "backfilled") {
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
    if (saved) {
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
      if (saved) await sales.updateOne({ signature, status: "claimed" }, { $set: { status: "backfilled" } });
      else await sales.deleteOne({ signature: sale.signature, status: "claimed" });
      throw err;
    }
    await sales.updateOne({ signature: sale.signature }, { $set: { status: "posted", postedAt: new Date() } });
    console.log("  posted");
  }
  await client.close();
}

main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
