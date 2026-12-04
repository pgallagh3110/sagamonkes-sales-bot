import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdmin } from "../../../../../utils/adminAuth";
import { CRM_INBOX_CAP, planInbox, purgeClosed, visibleItems, type InboxItem, type InboxStatus } from "../../../../../utils/crmInbox";
import { loadAdvocatePosts, loadCommunity } from "../../../../../utils/crmSources";
import { getClient } from "../../../../../utils/mongoConnect";

function duplicateKey(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: number }).code === 11000;
}

function asItem(value: unknown): InboxItem | null {
  if (!value || typeof value !== "object") return null;
  const item = value as InboxItem;
  if (typeof item.key !== "string" || typeof item.type !== "string") return null;
  return item;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  res.setHeader("Cache-Control", "no-store");
  const client = await getClient();
  const items = client.db().collection("crm_inbox");
  const runs = client.db().collection("crm_inbox_runs");
  const now = new Date();
  const day = now.toISOString().slice(0, 10);

  if (req.method === "GET") {
    const existing = (await items.find({}).toArray()).flatMap((row) => {
      const item = asItem(row);
      return item ? [item] : [];
    });
    const run = await runs.findOne({ _id: day as never });
    let waiting = ["Spotlight a creator is waiting for Studio."];
    if (!run) {
      const [advocates, community] = await Promise.all([
        loadAdvocatePosts(),
        loadCommunity(admin.discordId),
      ]);
      const planned = planInbox({
        now,
        cap: CRM_INBOX_CAP,
        existing,
        replies: advocates.replies,
        approvals: community.approvals,
        spotlights: null,
      });
      waiting = advocates.posts
        ? planned.waiting
        : [...planned.waiting, "Reply on X is unavailable."];
      const keys = planned.items.map((item) => item.key);
      await items.deleteMany({ key: { $nin: keys } });
      for (const item of planned.items) {
        await items.updateOne({ key: item.key }, { $set: item }, { upsert: true });
      }
      try {
        await runs.insertOne({ _id: day as never, createdAt: now });
      } catch (error) {
        if (!duplicateKey(error)) throw error;
      }
    }
    const stored = (await items.find({}).toArray()).flatMap((row) => {
      const item = asItem(row);
      return item ? [item] : [];
    });
    const kept = purgeClosed(stored, now);
    if (kept.length !== stored.length) {
      const keys = kept.map((item) => item.key);
      await items.deleteMany({ key: { $nin: keys } });
    }
    return res.status(200).json({
      cap: CRM_INBOX_CAP,
      waiting,
      items: visibleItems(kept, now),
    });
  }

  if (req.method === "PATCH") {
    const key = typeof req.body?.key === "string" ? req.body.key : "";
    if (!/^(reply|approval|spotlight):[A-Za-z0-9_-]{1,40}$/.test(key)) {
      return res.status(400).json({ error: "Unknown inbox item" });
    }
    const status = req.body?.status;
    const assignee = req.body?.assignee;
    const snoozeDays = req.body?.snoozeDays;
    const update: Record<string, unknown> = {};
    if (status === "todo" || status === "done" || status === "skipped") {
      const next = status as InboxStatus;
      update.status = next;
      update.closedAt = next === "todo" ? null : now.toISOString();
      if (next === "todo") update.snoozeUntil = null;
    }
    if (typeof assignee === "string") update.assignee = assignee.trim().slice(0, 40);
    if (snoozeDays === 7) {
      update.snoozeUntil = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
      update.status = "todo";
      update.closedAt = null;
    }
    if (Object.keys(update).length === 0) return res.status(400).json({ error: "Nothing to change" });
    const result = await items.updateOne({ key }, { $set: update });
    if (result.matchedCount === 0) return res.status(404).json({ error: "Unknown inbox item" });
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: "Method Not Allowed" });
}
