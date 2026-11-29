// One-off: fill in Saga Monke sales that happened while the bot wasn't
// saving them (e.g. Jun–Nov 2026, after Magic Eden dropped cNFTs).
//
// Reads the Saga Monke tree's history from the chain with the same parsing
// as /api/activity and saves sales to the `sales` collection with
// status "backfilled". Nothing is posted to Discord or Telegram. Sales that
// are already saved are skipped (unique signature index), so it's safe to
// run more than once.
//
//   npx tsx --env-file=.env.local scripts/backfillSales.ts            # preview only
//   npx tsx --env-file=.env.local scripts/backfillSales.ts --write    # save
//   ... --since 2026-06-12   (default: the newest sale already saved)

import { MongoClient } from "mongodb";
import { SAGA_MONKE_TREE, parseTransactions, rpc, toEvent } from "../src/pages/api/activity";

const write = process.argv.includes("--write");
const sinceArg = process.argv[process.argv.indexOf("--since") + 1];

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set");
  const client = await new MongoClient(uri).connect();
  const sales = client.db().collection("sales");

  const newest = await sales.find({ collection: process.env.COLLECTION ?? "sagamonkes" }).sort({ blockTime: -1 }).limit(1).next();
  const since = process.argv.includes("--since")
    ? Math.floor(new Date(sinceArg).getTime() / 1000)
    : Number(newest?.blockTime ?? 0);
  if (!since) throw new Error("No start time: pass --since YYYY-MM-DD");
  console.log(`Looking for sales since ${new Date(since * 1000).toISOString()}${write ? "" : " (preview, nothing saved)"}`);

  // Newest first, back to `since`
  const sigs: string[] = [];
  let before: string | undefined;
  for (;;) {
    const batch: any[] = await rpc("getSignaturesForAddress", [SAGA_MONKE_TREE, { limit: 1000, ...(before ? { before } : {}) }]);
    if (!batch.length) break;
    for (const s of batch) if (!s.err && (s.blockTime ?? 0) >= since) sigs.push(s.signature);
    if ((batch[batch.length - 1].blockTime ?? 0) < since || batch.length < 1000) break;
    before = batch[batch.length - 1].signature;
  }
  console.log(`${sigs.length} tree transactions to check`);

  const parsed = await parseTransactions(sigs);
  const found = [...parsed.values()].map(toEvent).filter((e) => e?.kind === "sale");
  console.log(`${found.length} sales found`);

  let saved = 0, existing = 0;
  for (const s of found) {
    if (!s) continue;
    if (!write) {
      // Preview: list the ones not saved yet
      if (!(await sales.findOne({ signature: s.signature }))) {
        console.log(`  new: ${new Date(s.blockTime * 1000).toISOString()}  ${s.price} SOL  ${s.marketplace}  ${s.signature}`);
      } else existing++;
      continue;
    }
    // Name and image, like the live bot stores (only fetched when saving)
    const asset = write ? await rpc("getAsset", { id: s.assetId }).catch(() => null) : null;
    const record = {
      name: asset?.content?.metadata?.name,
      image: asset?.content?.links?.image ?? asset?.content?.files?.[0]?.uri,
      signature: s.signature,
      tokenMint: s.assetId,
      collection: process.env.COLLECTION ?? "sagamonkes",
      blockTime: s.blockTime,
      buyer: s.buyer,
      seller: s.seller,
      price: s.price,
      marketplace: s.marketplace,
      status: "backfilled",
      // Dated to the sale itself, so the daily top-sales post (which picks
      // sales by createdAt in the last 24h) never picks these up
      createdAt: new Date(s.blockTime * 1000),
      backfilledAt: new Date(),
    };
    if (!write) continue;
    try {
      await sales.insertOne(record);
      saved++;
    } catch (err: any) {
      if (err?.code === 11000) existing++;
      else throw err;
    }
  }

  const total = found.reduce((sum, s) => sum + (s?.price ?? 0), 0);
  console.log(`Volume: ${total.toFixed(2)} SOL`);
  console.log(write ? `Saved ${saved}, already had ${existing}` : `${found.length - existing} not saved yet, ${existing} already saved`);
  await client.close();
}

main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
