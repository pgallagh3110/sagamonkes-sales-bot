import { NextApiRequest, NextApiResponse } from "next";
import { randomUUID } from "crypto";
import type { Collection } from "mongodb";
import { getClient } from "../../../utils/mongoConnect";
import { ImageFile, downloadFirstImage, postDiscordWithImage } from "../../../utils/media";
import metadata from "../../../utils/metadata.json";
import { getSettings, rolesForAttributes } from "../../../utils/botSettings";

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

export const SAGA_MONKE_TREE = "2uH9TkmYkAKGrK7EPnd4Y7JVYswpQ2aED9deMn8QoYVy";
const SAGA_MONKE_COLLECTION = "GokAiStXz2Kqbxwz2oqzfEXuUhE7aXySmBGEP7uejKXF";

// Stored on each sale so /api/topsales (which filters on COLLECTION) keeps working
const SALES_COLLECTION_TAG = process.env.COLLECTION ?? "sagamonkes";

const HELIUS_KEY = process.env.HELIUS_KEY;
const RPC_URL = `https://mainnet.helius-rpc.com/?api-key=${HELIUS_KEY}`;
const PARSE_URL = `https://api-mainnet.helius-rpc.com/v0/transactions?api-key=${HELIUS_KEY}`;

const CURSOR_ID = "saga-monke-sales-cursor";
const LOCK_ID = "saga-monke-run-lock";
const FIRST_RUN_LOOKBACK_SECONDS = 60 * 60; // first ever run: only post the last hour
const MAX_IMAGE_ATTEMPTS = 12; // runs to keep retrying an image before skipping the sale

// Timing, measured from the start of the run (maxDuration is 60s):
const START_NEW_ITEM_BEFORE_MS = 35_000; // don't start another sale/listing after this
const IMAGE_DEADLINE_MS = 45_000; // give up on an image download by this point
// Lock lifetime: longer than maxDuration, so a run killed by Vercel can't
// leave the lock held for more than a minute or so.
const LOCK_TTL_MS = 70_000;
// Only start another pass (for a trigger that came in mid-run) before this
const RERUN_BEFORE_MS = 25_000;

// Listing cooldown, trait pings and pause switches come from the dashboard
// settings (utils/botSettings.ts), loaded at the start of each run.
const LAST_RUN_ID = "saga-monke-last-run";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function rpc(method: string, params: unknown[] | Record<string, unknown>) {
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
export async function parseTransactions(signatures: string[]): Promise<Map<string, any>> {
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

export interface Sale {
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

// Tensor's compressed-NFT marketplace program
export const TENSOR_CNFT_PROGRAM = "TCMPhJdwDryooaGtiocG1u3xcYbRpiJzb283XfCZsDp";
const MIN_SALE_LAMPORTS = 10_000_000; // 0.01 SOL: below this, not a sale

// A Tensor sale Helius doesn't label as one. Selling into a bid (a collection
// or trait bid) comes back as a plain COMPRESSED_NFT_TRANSFER with no
// events.nft, so it's recognised from what the transaction did: it ran
// Tensor's program, moved a Monke to a new owner, and paid the old owner.
// The price is everything paid out to accounts other than the buyer (seller,
// royalties, Tensor's fee); the buyer only gets back the closed bid's rent.
function toUnlabelledTensorSale(tx: any): Sale | null {
  const usesTensor = (tx?.instructions ?? []).some((i: any) => i.programId === TENSOR_CNFT_PROGRAM);
  if (!usesTensor) return null;

  const moved = (tx.events?.compressed ?? []).find(
    (c: any) =>
      c.treeId === SAGA_MONKE_TREE &&
      c.oldLeafOwner &&
      c.newLeafOwner &&
      c.oldLeafOwner !== c.newLeafOwner
  );
  if (!moved?.assetId) return null;

  const seller: string = moved.oldLeafOwner;
  const buyer: string = moved.newLeafOwner;
  const feeBack = tx.feePayer === seller ? Number(tx.fee ?? 0) : 0;
  const changes: any[] = tx.accountData ?? [];
  const sellerGain =
    Number(changes.find((a) => a.account === seller)?.nativeBalanceChange ?? 0) + feeBack;
  if (sellerGain < MIN_SALE_LAMPORTS) return null; // moved without payment: not a sale

  const paidOut =
    changes
      .filter((a) => a.account !== buyer && Number(a.nativeBalanceChange) > 0)
      .reduce((sum, a) => sum + Number(a.nativeBalanceChange), 0) + feeBack;

  return {
    kind: "sale",
    signature: tx.signature,
    assetId: moved.assetId,
    buyer,
    seller,
    price: Math.round(paidOut / 1e6) / 1e3, // SOL, to 0.001
    marketplace: "Tensor",
    blockTime: tx.timestamp,
  };
}

// Turn a parsed transaction into a sale or a new listing, or null if it's
// neither (transfers, cancelled listings, etc. are ignored)
export function toEvent(tx: any): Sale | null {
  const nft = tx?.events?.nft;
  if (!nft || !nft.amount || nft.amount <= 0) return tx ? toUnlabelledTensorSale(tx) : null;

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

const isDuplicateKey = (err: unknown) => (err as any)?.code === 11000;

// ---- Overlap protection ---------------------------------------------------
// Several triggers (Helius webhook, cron) can start runs at the same moment.
// Three layers stop that producing duplicate posts:
//  1. a run lock: only one run works at a time; others return immediately
//  2. claim-before-post: a sale/listing is recorded (unique on signature)
//     *before* it's posted, so only the run that wins the insert posts it
//  3. an atomic per-Monke listing cooldown claim

// Try to take the run lock. Returns an owner token, or null if another run
// holds an unexpired lock.
async function acquireLock(state: Collection<any>): Promise<string | null> {
  const owner = randomUUID();
  const now = Date.now();
  try {
    await state.updateOne(
      { _id: LOCK_ID, $or: [{ expiresAt: { $lt: new Date(now) } }, { expiresAt: { $exists: false } }] },
      { $set: { owner, expiresAt: new Date(now + LOCK_TTL_MS), acquiredAt: new Date(now) } },
      { upsert: true }
    );
    // If the lock was held, the filter doesn't match and the upsert collides
    // with the existing _id (duplicate key), handled below.
    return owner;
  } catch (err) {
    if (isDuplicateKey(err)) return null;
    throw err;
  }
}

// Called when the lock is busy: ask the run holding it to scan once more
// before it finishes, so whatever triggered this call isn't left waiting for
// the next trigger. Returns false if the lock was released meanwhile.
async function requestRerun(state: Collection<any>): Promise<boolean> {
  const r = await state.updateOne(
    { _id: LOCK_ID, expiresAt: { $gte: new Date() } },
    { $set: { rerun: true } }
  );
  return r.matchedCount > 0;
}

// The lock holder takes (and clears) a pending rerun request
async function takeRerunRequest(state: Collection<any>, owner: string): Promise<boolean> {
  const r = await state.updateOne({ _id: LOCK_ID, owner, rerun: true }, { $unset: { rerun: "" } });
  return r.modifiedCount > 0;
}

async function releaseLock(state: Collection<any>, owner: string) {
  await state.deleteOne({ _id: LOCK_ID, owner }).catch((err) =>
    console.error("Failed to release run lock (it will expire on its own):", err)
  );
}

// Unique indexes so two inserts of the same signature can't both succeed.
// Partial, because records from the old Magic Eden code may lack a signature.
let indexesReady = false;
async function ensureIndexes(sales: Collection<any>, listings: Collection<any>) {
  if (indexesReady) return;
  const opts = { unique: true, partialFilterExpression: { signature: { $type: "string" } } };
  for (const [name, col] of [["sales", sales], ["listings", listings]] as const) {
    try {
      await col.createIndex({ signature: 1 }, { ...opts, name: "signature_unique" });
    } catch (err) {
      // e.g. old duplicate records exist; the run lock still prevents overlap
      console.error(`Could not create unique signature index on ${name}:`, err);
    }
  }
  indexesReady = true;
}

// Atomically claim the listing cooldown for a Monke. Returns false if the
// Monke is still in its cooldown from an earlier posted listing.
async function claimListingCooldown(
  cooldowns: Collection<any>,
  assetId: string,
  blockTime: number,
  cooldownSeconds: number
): Promise<boolean> {
  try {
    await cooldowns.updateOne(
      { _id: assetId, $or: [{ until: { $lte: blockTime } }, { until: { $exists: false } }] },
      { $set: { until: blockTime + cooldownSeconds, updatedAt: new Date() } },
      { upsert: true }
    );
    return true;
  } catch (err) {
    if (isDuplicateKey(err)) return false;
    throw err;
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  const dryRun = req.query.dryRun === "true";

  if (!HELIUS_KEY) {
    console.error("HELIUS_KEY is not set");
    return res.status(500).json({ error: "HELIUS_KEY is not set" });
  }

  let state: Collection<any> | undefined;
  let lockOwner: string | null = null;
  // The response is sent only after the lock is released: Vercel may freeze
  // the function as soon as a response goes out, so nothing should run after.
  let result: { status: number; body: unknown } = {
    status: 500,
    body: { error: "Internal Server Error" },
  };

  try {
    const client = await getClient();
    const db = client.db();
    const sales = db.collection("sales");
    const listings = db.collection("listings");
    const pending = db.collection("sales_pending");
    const cooldowns = db.collection<any>("listing_cooldowns");
    state = db.collection<any>("monke_state");

    // Dry runs only read, so they don't need (or block) the lock
    if (!dryRun) {
      lockOwner = await acquireLock(state);
      // Busy: leave a rerun request for the running run. If that run let go
      // in the meantime, try once more to take the lock and run ourselves.
      if (!lockOwner && !(await requestRerun(state))) lockOwner = await acquireLock(state);
      if (!lockOwner) {
        console.log("Another run is in progress; asked it to scan again");
        return res.status(200).json({ message: "Another run is in progress" });
      }
      await ensureIndexes(sales, listings);
    }

    // Dashboard settings: trait pings, listing cooldown, pause switches
    const settings = await getSettings(db);
    const cooldownSeconds = Math.max(0, settings.listingCooldownHours) * 3600;

    // A trigger that arrives while this run holds the lock only leaves a
    // rerun request (see requestRerun), so scan again before letting go: a
    // sale in a burst of transfers is then posted now, not at the next trigger.
    let scanned = 0;
    const posted: string[] = [];
    for (let pass = 1; ; pass++) {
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
      const preview: any[] = [];
      // assetId -> blockTime of listings previewed in this dry run
      const previewedListings = new Map<string, number>();

      for (const info of sigs) {
        // Don't start new work late in the run; the next run picks up from here
        if (elapsed() > START_NEW_ITEM_BEFORE_MS) {
          console.log("Time budget reached; next run will continue");
          break;
        }

        const sale = info.err ? null : toEvent(parsed.get(info.signature));
        if (!sale) {
          lastDone = info.signature; // not a sale or listing: nothing to do
          continue;
        }

        // Paused from the dashboard: skip (not held for later), keep reading
        if (
          !dryRun &&
          ((sale.kind === "sale" && settings.salesPaused) ||
            (sale.kind === "listing" && settings.listingsPaused))
        ) {
          console.log(`${sale.kind === "sale" ? "Sales" : "Listings"} paused; skipping`, sale.signature);
          lastDone = info.signature;
          continue;
        }

        const store = sale.kind === "sale" ? sales : listings;
        if (await store.findOne({ signature: sale.signature })) {
          lastDone = info.signature; // already claimed/posted
          continue;
        }

        // Listing cooldown, quick read-only check first (the atomic claim comes
        // later, just before posting)
        if (sale.kind === "listing" && cooldownSeconds > 0) {
          const since = sale.blockTime - cooldownSeconds;
          const previewed = previewedListings.get(sale.assetId);
          const recent =
            (previewed !== undefined && previewed >= since) ||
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
        const displayName = name || `MONKE #${monkeNumber}`;
        const imageUrl: string | undefined =
          asset?.content?.links?.image ?? asset?.content?.files?.[0]?.uri;
        const attributes = sale.kind === "listing" ? getAttributes(asset, sale.assetId) : {};

        if (dryRun) {
          if (sale.kind === "listing") {
            preview.push({ ...sale, name, monkeNumber, imageUrl, attributes, roles: rolesForAttributes(attributes, settings.traitRoles) });
            previewedListings.set(sale.assetId, sale.blockTime);
          } else {
            preview.push({ ...sale, name, monkeNumber, imageUrl });
          }
          continue;
        }

        const image = await downloadFirstImage(
          [asset?.content?.links?.image, asset?.content?.files?.[0]?.uri, asset?.content?.files?.[0]?.cdn_uri],
          { attempts: 2, delayMs: 1_000, deadline: started + IMAGE_DEADLINE_MS }
        );

        if (!image) {
          const p = await pending.findOneAndUpdate(
            { signature: sale.signature },
            { $inc: { attempts: 1 }, $setOnInsert: { createdAt: new Date() } },
            { upsert: true, returnDocument: "after" }
          );
          const attempts = (p as any)?.attempts ?? (p as any)?.value?.attempts ?? 1;
          if (attempts < MAX_IMAGE_ATTEMPTS) {
            console.warn(`Image not ready for Monke #${monkeNumber} (attempt ${attempts}); retrying next run`);
            break; // keep the cursor here so this item is retried
          }
          console.error(`Giving up on image for Monke #${monkeNumber}; not posted`, sale.signature);
          await pending.updateOne({ signature: sale.signature }, { $set: { skipped: true } });
          lastDone = info.signature;
          continue;
        }

        // Atomic listing cooldown claim
        if (sale.kind === "listing" && cooldownSeconds > 0) {
          if (!(await claimListingCooldown(cooldowns, sale.assetId, sale.blockTime, cooldownSeconds))) {
            console.log(`Listing cooldown (claim): ${sale.assetId} is in cooldown; skipping`);
            lastDone = info.signature;
            continue;
          }
        }

        // Claim the record BEFORE posting. The unique signature index means
        // only one run can win this insert, so only one run posts.
        const record =
          sale.kind === "sale"
            ? {
                signature: sale.signature,
                tokenMint: sale.assetId,
                collection: SALES_COLLECTION_TAG,
                blockTime: sale.blockTime,
                buyer: sale.buyer,
                seller: sale.seller,
                price: sale.price,
                image: imageUrl ?? image.sourceUrl,
                marketplace: sale.marketplace,
                status: "claimed",
                createdAt: new Date(),
              }
            : {
                // Same shape as the old Magic Eden listings records, plus signature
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
                status: "claimed",
                createdAt: new Date(),
              };

        try {
          await store.insertOne(record);
        } catch (err) {
          if (isDuplicateKey(err)) {
            console.log("Already claimed by another run:", sale.signature);
            lastDone = info.signature;
            continue;
          }
          throw err;
        }

        // Post. If posting fails, undo the claim (and cooldown) so the next run
        // retries it, and stop here so the cursor doesn't move past it.
        try {
          const sent =
            sale.kind === "sale"
              ? await sendToDiscord(sale, monkeNumber, image)
              : await sendListingToDiscord(sale, displayName, attributes, rolesForAttributes(attributes, settings.traitRoles), image);
          if (!sent) throw new Error("Discord webhook not configured");
        } catch (err) {
          console.error(`Posting failed for ${sale.signature}; will retry next run:`, err);
          await store.deleteOne({ signature: sale.signature, status: "claimed" });
          if (sale.kind === "listing") await cooldowns.deleteOne({ _id: sale.assetId });
          break;
        }

        await store.updateOne(
          { signature: sale.signature },
          { $set: { status: "posted", postedAt: new Date() } }
        );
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

      scanned += sigs.length;
      if (elapsed() < RERUN_BEFORE_MS && (await takeRerunRequest(state, lockOwner!))) {
        console.log(`Triggered again during the run; scanning again (pass ${pass + 1})`);
        continue;
      }
      break;
    }

    await state.updateOne(
      { _id: LAST_RUN_ID },
      { $set: { at: new Date(), scanned, posted: posted.length, ok: true } },
      { upsert: true }
    );

    result = { status: 200, body: { message: "Success", scanned, posted: posted.length } };
  } catch (error) {
    console.error("Error processing Saga Monke sales:", error);
    result = { status: 500, body: { error: "Internal Server Error" } };
    if (state && lockOwner) {
      await state
        .updateOne(
          { _id: LAST_RUN_ID },
          { $set: { at: new Date(), ok: false, error: String(error).slice(0, 300) } },
          { upsert: true }
        )
        .catch(() => {});
    }
  } finally {
    if (state && lockOwner) await releaseLock(state, lockOwner);
  }

  if (!res.headersSent) res.status(result.status).json(result.body);
}

export const tensorUrl = (assetId: string) => `https://www.tensor.trade/item/${assetId}`;

// Traits as { trait_type: value }. Helius covers every Monke; metadata.json
// (used by the old Magic Eden listings) is the fallback.
export function getAttributes(asset: any, assetId: string): Record<string, string> {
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

// Posts a listing to the listings channel. `roles` are role mentions
// (<@&id>) for the listing's followed traits. With `test`, the post is
// marked as a test and pings are suppressed (mentions shown, nobody notified).
// Returns false if the listings webhook isn't configured.
export async function sendListingToDiscord(
  listing: Sale,
  name: string,
  attributes: Record<string, string>,
  roles: string[],
  imageFile: ImageFile,
  { test = false } = {}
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

  let content: string | null = roles.length
    ? `${roles.join(" ")}, your followed trait has been listed on ${listing.marketplace}`
    : null;
  if (test) {
    content = `🧪 **Test post from the dashboard** (nobody was pinged). ${
      roles.length ? `A real listing would ping: ${roles.join(" ")}` : "This Monke's traits ping no roles."
    }`;
  }

  const embed = {
    content,
    ...(test ? { allowed_mentions: { parse: [] } } : {}),
    embeds: [{
      title: `${test ? "[TEST] " : ""}${name} has been listed!`,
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
  console.log(`Discord ${test ? "TEST " : ""}listing posted:`, listing.signature);
  return true;
}

// Returns false if the sales webhook isn't configured
export async function sendToDiscord(
  sale: Sale,
  monkeNumber: string,
  imageFile: ImageFile
): Promise<boolean> {
  const webhook = process.env.DISCORD_WEBHOOK;

  if (!webhook) {
    console.error("DISCORD_WEBHOOK is not defined");
    return false;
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
  return true;
}
