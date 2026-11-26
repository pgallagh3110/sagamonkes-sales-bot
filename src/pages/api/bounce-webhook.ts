import { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../utils/mongoConnect";
import {
  ImageFile,
  downloadImage,
  postDiscordWithImage,
  sendTelegramPhoto,
} from "../../../utils/media";

export const maxDuration = 60; // seconds — image resolution may retry

const rpc = `https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_KEY}`;
const MPL_CORE_PROGRAM = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const BOUNCE_COLLECTION = "BNsdq1DkgB3PZAfHCZzCxSMuvzypvRKNz4ZA6mJFPmuK";
const CREATE_V2_DISCRIMINATOR = 0x14; // decimal 20 — confirmed from on-chain tx

// How long to keep trying to get a downloadable image before giving up.
// Must stay comfortably under maxDuration so posting still has time.
const IMAGE_DEADLINE_MS = 40_000;
const IMAGE_RETRY_DELAY_MS = 3_000;


// Base58 decode without BigInt — returns first byte of decoded data
function base58FirstByte(s: string): number {
  const ALPHABET =
    "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const bytes: number[] = [0];
  for (const c of s) {
    let carry = ALPHABET.indexOf(c);
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  return bytes[bytes.length - 1];
}

const getAsset = async (mint: string) => {
  const response = await fetch(rpc, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "bounce",
      method: "getAsset",
      params: { id: mint },
    }),
  });
  const { result } = await response.json();
  return result;
};

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Read the image URL straight from the off-chain metadata JSON
async function imageFromJsonUri(uri: string): Promise<string> {
  try {
    const res = await fetch(uri, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return "";
    const json = await res.json();
    return json?.image ?? json?.properties?.files?.[0]?.uri ?? "";
  } catch {
    return "";
  }
}

// Keep trying until we have actual image bytes in hand, or the deadline passes.
// Helius may not have indexed the off-chain JSON yet, and the image host may
// not be serving the file yet, so we try every known source each round.
async function resolveImage(mint: string) {
  const deadline = Date.now() + IMAGE_DEADLINE_MS;
  let asset: any = null;
  let attempt = 0;

  while (Date.now() < deadline) {
    attempt++;
    asset = (await getAsset(mint)) ?? asset;

    const candidates = new Set<string>();
    const add = (u: unknown) => {
      if (typeof u === "string" && u.startsWith("http")) candidates.add(u);
    };
    add(asset?.content?.links?.image);
    add(asset?.content?.files?.[0]?.uri);
    add(asset?.content?.files?.[0]?.cdn_uri);
    if (asset?.content?.json_uri) {
      add(await imageFromJsonUri(asset.content.json_uri));
    }

    for (const url of Array.from(candidates)) {
      const image = await downloadImage(url);
      if (image) {
        console.log(`Image resolved for ${mint} on attempt ${attempt}: ${url}`);
        return { asset, image };
      }
    }

    console.log(
      `Image not ready for ${mint} (attempt ${attempt}, ${candidates.size} candidate URLs)`
    );
    if (Date.now() + IMAGE_RETRY_DELAY_MS >= deadline) break;
    await delay(IMAGE_RETRY_DELAY_MS);
  }

  return { asset, image: null };
}

function formatDate(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const year = date.getUTCFullYear();
  return `${month}/${day}/${year}`;
}

async function sendTelegram(image: ImageFile, caption: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    console.error("TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not set");
    return;
  }

  await sendTelegramPhoto(token, chatId, image, caption);
}

async function sendDiscord(
  webhookUrl: string,
  name: string,
  mint: string,
  image: ImageFile,
  buyer: string,
  timestamp: number
) {
  const payload = {
    content: null,
    embeds: [
      {
        title: `${name} has been claimed!`,
        url: `https://solscan.io/token/${mint}`,
        color: 16486972,
        fields: [
          { name: ":date:  Claim Date", value: formatDate(timestamp), inline: true },
          { name: "Claimed by", value: buyer, inline: false },
        ],
        timestamp: new Date().toISOString(),
        footer: { text: "BounceSales" },
      },
    ],
  };

  await postDiscordWithImage(webhookUrl, payload, image);
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  try {
    const webhookData = req.body;
    if (!Array.isArray(webhookData) || webhookData.length === 0) {
      return res.status(400).json({ error: "Invalid payload" });
    }

    const rawTx = webhookData[0];
    const signature: string = rawTx.transaction?.signatures?.[0] ?? "";

    if (!signature) {
      console.error("No signature in payload");
      return res.status(400).json({ error: "No signature found" });
    }

    // Skip failed transactions
    if (rawTx.meta?.err) {
      return res.status(200).json({ message: "Transaction failed, skipping" });
    }

    const accountKeys: string[] = rawTx.transaction.message.accountKeys;
    const instructions: any[] = rawTx.transaction.message.instructions;

    // Filter 1: collection address must appear in accountKeys
    if (!accountKeys.includes(BOUNCE_COLLECTION)) {
      console.log("Not a Bounce collection tx, skipping:", signature.slice(0, 16));
      return res.status(200).json({ message: "Not a Bounce collection tx" });
    }

    // Filter 2: find the MPL Core createV2 instruction (discriminator 0x14)
    const mplCoreIx = instructions.find((ix) => {
      if (accountKeys[ix.programIdIndex] !== MPL_CORE_PROGRAM) return false;
      try {
        return base58FirstByte(ix.data) === CREATE_V2_DISCRIMINATOR;
      } catch {
        return false;
      }
    });

    if (!mplCoreIx) {
      console.log("No MPL Core createV2 found, skipping:", signature.slice(0, 16));
      return res.status(200).json({ message: "Not a Bounce mint" });
    }

    const assetAddress: string = accountKeys[mplCoreIx.accounts[0]];
    const buyer: string = accountKeys[0];
    const timestamp: number = rawTx.blockTime ?? 0;

    // Claim this signature in MongoDB *before* doing slow work, so a webhook
    // retry arriving mid-processing is treated as a duplicate (no double posts).
    const client = await getClient();
    const col = client.db().collection("bounce_mints");
    const claim = await col.updateOne(
      { signature },
      {
        $setOnInsert: {
          signature,
          assetAddress,
          buyer,
          blockTime: timestamp,
          status: "processing",
          createdAt: new Date(),
        },
      },
      { upsert: true }
    );
    if (claim.upsertedCount === 0) {
      console.log("Duplicate ignored (DB):", signature.slice(0, 16));
      return res.status(200).json({ message: "Duplicate ignored" });
    }

    const { asset, image } = await resolveImage(assetAddress);
    const name: string = asset?.content?.metadata?.name ?? "Bounce NFT";

    // Only post when we have the image in hand — keeps every post consistent
    if (!image) {
      console.warn(`No image available for ${name} (${assetAddress}); not posting`);
      await col.updateOne(
        { signature },
        { $set: { name, status: "skipped_no_image" } }
      );
      return res.status(200).json({ message: "Skipped: image not available" });
    }

    console.log(`Bounce mint: ${name} | asset: ${assetAddress} | buyer: ${buyer}`);

    const caption = [
      `<b>${name} has been claimed!</b>`,
      ``,
      `📅 Claim Date`,
      `${formatDate(timestamp)}`,
      ``,
      `Claimed by`,
      `${buyer}`,
      ``,
      `🔗 <a href="https://solscan.io/token/${assetAddress}">View on Solscan</a>`,
    ].join("\n");

    const discordWebhook = process.env.BOUNCE_DISCORD_WEBHOOK;

    const results = await Promise.allSettled([
      sendTelegram(image, caption),
      discordWebhook
        ? sendDiscord(discordWebhook, name, assetAddress, image, buyer, timestamp)
        : Promise.resolve(),
    ]);

    const errors = results
      .filter((r): r is PromiseRejectedResult => r.status === "rejected")
      .map((r) => String(r.reason));
    errors.forEach((e) => console.error(e));

    await col.updateOne(
      { signature },
      {
        $set: {
          name,
          imageUrl: image.sourceUrl,
          status: errors.length ? "post_error" : "posted",
          ...(errors.length ? { errors } : {}),
        },
      }
    );

    return res.status(200).json({ message: errors.length ? "Posted with errors" : "Success" });
  } catch (err) {
    console.error("Error processing Bounce webhook:", err);
    return res.status(500).json({ error: "Internal Server Error" });
  }
}
