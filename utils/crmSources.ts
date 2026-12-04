import { randomUUID } from "crypto";
import type { MongoClient } from "mongodb";
import { planCommunityReview } from "./communityReview";
import type { AdvocatePost, CommunityApproval, HolderLink, ObservedSale } from "./crmAudiences";
import type { ApprovalSource, ReplySource } from "./crmInbox";

function signalBase(): { base: string; token: string } | null {
  const base = (process.env.MONKESIGNAL_BASE_URL ?? "").trim().replace(/\/$/, "");
  const token = (process.env.MONKESIGNAL_ADMIN_READ_TOKEN ?? process.env.MONKESIGNAL_ADMIN_CONTROL_TOKEN ?? "").trim();
  return base && token ? { base, token } : null;
}

export async function loadAdvocatePosts(): Promise<{ posts: AdvocatePost[] | null; replies: ReplySource[] }> {
  const service = signalBase();
  if (!service) return { posts: null, replies: [] };
  try {
    const response = await fetch(`${service.base}/api/v1/admin/crm/advocates`, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${service.token}`,
        "x-monkesignal-actor": "discord:crm",
        "x-request-id": randomUUID(),
      },
      signal: AbortSignal.timeout(8_000),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body || typeof body !== "object" || !Array.isArray(body.posts) || body.truncated === true) {
      return { posts: null, replies: [] };
    }
    const posts = (body.posts as unknown[]).flatMap((post) => {
      if (!post || typeof post !== "object") return [];
      const record = post as { actorId?: unknown; postId?: unknown; at?: unknown };
      if (typeof record.actorId !== "string" || typeof record.postId !== "string" || typeof record.at !== "string") {
        return [];
      }
      return [{ actorId: record.actorId, postId: record.postId, at: record.at }];
    });
    return {
      posts,
      replies: posts.map((post) => ({ postId: post.postId, actorId: post.actorId })),
    };
  } catch {
    return { posts: null, replies: [] };
  }
}

export async function loadHolders(client: MongoClient): Promise<HolderLink[] | null> {
  try {
    const rows = await client
      .db()
      .collection("meritsmerits")
      .find({ totalMonkes: { $gt: 0 } })
      .project({ defaultWallet: 1, twitterId: 1, totalMonkes: 1 })
      .toArray();
    return rows.map((row) => ({
      wallet: typeof row.defaultWallet === "string" ? row.defaultWallet : null,
      twitterId: typeof row.twitterId === "string" ? row.twitterId : null,
      totalMonkes: typeof row.totalMonkes === "number" ? row.totalMonkes : 0,
    }));
  } catch {
    return null;
  }
}

export async function loadSales(client: MongoClient, since: Date): Promise<{ sales: ObservedSale[] | null; missingBuyer: number | null }> {
  try {
    const sales = client.db().collection("sales");
    const [rows, missingBuyer] = await Promise.all([
      sales
        .aggregate<{ _id: string; first: Date }>([
          { $match: { buyer: { $type: "string", $ne: "" }, createdAt: { $type: "date" } } },
          { $group: { _id: "$buyer", first: { $min: "$createdAt" } } },
        ])
        .toArray(),
      sales.countDocuments({
        createdAt: { $gte: since },
        $or: [{ buyer: { $exists: false } }, { buyer: null }, { buyer: "" }],
      }),
    ]);
    return {
      sales: rows.flatMap((row) =>
        row.first instanceof Date ? [{ wallet: row._id, at: row.first.toISOString() }] : [],
      ),
      missingBuyer,
    };
  } catch {
    return { sales: null, missingBuyer: null };
  }
}

async function communityPage(actorId: string, state: string, after?: string): Promise<{ cases: CommunityApproval[]; next: string | null } | null> {
  const plan = planCommunityReview({
    method: "GET",
    segments: ["applications"],
    query: { state, limit: "100", ...(after ? { after } : {}) },
    body: undefined,
    actorId,
    baseUrl: process.env.MONKEVISION_BASE_URL ?? "",
    token: process.env.MONKEVISION_COMMUNITY_REVIEW_KEY ?? "",
  });
  if (!plan.ok) return null;
  try {
    const response = await fetch(plan.url, {
      method: "GET",
      headers: plan.headers,
      signal: AbortSignal.timeout(8_000),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body || typeof body !== "object" || !Array.isArray(body.applications)) return null;
    const cases = body.applications.flatMap((item: unknown) => {
      if (!item || typeof item !== "object") return [];
      const record = item as { caseId?: unknown; _id?: unknown; state?: unknown };
      const caseId = typeof record.caseId === "string" ? record.caseId : typeof record._id === "string" ? record._id : "";
      const itemState = typeof record.state === "string" ? record.state : "";
      return caseId ? [{ caseId, state: itemState }] : [];
    });
    const next = typeof body.nextAfter === "string" ? body.nextAfter : null;
    return { cases, next };
  } catch {
    return null;
  }
}

export async function loadCommunity(actorId: string): Promise<{ cases: CommunityApproval[] | null; approvals: ApprovalSource[] }> {
  const pending = await communityPage(actorId, "pending_review");
  let after: string | null = null;
  const approved: CommunityApproval[] = [];
  for (let page = 0; page < 5; page += 1) {
    const result = await communityPage(actorId, "approved_active", after ?? undefined);
    if (!result) return { cases: null, approvals: pending?.cases.map((item) => ({ caseId: item.caseId })) ?? [] };
    approved.push(...result.cases);
    if (!result.next) return { cases: approved, approvals: pending?.cases.map((item) => ({ caseId: item.caseId })) ?? [] };
    after = result.next;
  }
  return { cases: null, approvals: pending?.cases.map((item) => ({ caseId: item.caseId })) ?? [] };
}

export type DiscordCountMode = "except" | "only";
export const HOLDER_ROLE_ID_DEFAULT = "1195572181724303461";

export function cleanDiscordMode(value: unknown): DiscordCountMode | null {
  return value === "except" || value === "only" ? value : null;
}

export function cleanDiscordRoleId(value: unknown): string | null {
  return typeof value === "string" && /^\d{17,20}$/.test(value) ? value : null;
}

export interface DiscordChannelChoice {
  id: string;
  name: string;
  kind: "text" | "voice";
}

export async function loadDiscord(client: MongoClient): Promise<{
  enabled: boolean;
  mode: DiscordCountMode | null;
  channelIds: string[];
  holderRoleId: string | null;
  current: string[] | null;
  previous: string[] | null;
  /** Holder messages counted so far this week (all holders together); null when unknown. */
  messagesThisWeek: number | null;
  waitingCoverage: string;
  unavailableReason: string | null;
}> {
  const settings = await client.db().collection("crm_settings").findOne({ _id: "discord-channels" as never });
  const mode = cleanDiscordMode(settings?.mode);
  const holderRoleId = cleanDiscordRoleId(settings?.holderRoleId);
  const stored = settings?.channelIds;
  const channelIds = Array.isArray(stored)
    ? stored.filter((id: unknown): id is string => typeof id === "string")
    : [];
  const waitingCoverage = !holderRoleId
    ? "off until a holder role is saved"
    : mode === "only"
      ? "off until channels are chosen"
      : "off until a mode is saved";
  const enabled = Boolean(holderRoleId) && (mode === "except" || (mode === "only" && channelIds.length > 0));
  if (!enabled) {
    return { enabled: false, mode, channelIds, holderRoleId, current: null, previous: null, messagesThisWeek: null, waitingCoverage, unavailableReason: null };
  }
  try {
    const now = new Date();
    const current = weekStart(now);
    const previous = weekStart(new Date(current.getTime() - 7 * 24 * 60 * 60 * 1000));
    const rows = await client
      .db()
      .collection("discord_weekly")
      .find({ week: { $in: [current.toISOString().slice(0, 10), previous.toISOString().slice(0, 10)] } })
      .project({ userId: 1, week: 1, count: 1 })
      .toArray();
    const currentIds = new Set<string>();
    const previousIds = new Set<string>();
    let messagesThisWeek = 0;
    for (const row of rows) {
      if (typeof row.userId !== "string" || typeof row.count !== "number" || row.count < 1) continue;
      if (row.week === current.toISOString().slice(0, 10)) {
        currentIds.add(row.userId);
        messagesThisWeek += row.count;
      }
      if (row.week === previous.toISOString().slice(0, 10)) previousIds.add(row.userId);
    }
    return {
      enabled: true,
      mode,
      channelIds,
      holderRoleId,
      current: [...currentIds],
      previous: [...previousIds],
      messagesThisWeek,
      waitingCoverage,
      unavailableReason: null,
    };
  } catch (error) {
    const name = error instanceof Error && error.name ? error.name : "ReadError";
    return { enabled: true, mode, channelIds, holderRoleId, current: null, previous: null, messagesThisWeek: null, waitingCoverage, unavailableReason: name };
  }
}

export async function loadDiscordChannelChoices(client: MongoClient): Promise<DiscordChannelChoice[] | null> {
  try {
    const doc = await client.db().collection("discord_channel_directory").findOne({ _id: "guild" as never });
    if (!doc || !Array.isArray(doc.channels)) return [];
    return doc.channels.flatMap((channel: { id?: unknown; name?: unknown; kind?: unknown }) => {
      if (typeof channel?.id !== "string" || !/^\d{17,20}$/.test(channel.id)) return [];
      if (typeof channel.name !== "string" || !channel.name.trim() || channel.kind === "voice") return [];
      return [{ id: channel.id, name: channel.name.trim(), kind: "text" as const }];
    });
  } catch {
    return null;
  }
}

export interface DiscordWeekTotal {
  week: string;
  contributors: number;
  returning: number;
  messages: number;
}

export async function loadDiscordHistory(client: MongoClient): Promise<DiscordWeekTotal[] | null> {
  try {
    const rows = await client
      .db()
      .collection("discord_weekly_totals")
      .find({})
      .project({ _id: 0, week: 1, contributors: 1, returning: 1, messages: 1 })
      .sort({ week: -1 })
      .limit(52)
      .toArray();
    return rows.flatMap((row) => {
      if (typeof row.week !== "string") return [];
      if (typeof row.contributors !== "number" || typeof row.returning !== "number" || typeof row.messages !== "number") {
        return [];
      }
      return [{
        week: row.week,
        contributors: row.contributors,
        returning: row.returning,
        messages: row.messages,
      }];
    });
  } catch {
    return null;
  }
}

function weekStart(now: Date): Date {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const monday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - monday);
  return date;
}

export function cleanChannelIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const ids = value.filter((id): id is string => typeof id === "string" && /^\d{17,20}$/.test(id));
  return ids.length === value.length && ids.length <= 30 ? [...new Set(ids)] : null;
}
