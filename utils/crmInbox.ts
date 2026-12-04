export const CRM_INBOX_CAP = 12;
export const SKIP_QUIET_MS = 30 * 24 * 60 * 60 * 1000;
export const CLOSE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

export type InboxType = "reply_on_x" | "community_approval" | "spotlight_creator";
export type InboxStatus = "todo" | "done" | "skipped";

export interface InboxItem {
  key: string;
  type: InboxType;
  who: string;
  what: string;
  why: string;
  action: string;
  link: string;
  assignee: string;
  status: InboxStatus;
  snoozeUntil: string | null;
  openedAt: string;
  closedAt: string | null;
}

export interface ReplySource {
  postId: string;
  actorId: string;
}

export interface ApprovalSource {
  caseId: string;
}

export interface SpotlightSource {
  creationId: string;
  wallet: string;
}

function postLink(postId: string): string {
  return `https://x.com/i/status/${postId}`;
}

function within(iso: string | null, now: Date, windowMs: number): boolean {
  if (!iso) return false;
  const time = new Date(iso).getTime();
  return !Number.isNaN(time) && now.getTime() - time < windowMs;
}

export function purgeClosed(items: InboxItem[], now: Date): InboxItem[] {
  return items.filter((item) => !item.closedAt || within(item.closedAt, now, CLOSE_RETENTION_MS));
}

export function planInbox(input: {
  now: Date;
  cap: number;
  existing: InboxItem[];
  replies: ReplySource[];
  approvals: ApprovalSource[];
  spotlights: SpotlightSource[] | null;
}): { items: InboxItem[]; waiting: string[] } {
  const cap = Math.min(15, Math.max(5, input.cap));
  const kept = purgeClosed(input.existing, input.now);
  const byKey = new Map(kept.map((item) => [item.key, item]));
  const waiting = input.spotlights === null ? ["Spotlight a creator is waiting for Studio."] : [];
  const candidates: InboxItem[] = [];

  for (const reply of input.replies) {
    if (!/^\d{1,25}$/.test(reply.postId) || !/^\d{1,25}$/.test(reply.actorId)) continue;
    candidates.push({
      key: `reply:${reply.postId}`,
      type: "reply_on_x",
      who: reply.actorId,
      what: "Eligible post, not yet thanked",
      why: "The post is eligible and has no open thanks.",
      action: "Open the post and write the reply yourself.",
      link: postLink(reply.postId),
      assignee: "",
      status: "todo",
      snoozeUntil: null,
      openedAt: input.now.toISOString(),
      closedAt: null,
    });
  }
  for (const approval of input.approvals) {
    if (!approval.caseId.trim()) continue;
    candidates.push({
      key: `approval:${approval.caseId}`,
      type: "community_approval",
      who: approval.caseId,
      what: "Community approval waiting",
      why: "The application is still pending review.",
      action: "Open the case and decide it.",
      link: "/admin?tab=signal-community",
      assignee: "",
      status: "todo",
      snoozeUntil: null,
      openedAt: input.now.toISOString(),
      closedAt: null,
    });
  }
  for (const spotlight of input.spotlights ?? []) {
    if (!spotlight.creationId.trim() || !spotlight.wallet.trim()) continue;
    candidates.push({
      key: `spotlight:${spotlight.creationId}`,
      type: "spotlight_creator",
      who: spotlight.wallet,
      what: "Spotlight a creator",
      why: "A completed Studio creation in the period.",
      action: "Consider it for the Wednesday showcase.",
      link: "",
      assignee: "",
      status: "todo",
      snoozeUntil: null,
      openedAt: input.now.toISOString(),
      closedAt: null,
    });
  }

  const open = kept.filter((item) => item.status === "todo").length;
  let room = Math.max(0, cap - open);
  for (const candidate of candidates) {
    const current = byKey.get(candidate.key);
    if (!current) {
      if (room <= 0) continue;
      byKey.set(candidate.key, candidate);
      room -= 1;
      continue;
    }
    if (current.status === "done") continue;
    if (current.status === "skipped" && within(current.closedAt, input.now, SKIP_QUIET_MS)) continue;
    if (current.status === "skipped") {
      byKey.set(candidate.key, { ...candidate, assignee: current.assignee });
    }
  }

  return { items: [...byKey.values()], waiting };
}

export function visibleItems(items: InboxItem[], now: Date): InboxItem[] {
  return items.filter((item) => {
    if (item.status !== "todo") return false;
    if (!item.snoozeUntil) return true;
    return new Date(item.snoozeUntil).getTime() <= now.getTime();
  });
}
