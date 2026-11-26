import { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../utils/mongoConnect";
import { ImageFile, downloadFirstImage, postDiscordWithImage } from "../../../utils/media";
import metadata from "../../../utils/metadata.json";
import traitData from "../../../utils/traits";

// Saga Monke sales, read straight from the chain via Helius.
//
// Saga Monkes are compressed NFTs: every one lives in a single Merkle tree,
// and every sale on any marketplace updates that tree. So instead of relying
// on a marketplace API (Magic Eden dropped cNFTs), we watch the tree.
//
// Each run catches up from the last signature it processed (stored in
// MongoDB), so it can be triggered by a cron (GET) or a Helius webhook (POST);
// the request body is ignored either way, and a missed run is caught up later.
//
// Query params:
//   ?dryRun=true          list what would be posted; posts and writes nothing
//   &lookbackHours=N      (dry run only) ignore the cursor and scan back N hours

export const maxDuration = 60; // seconds
export const dynamic = "force-dynamic";

const SAGA_MONKE_TREE = "2uH9TkmYkAKGrK7EPnd4Y7JVYswpQ2aED9deMn8QoYVy";
const SAGA_MONKE_COLLECTION = "GokAiStXz2Kqbxwz2oqzfEXuUhE7aXySmBGEP7uejKXF";

// Stored on each sale so /api/topsales (which filters on COLLECTION) keeps working
const SALES_COLLECTION_TAG = process.env.COLLECTION ?? "sagamonkes";

const HELIUS_KEY = process.env.HELIUS_KEY;
const RPC_URL = `https://mainnet.helius-rpc.com/?api-key=${HELIUS_KEY}`;
const PARSE_URL = `https://api-mainnet.helius-rpc.com/v0/transactions?api-key=${HELIUS_KEY}`;

const CURSOR_ID = "saga-monke-sales-cursor";
const FIRST_RUN_LOOKBACK_SECONDS = 60 * 60; // first ever run: only post the last hour
const MAX_IMAGE_ATTEMPTS = 12; // runs to keep retrying an image before skipping the sale
const TIME_BUDGET_MS = 45_000; // stop early and let the next run continue

// Don't post the same Monke's listing again within this many hours of its last
// posted listing (any seller, any price). Stops quick list/cancel/relist spam.
const cooldownEnv = process.env.LISTING_COOLDOWN_HOURS?.trim();
const cooldownHours = cooldownEnv ? Number(cooldownEnv) : NaN;
const LISTING_COOLDOWN_SECONDS =
  (Number.isFinite(cooldownHours) && cooldownHours >= 0 ? cooldownHours : 6) * 3600;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function rpc(method: string, params: unknown[] | Record<string, unknown>) {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "monke", method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json.result;
}

interface SigInfo {
  signature: string;
  blockTime: number | null;
  err: unknown;
}

// Signatures on the tree newer than `until`, returned oldest first
async function getNewSignatures(until?: string, sinceTime?: number): Promise<SigInfo[]> {
  const all: SigInfo[] = [];
  let before: string | undefined;

  for (let page = 0; page < 10; page++) {
    const opts: Record<string, unknown> = { limit: 1000 };
    if (until) opts.until = until;
    if (before) opts.before = before;
    const batch: SigInfo[] = await rpc("getSignaturesForAddress", [SAGA_MONKE_TREE, opts]);
    if (!batch.length) break;

    for (const s of batch) {
      if (sinceTime && (s.blockTime ?? 0) < sinceTime) return all.reverse();
      all.push(s);
    }
    if (batch.length < 1000) break;
    before = batch[batch.length - 1].signature;
  }
  return all.reverse();
}

// Helius-parsed transactions, keyed by signature
async function parseTransactions(signatures: string[]): Promise<Map<string, any>> {
  const out = new Map<string, any>();
  for (let i = 0; i < signatures.length; i += 100) {
    const res = await fetch(PARSE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transactions: signatures.slice(i, i + 100) }),
    });
    if (!res.ok) throw new Error(`Helius parse error: ${res.status} ${await res.text()}`);
    for (const tx of await res.json()) out.set(tx.signature, tx);
  }
  return out;
}

interface Sale {
  kind: "sale" | "listing";
  signature: string;
  assetId: string;
  buyer: string; // empty for listings
  seller: string;
  price: number; // SOL (sale price or list price)
  marketplace: string;
  blockTime: number;
}

function marketplaceName(source: string | undefined): string {
  const s = (source ?? "").toUpperCase();
  if (s.includes("TENSOR")) return "Tensor";
  if (s.includes("MAGIC_EDEN")) return "Magic Eden";
  if (!s || s === "UNKNOWN") return "Other";
  return s
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

// Turn a parsed transaction into a sale or a new listing, or null if it's
// neither (transfers, cancelled listings, etc. are ignored)
function toEvent(tx: any): Sale | null {
  const nft = tx?.events?.nft;
  if (!nft || !nft.amount || nft.amount <= 0) return null;

  const type = String(tx.type);
  const isListing = type === "NFT_LISTING";
  const isSale = !isListing && /SALE|BID/.test(type) && !/CANCEL/.test(type);
  if (!isListing && !isSale) return null;

  // The cNFT this transaction moved: to the buyer for a sale, or out of the
  // seller's wallet into the marketplace's listing account for a listing
  const moved = (tx.events.compressed ?? []).find(
    (c: any) =>
      c.treeId === SAGA_MONKE_TREE &&
      (isListing
        ? !nft.seller || c.oldLeafOwner === nft.seller
        : !nft.buyer || c.newLeafOwner === nft.buyer)
  );
  const assetId = moved?.assetId ?? nft.nfts?.[0]?.mint;
  if (!assetId) return null;

  if (isListing) {
    return {
      kind: "listing",
      signature: tx.signature,
      assetId,
      buyer: "",
      seller: nft.seller ?? moved?.oldLeafOwner ?? "Unknown",
      price: nft.amount / 1e9,
      marketplace: marketplaceName(nft.source ?? tx.source),
      blockTime: nft.timestamp ?? tx.timestamp,
    };
  }

  return {
    kind: "sale",
    signature: tx.signature,
    assetId,
    buyer: nft.buyer ?? moved?.newLeafOwner ?? "Unknown",
    seller: nft.seller ?? moved?.oldLeafOwner ?? "Unknown",
    price: nft.amount / 1e9,
    marketplace: marketplaceName(nft.source ?? tx.source),
    blockTime: nft.timestamp ?? tx.timestamp,
  };
}

const getAsset = (id: string) => rpc("getAsset", { id });

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const started = Date.now();
  const dryRun = req.query.dryRun === "true";

  if (!HELIUS_KEY) {
    console.error("HELIUS_KEY is not set");
    return res.status(500).json({ error: "HELIUS_KEY is not set" });
  }

  try {
    const client = await getClient();
    const db = client.db();
    const sales = db.collection("sales");
    const listings = db.collection("listings");
    const pending = db.collection("sales_pending");
    const state = db.collection<{ _id: string; lastSignature?: string }>("monke_state");

    const cursorDoc = await state.findOne({ _id: CURSOR_ID });
    const lookbackHours = Number(req.query.lookbackHours);

    let sigs: SigInfo[];
    if (dryRun && lookbackHours > 0) {
      sigs = await getNewSignatures(undefined, Math.floor(Date.now() / 1000) - lookbackHours * 3600);
    } else if (cursorDoc?.lastSignature) {
      sigs = await getNewSignatures(cursorDoc.lastSignature);
    } else {
      sigs = await getNewSignatures(
        undefined,
        Math.floor(Date.now() / 1000) - FIRST_RUN_LOOKBACK_SECONDS
      );
      // Nothing in the last hour on a first run: start the cursor at the newest tx
      if (!sigs.length && !dryRun) {
        const [latest] = await rpc("getSignaturesForAddress", [SAGA_MONKE_TREE, { limit: 1 }]);
        if (latest) {
          await state.updateOne(
            { _id: CURSOR_ID },
            { $set: { lastSignature: latest.signature, updatedAt: new Date() } },
            { upsert: true }
          );
        }
      }
    }

    const okSigs = sigs.filter((s) => !s.err).map((s) => s.signature);
    const parsed = okSigs.length ? await parseTransactions(okSigs) : new Map();

    let lastDone: string | undefined;
    const posted: string[] = [];
    const preview: any[] = [];
    // assetId -> blockTime of listings posted (or previewed) in this run
    const listingsPostedThisRun = new Map<string, number>();

    for (const info of sigs) {
      if (Date.now() - started > TIME_BUDGET_MS) {
        console.log("Time budget reached; next run will continue");
        break;
      }

      const sale = info.err ? null : toEvent(parsed.get(info.signature));
      if (!sale) {
        lastDone = info.signature; // not a sale or listing: nothing to do
        continue;
      }

      const store = sale.kind === "sale" ? sales : listings;
      if (await store.findOne({ signature: sale.signature })) {
        lastDone = info.signature;
        continue;
      }

      // Listing cooldown: skip if this Monke had a listing posted recently
      if (sale.kind === "listing" && LISTING_COOLDOWN_SECONDS > 0) {
        const since = sale.blockTime - LISTING_COOLDOWN_SECONDS;
        const postedThisRun = listingsPostedThisRun.get(sale.assetId);
        const recent =
          (postedThisRun !== undefined && postedThisRun >= since) ||
          (await listings.findOne({ nft_id: sale.assetId, blockTime: { $gte: since } }));
        if (recent) {
          console.log(`Listing cooldown: ${sale.assetId} was posted within the cooldown; skipping`);
          lastDone = info.signature;
          continue;
        }
      }

      const asset = await getAsset(sale.assetId);
      const inCollection = (asset?.grouping ?? []).some(
        (g: any) => g.group_key === "collection" && g.group_value === SAGA_MONKE_COLLECTION
      );
      if (!inCollection) {
        lastDone = info.signature;
        continue;
      }

      const name: string = asset?.content?.metadata?.name ?? "";
      const monkeNumber = name.match(/#\s*(\d+)/)?.[1] ?? "?";
      const imageUrl: string | undefined =
        asset?.content?.links?.image ?? asset?.content?.files?.[0]?.uri;

      if (dryRun) {
        if (sale.kind === "listing") {
          const attributes = getAttributes(asset, sale.assetId);
          preview.push({ ...sale, name, monkeNumber, imageUrl, attributes, roles: rolesFor(attributes) });
          listingsPostedThisRun.set(sale.assetId, sale.blockTime);
        } else {
          preview.push({ ...sale, name, monkeNumber, imageUrl });
        }
        continue;
      }

      const image = await downloadFirstImage([
        asset?.content?.links?.image,
        asset?.content?.files?.[0]?.uri,
        asset?.content?.files?.[0]?.cdn_uri,
      ]);

      if (!image) {
        const p = await pending.findOneAndUpdate(
          { signature: sale.signature },
          { $inc: { attempts: 1 }, $setOnInsert: { createdAt: new Date() } },
          { upsert: true, returnDocument: "after" }
        );
        const attempts = (p as any)?.attempts ?? (p as any)?.value?.attempts ?? 1;
        if (attempts < MAX_IMAGE_ATTEMPTS) {
          console.warn(`Image not ready for Monke #${monkeNumber} (attempt ${attempts}); retrying next run`);
          break; // keep the cursor here so this sale is retried
        }
        console.error(`Giving up on image for Monke #${monkeNumber}; sale not posted`, sale.signature);
        await pending.updateOne({ signature: sale.signature }, { $set: { skipped: true } });
        lastDone = info.signature;
        continue;
      }

      if (sale.kind === "sale") {
        await sendToDiscord(sale, monkeNumber, image);

        await sales.insertOne({
          signature: sale.signature,
          tokenMint: sale.assetId,
          collection: SALES_COLLECTION_TAG,
          blockTime: sale.blockTime,
          buyer: sale.buyer,
          seller: sale.seller,
          price: sale.price,
          image: imageUrl ?? image.sourceUrl,
          marketplace: sale.marketplace,
          createdAt: new Date(),
        });
      } else {
        const attributes = getAttributes(asset, sale.assetId);
        const sent = await sendListingToDiscord(sale, name || `MONKE #${monkeNumber}`, attributes, image);

        if (sent) {
          // Same shape as the old Magic Eden listings records, plus signature
          await listings.insertOne({
            id: sale.signature,
            signature: sale.signature,
            nft_id: sale.assetId,
            blockTime: sale.blockTime, // used by the listing cooldown
            collection_id: SALES_COLLECTION_TAG,
            event_timestamp: new Date(sale.blockTime * 1000).toISOString(),
            seller_address: sale.seller,
            price: sale.price,
            marketplace: sale.marketplace,
            permalink: tensorUrl(sale.assetId),
            nft_details: { name, mint: sale.assetId, attributes },
            createdAt: new Date(),
          });
          listingsPostedThisRun.set(sale.assetId, sale.blockTime);
        }
      }
      await pending.deleteOne({ signature: sale.signature });

      posted.push(sale.signature);
      lastDone = info.signature;
      await delay(500);
    }

    if (dryRun) {
      return res.status(200).json({
        dryRun: true,
        scanned: sigs.length,
        sales: preview.filter((p) => p.kind === "sale"),
        listings: preview.filter((p) => p.kind === "listing"),
      });
    }

    if (lastDone) {
      await state.updateOne(
        { _id: CURSOR_ID },
        { $set: { lastSignature: lastDone, updatedAt: new Date() } },
        { upsert: true }
      );
    }

    res.status(200).json({ message: "Success", scanned: sigs.length, posted: posted.length });
  } catch (error) {
    console.error("Error processing Saga Monke sales:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
}

const tensorUrl = (assetId: string) => `https://www.tensor.trade/item/${assetId}`;

// Traits as { trait_type: value }. Helius covers every Monke; metadata.json
// (used by the old Magic Eden listings) is the fallback.
function getAttributes(asset: any, assetId: string): Record<string, string> {
  const fromAsset = asset?.content?.metadata?.attributes;
  if (Array.isArray(fromAsset) && fromAsset.length) {
    return Object.fromEntries(
      fromAsset
        .filter((a: any) => a?.trait_type)
        .map((a: any) => [String(a.trait_type), String(a.value)])
    );
  }
  const local = (metadata as any[]).find((m) => m.mint === assetId);
  return (local?.attributes as Record<string, string>) ?? {};
}

// Discord role mentions for any followed traits (roles set in utils/traits.ts)
function rolesFor(attributes: Record<string, string>): string[] {
  return Object.entries(attributes)
    .map(([traitType, value]) => {
      const trait = traitData.items.find((t) => t.trait_type === traitType);
      const role = trait?.values.find((v) => v.value === value)?.role;
      return role ? `<@&${role}>` : null;
    })
    .filter((r): r is string => r !== null);
}

// Returns false if the listings webhook isn't configured
async function sendListingToDiscord(
  listing: Sale,
  name: string,
  attributes: Record<string, string>,
  imageFile: ImageFile
): Promise<boolean> {
  const webhook = process.env.DISCORD_WEBHOOK_2;

  if (!webhook) {
    console.error("DISCORD_WEBHOOK_2 (listings) is not defined");
    return false;
  }

  const formattedDate = new Date(listing.blockTime * 1000).toLocaleDateString("en-US");
  const traits =
    Object.entries(attributes)
      .map(([traitType, value]) => `**${traitType}**: ${value}`)
      .join("\n") || "—";
  const roles = rolesFor(attributes);

  const embed = {
    content: roles.length
      ? `${roles.join(" ")}, your followed trait has been listed on ${listing.marketplace}`
      : null,
    embeds: [{
      title: `${name} has been listed!`,
      url: tensorUrl(listing.assetId),
      color: 8388736,
      fields: [
        { name: ":moneybag: New Listing", value: `${listing.price.toFixed(2)} ◎`, inline: true },
        { name: ":date: Listed Date", value: formattedDate, inline: true },
        { name: "Seller", value: listing.seller, inline: false },
        { name: "Attributes", value: traits, inline: false },
      ],
      // image + footer icon are attached as files by postDiscordWithImage
      timestamp: new Date().toISOString(),
      footer: { text: `Listed on ${listing.marketplace}` },
    }],
  };

  await postDiscordWithImage(webhook, embed, imageFile);
  console.log("Discord listing posted:", listing.signature);
  return true;
}

async function sendToDiscord(sale: Sale, monkeNumber: string, imageFile: ImageFile) {
  const webhook = process.env.DISCORD_WEBHOOK;

  if (!webhook) {
    console.error("DISCORD_WEBHOOK is not defined");
    return;
  }

  const formattedDate = new Date(sale.blockTime * 1000).toLocaleDateString("en-US");

  const embed = {
    content: null,
    embeds: [{
      title: `Saga Monke #${monkeNumber} has sold!`,
      url: `https://solscan.io/token/${sale.assetId}`,
      color: 16486972,
      fields: [
        { name: ":moneybag:  Sale Price", value: `${sale.price.toFixed(2)} ◎`, inline: true },
        { name: ":date:  Sale Date", value: formattedDate, inline: true },
        { name: "Buyer", value: sale.buyer, inline: false },
        { name: "Seller", value: sale.seller, inline: false },
      ],
      // image + footer icon are attached as files by postDiscordWithImage
      timestamp: new Date().toISOString(),
      footer: { text: `MonkeSales: Sold via ${sale.marketplace}` },
    }],
  };

  await postDiscordWithImage(webhook, embed, imageFile);
  console.log("Discord sale posted:", sale.signature);
}
