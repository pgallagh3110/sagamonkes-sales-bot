import type { Db } from "mongodb";
import { SAGA_MONKE_TREE, parseTransactions, rpc, toEvent } from "../src/pages/api/activity";
import { getSettings } from "./botSettings";
import { getChannelMessages, postToChannel, webhookChannelId } from "./discordAdmin";

// Health checks for the sales bot and MonkeMerits, run every 10 minutes
// (MechaMonke calls /api/watchdog) and from the control panel. A check that
// turns "bad" posts an alert to the chosen Discord channel; it posts again
// when it's fixed, and reminds every 12 hours while it isn't.

export type Level = "ok" | "warn" | "bad";

export interface Check {
  id: string;
  area: "sales bot" | "monkemerits";
  title: string;
  level: Level;
  summary: string; // one line, shown on the panel and in alerts
  detail?: string; // what it means / what to do
  items?: { label: string; url?: string }[];
}

export interface WatchdogResult {
  checkedAt: string;
  checks: Check[];
}

export interface AlertSettings {
  enabled: boolean;
  channelId: string | null;
  updatedAt?: string;
  updatedBy?: string;
}

const HELIUS_KEY = process.env.HELIUS_KEY;
const WEBHOOK_ID = process.env.HELIUS_WEBHOOK_ID || "a59cd508-8bc7-46f2-aa24-c0f9c2fd0c6e";
const WEBHOOK_TYPES = ["NFT_SALE", "COMPRESSED_NFT_TRANSFER", "NFT_LISTING"];

const MISSED_WINDOW_S = 3 * 3600; // look for unposted sales this far back
const MISSED_GRACE_S = 10 * 60; // give the bot this long to post a sale
const STUCK_AFTER_MS = 5 * 60_000;
const IMAGE_WAIT_WARN_MS = 30 * 60_000;
const MERITS_MAX_AGE_MS = 13 * 3600_000; // the update runs every 6 hours: two missed runs
const MERITS_STUCK_MS = 60 * 60_000; // a full update takes ~8 min
const REMIND_MS = 12 * 3600_000;

const ago = (ms: number) => {
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} days`;
};

// ---- Sales bot ---------------------------------------------------------------

// Sales on the chain in the last 3 hours that the bot never saved. This is
// what caught nobody's eye on 2026-11-29 (a Tensor bid sale).
async function missedSales(db: Db, salesPaused: boolean): Promise<Check> {
  const base = { id: "missed-sales", area: "sales bot" as const, title: "Every sale posted" };
  if (salesPaused) return { ...base, level: "warn", summary: "Sales posting is paused, so missed sales aren't checked" };

  const now = Math.floor(Date.now() / 1000);
  const sigs: any[] = await rpc("getSignaturesForAddress", [SAGA_MONKE_TREE, { limit: 300 }]);
  const recent = sigs.filter((s) => !s.err && s.blockTime && s.blockTime >= now - MISSED_WINDOW_S && s.blockTime <= now - MISSED_GRACE_S);

  // Skip what's already known: saved sales/listings, and transactions an
  // earlier check found weren't sales
  const signatures = recent.map((s) => s.signature);
  const [savedSales, savedListings, seen] = await Promise.all([
    db.collection("sales").find({ signature: { $in: signatures } }).project({ signature: 1 }).toArray(),
    db.collection("listings").find({ signature: { $in: signatures } }).project({ signature: 1 }).toArray(),
    db.collection("watchdog_seen").find({ _id: { $in: signatures } as any }).project({ _id: 1 }).toArray(),
  ]);
  const known = new Set([...savedSales.map((d) => d.signature), ...savedListings.map((d) => d.signature), ...seen.map((d) => String(d._id))]);
  const unknown = signatures.filter((s) => !known.has(s));

  const missed: { signature: string; price: number; blockTime: number }[] = [];
  if (unknown.length) {
    const parsed = await parseTransactions(unknown);
    const notSales: string[] = [];
    for (const sig of unknown) {
      const ev = parsed.has(sig) ? toEvent(parsed.get(sig)) : null;
      if (ev?.kind === "sale") missed.push({ signature: sig, price: ev.price, blockTime: ev.blockTime });
      else if (parsed.has(sig)) notSales.push(sig);
    }
    if (notSales.length) {
      const expireAt = new Date(Date.now() + 24 * 3600_000);
      await db
        .collection("watchdog_seen")
        .bulkWrite(notSales.map((sig) => ({ updateOne: { filter: { _id: sig as any }, update: { $setOnInsert: { expireAt } }, upsert: true } })), { ordered: false })
        .catch(() => {});
    }
  }

  if (!missed.length) return { ...base, level: "ok", summary: `No missed sales in the last ${MISSED_WINDOW_S / 3600} hours` };
  return {
    ...base,
    level: "bad",
    summary: `${missed.length} sale${missed.length === 1 ? "" : "s"} on the chain never posted`,
    detail: "Post each one with: npx tsx --env-file=.env.local scripts/postSale.ts <first 8 characters> --post",
    items: missed.map((m) => ({ label: `${m.price} SOL, ${ago(Date.now() - m.blockTime * 1000)} ago, ${m.signature.slice(0, 8)}`, url: `https://solscan.io/tx/${m.signature}` })),
  };
}

// The bot marks a sale or listing "claimed" before posting it (so two runs
// can't post it twice) and "posted" once Discord has it. A claim left behind
// means the run was stopped part-way (Vercel's 60-second limit), either just
// before or just after the post reached Discord. So look in the channel:
// if the post is there, record it as posted; if not, it never went out and
// the bot won't retry it on its own.
async function stuckClaims(db: Db): Promise<Check> {
  const base = { id: "stuck-posts", area: "sales bot" as const, title: "Every post finished" };
  const before = new Date(Date.now() - STUCK_AFTER_MS);
  const kinds = [
    { kind: "sale", col: db.collection<any>("sales"), mint: (r: any) => r.tokenMint, webhook: process.env.DISCORD_WEBHOOK },
    { kind: "listing", col: db.collection<any>("listings"), mint: (r: any) => r.nft_id, webhook: process.env.DISCORD_WEBHOOK_2 },
  ];

  let recovered = 0;
  const missing: { kind: string; price: number; signature: string }[] = [];
  for (const k of kinds) {
    const stuck = await k.col.find({ status: "claimed", createdAt: { $lt: before } }).limit(10).toArray();
    if (!stuck.length) continue;
    const channelId = await webhookChannelId(k.webhook).catch(() => null);
    const messages = channelId ? await getChannelMessages(channelId, 100).catch(() => []) : [];
    for (const r of stuck) {
      const mint = k.mint(r);
      const claimedAt = new Date(r.createdAt).getTime();
      const post = messages.find(
        (m) => new Date(m.timestamp).getTime() >= claimedAt - 60_000 && (m.embeds ?? []).some((e: any) => mint && String(e.url ?? "").includes(mint))
      );
      if (post) {
        await k.col.updateOne(
          { _id: r._id, status: "claimed" },
          { $set: { status: "posted", postedAt: new Date(post.timestamp), recoveredBy: "watchdog" } }
        );
        recovered++;
      } else {
        missing.push({ kind: k.kind, price: r.price, signature: r.signature });
      }
    }
  }

  const fixed = recovered ? ` (${recovered} found in Discord and marked posted)` : "";
  if (!missing.length) return { ...base, level: "ok", summary: `Every post the bot started reached Discord${fixed}` };
  return {
    ...base,
    level: "bad",
    summary: `${missing.length} post${missing.length === 1 ? "" : "s"} never reached Discord${fixed}`,
    detail: "The bot was stopped part-way through posting these and won't retry them. Post a sale with: npx tsx --env-file=.env.local scripts/postSale.ts <first 8 characters> --post",
    items: missing.map((x) => ({ label: `${x.kind}, ${x.price} SOL, ${String(x.signature).slice(0, 8)}`, url: `https://solscan.io/tx/${x.signature}` })),
  };
}

async function lastRun(db: Db): Promise<Check> {
  const run = await db.collection<any>("monke_state").findOne({ _id: "saga-monke-last-run" });
  const base = { id: "last-run", area: "sales bot" as const, title: "Last run worked" };
  if (!run) return { ...base, level: "warn", summary: "No run recorded yet" };
  const when = `${ago(Date.now() - new Date(run.at).getTime())} ago`;
  if (run.ok) return { ...base, level: "ok", summary: `Last run ${when}` };
  return { ...base, level: "bad", summary: `The last run failed (${when})`, detail: String(run.error ?? "No error recorded").slice(0, 300) };
}

async function pendingImages(db: Db): Promise<Check> {
  const old = await db
    .collection("sales_pending")
    .countDocuments({ skipped: { $ne: true }, createdAt: { $lt: new Date(Date.now() - IMAGE_WAIT_WARN_MS) } });
  const base = { id: "pending-images", area: "sales bot" as const, title: "Images loading" };
  if (!old) return { ...base, level: "ok", summary: "No sale is waiting on its image" };
  return { ...base, level: "warn", summary: `${old} sale${old === 1 ? "" : "s"} waiting over 30 min for an image`, detail: "The bot retries each run and gives up after 12 tries." };
}

// Helius sends the bot every Saga Monke transaction through this webhook;
// without it the bot never runs at all
async function heliusWebhook(): Promise<Check> {
  const base = { id: "helius-webhook", area: "sales bot" as const, title: "Helius webhook connected" };
  const res = await fetch(`https://api-mainnet.helius-rpc.com/v0/webhooks/${WEBHOOK_ID}?api-key=${HELIUS_KEY}`, { signal: AbortSignal.timeout(8000) });
  if (res.status === 404 || res.status === 400) return { ...base, level: "bad", summary: "The Helius webhook is gone", detail: "The bot won't run until it's recreated." };
  if (!res.ok) throw new Error(`Helius webhooks: ${res.status}`);
  const hook = await res.json();
  const problems: string[] = [];
  if (!String(hook.webhookURL ?? "").endsWith("/api/activity")) problems.push(`it points at ${hook.webhookURL}`);
  const missingTypes = WEBHOOK_TYPES.filter((t) => !(hook.transactionTypes ?? []).includes(t) && !(hook.transactionTypes ?? []).includes("ANY"));
  if (missingTypes.length) problems.push(`it no longer listens for ${missingTypes.join(", ")}`);
  if (!(hook.accountAddresses ?? []).includes(SAGA_MONKE_TREE)) problems.push("it no longer watches the Saga Monke tree");
  if (problems.length) return { ...base, level: "bad", summary: "The Helius webhook changed", detail: `${problems.join("; ")}.` };
  return { ...base, level: "ok", summary: "Sending Saga Monke activity to the bot" };
}

function paused(settings: { salesPaused: boolean; listingsPaused: boolean }): Check {
  const what = [settings.salesPaused && "sales", settings.listingsPaused && "listings"].filter(Boolean);
  const base = { id: "paused", area: "sales bot" as const, title: "Posting switched on" };
  if (!what.length) return { ...base, level: "ok", summary: "Sales and listings are posting" };
  return { ...base, level: "warn", summary: `${what.join(" and ")} paused`, detail: "Switch it back on in sales bot → settings." };
}

// ---- MonkeMerits -----------------------------------------------------------

// The update (Coolify cron every 6 hours → merits-back /update/all) saves its
// progress in merits_status
async function meritsUpdate(db: Db): Promise<Check> {
  const s = await db.collection<any>("merits_status").findOne({ _id: "update-job" });
  const base = { id: "merits-update", area: "monkemerits" as const, title: "Daily score update" };
  if (!s) return { ...base, level: "warn", summary: "No update recorded yet" };

  if (s.running?.startedAt && Date.now() - new Date(s.running.startedAt).getTime() > MERITS_STUCK_MS) {
    return {
      ...base,
      level: "bad",
      summary: `An update started ${ago(Date.now() - new Date(s.running.startedAt).getTime())} ago and never finished`,
      detail: "merits-back probably restarted mid-update. It will run again at the next scheduled run (every 6 hours), or restart the scheduled task in Coolify.",
    };
  }
  const stoppedBy: string[] = s.last?.result?.problems ?? [];
  if (s.last && !s.last.ok && s.last.result?.published === false && stoppedBy.length) {
    return {
      ...base,
      level: "bad",
      summary: "The last update was stopped by its safety checks; live scores weren't changed",
      detail: `It found: ${stoppedBy.join("; ")}. If that's expected (a deliberate scoring change), run the update with ?force=1; otherwise check the merits-back logs in Coolify.`,
    };
  }
  if (s.last && !s.last.ok) {
    const failed: string[] = s.last.result?.failed ?? [];
    return {
      ...base,
      level: "bad",
      summary: `The last update (${s.last.job}) failed`,
      detail: failed.length ? `These didn't update: ${failed.join(", ")}. See the merits-back logs in Coolify.` : "See the merits-back logs in Coolify.",
    };
  }
  const updatedAt = s.scoresUpdatedAt ?? (s.last?.ok && ["all", "leaderboard"].includes(s.last.job) ? s.last.finishedAt : null);
  if (!updatedAt) return { ...base, level: "warn", summary: "No full update recorded yet" };
  const age = Date.now() - new Date(updatedAt).getTime();
  if (age > MERITS_MAX_AGE_MS) {
    return { ...base, level: "bad", summary: `Scores haven't updated for ${ago(age)}`, detail: "The 6-hourly cron may have stopped. Check the scheduled task in Coolify." };
  }
  return { ...base, level: "ok", summary: `Scores updated ${ago(age)} ago${s.running ? "; an update is running now" : ""}` };
}

// ---- Running the checks ----------------------------------------------------

// A check that throws shows as a warning rather than stopping the others
async function safely(id: string, area: Check["area"], title: string, fn: () => Promise<Check>): Promise<Check> {
  try {
    return await fn();
  } catch (err: any) {
    console.error(`Watchdog check ${id} failed:`, err);
    return { id, area, title, level: "warn", summary: "Couldn't check this time", detail: String(err?.message ?? err).slice(0, 200) };
  }
}

export async function runChecks(db: Db): Promise<WatchdogResult> {
  // Remembered non-sales expire after a day
  await db.collection("watchdog_seen").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
  const settings = await getSettings(db);
  const checks = await Promise.all([
    safely("missed-sales", "sales bot", "Every sale posted", () => missedSales(db, settings.salesPaused)),
    safely("stuck-posts", "sales bot", "Every post finished", () => stuckClaims(db)),
    safely("last-run", "sales bot", "Last run worked", () => lastRun(db)),
    safely("helius-webhook", "sales bot", "Helius webhook connected", () => heliusWebhook()),
    safely("pending-images", "sales bot", "Images loading", () => pendingImages(db)),
    Promise.resolve(paused(settings)),
    safely("merits-update", "monkemerits", "Daily score update", () => meritsUpdate(db)),
  ]);
  const result = { checkedAt: new Date().toISOString(), checks };
  await db.collection<any>("watchdog").updateOne({ _id: "last" }, { $set: result }, { upsert: true });
  return result;
}

export async function lastResult(db: Db): Promise<WatchdogResult | null> {
  const doc = await db.collection<any>("watchdog").findOne({ _id: "last" });
  return doc ? { checkedAt: doc.checkedAt, checks: doc.checks } : null;
}

// ---- Alerts ------------------------------------------------------------------

export async function getAlertSettings(db: Db): Promise<AlertSettings> {
  const doc = await db.collection<any>("watchdog").findOne({ _id: "alert-settings" });
  return { enabled: !!doc?.enabled, channelId: doc?.channelId ?? null, updatedAt: doc?.updatedAt, updatedBy: doc?.updatedBy };
}

export async function saveAlertSettings(db: Db, s: { enabled: boolean; channelId: string | null }, by: string) {
  await db
    .collection<any>("watchdog")
    .updateOne({ _id: "alert-settings" }, { $set: { enabled: s.enabled, channelId: s.channelId, updatedAt: new Date().toISOString(), updatedBy: by } }, { upsert: true });
}

const COLORS = { bad: 0xf87171, ok: 0x00ffb2, info: 0x9ca3af };
const PANEL_URL = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "") + "/admin";

function alertEmbed(c: Check, kind: "new" | "reminder" | "fixed") {
  const title = kind === "fixed" ? `Fixed: ${c.title.toLowerCase()}` : `${kind === "reminder" ? "Still a problem" : "Problem"}: ${c.summary}`;
  const lines = kind === "fixed" ? [c.summary] : [c.detail, ...(c.items ?? []).slice(0, 8).map((i) => (i.url ? `• [${i.label}](${i.url})` : `• ${i.label}`))];
  return {
    title,
    description: lines.filter(Boolean).join("\n").slice(0, 3500) || undefined,
    color: kind === "fixed" ? COLORS.ok : COLORS.bad,
    footer: { text: `${c.area} · monke control` },
    url: PANEL_URL.startsWith("http") ? PANEL_URL : undefined,
    timestamp: new Date().toISOString(),
  };
}

// Posts what changed since the last run: new problems, fixes, and a
// reminder every 12 hours for anything still broken. Warnings aren't posted.
export async function sendAlerts(db: Db, result: WatchdogResult) {
  const settings = await getAlertSettings(db);
  const stateCol = db.collection<any>("watchdog_alerts");
  const states = new Map((await stateCol.find({}).toArray()).map((s) => [s._id, s]));
  const now = Date.now();
  const sent: string[] = [];

  for (const c of result.checks) {
    const prev = states.get(c.id);
    const wasBad = prev?.level === "bad";
    let kind: "new" | "reminder" | "fixed" | null = null;
    if (c.level === "bad" && !wasBad) kind = "new";
    else if (c.level === "bad" && now - new Date(prev.notifiedAt ?? 0).getTime() > REMIND_MS) kind = "reminder";
    else if (c.level === "ok" && wasBad) kind = "fixed";
    // A check that couldn't run keeps its old state

    if (kind && settings.enabled && settings.channelId) {
      try {
        await postToChannel(settings.channelId, { embeds: [alertEmbed(c, kind)] });
        sent.push(`${kind}:${c.id}`);
      } catch (err) {
        console.error(`Alert for ${c.id} not sent:`, err);
        continue; // try again next run
      }
    }
    if (c.level === "bad" || c.level === "ok") {
      await stateCol.updateOne(
        { _id: c.id },
        { $set: { level: c.level, ...(kind && kind !== "fixed" ? { notifiedAt: new Date() } : {}), ...(kind === "new" ? { since: new Date() } : {}) } },
        { upsert: true }
      );
    }
  }
  return sent;
}

export async function sendTestAlert(channelId: string, by: string) {
  await postToChannel(channelId, {
    embeds: [
      {
        title: "Test alert",
        description: `Alerts from monke control will appear here. Sent by ${by}.`,
        color: COLORS.info,
        footer: { text: "monke control" },
        timestamp: new Date().toISOString(),
      },
    ],
  });
}
