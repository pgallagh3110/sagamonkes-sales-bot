import crypto from "crypto";

export type BotHttpResult =
  | { status: number; body: Record<string, unknown> };

export interface BotRequest {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface BotDeps {
  now?: () => Date;
  getDb: () => Promise<{ collection: (name: string) => any }>;
  lastResult: (db: any) => Promise<{
    checkedAt: string;
    checks: { id: string; level: string; summary?: string; detail?: string }[];
  } | null>;
  loadBounceWeekly: () => Promise<{
    state: string;
    report: null | {
      weeks?: {
        weekStart: string;
        partial?: boolean;
        activeWalletPlayers?: number | null;
        returningWalletPlayers?: number | null;
        buyers?: number | null;
      }[];
    };
  }>;
  signalGet: (path: string, operatorId: string) => Promise<{ ok: boolean; status: number; body: any }>;
  signalPause: (reason: string, operatorId: string) => Promise<{ ok: boolean; status: number; body: any }>;
  communityApplications: (
    state: string,
    operatorId: string,
  ) => Promise<{ ok: boolean; status: number; body: any }>;
  botKey?: string;
  operatorIds?: string[];
}

function header(req: BotRequest, name: string): string {
  const raw = req.headers[name] ?? req.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return (raw[0] ?? "").trim();
  return typeof raw === "string" ? raw.trim() : "";
}

function sameSecret(a: string, b: string): boolean {
  const left = crypto.createHash("sha256").update(a).digest();
  const right = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(left, right);
}

export function parseOperatorIds(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => /^\d{17,20}$/.test(id));
}

export function authorizeBot(
  req: BotRequest,
  botKey = process.env.CONTROL_BOT_KEY?.trim() ?? "",
  operatorIds = parseOperatorIds(process.env.OPERATOR_DISCORD_IDS),
): BotHttpResult | { ok: true; operatorId: string } {
  if (!botKey || botKey.length < 32) {
    return { status: 503, body: { error: "CONTROL_BOT_KEY is not set" } };
  }
  const presented = header(req, "authorization").replace(/^Bearer\s+/i, "").trim();
  if (!presented || !sameSecret(presented, botKey)) {
    return { status: 401, body: { error: "Unauthorized" } };
  }
  const operatorId = header(req, "x-operator-id");
  if (!operatorId || !operatorIds.includes(operatorId)) {
    return { status: 403, body: { error: "Operator not allowed" } };
  }
  return { ok: true, operatorId };
}

function asOf(now: Date): string {
  return now.toISOString();
}

function ageMs(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, now.getTime() - t);
}

export async function handleBotRequest(req: BotRequest, deps: BotDeps): Promise<BotHttpResult> {
  const now = deps.now?.() ?? new Date();
  const auth = authorizeBot(req, deps.botKey, deps.operatorIds);
  if (!("ok" in auth)) return auth;
  const { operatorId } = auth;
  const method = req.method.toUpperCase();
  const path = req.path.replace(/^\/+|\/+$/g, "");

  if (method === "GET" && path === "summary/health") {
    const db = await deps.getDb();
    const stored = await deps.lastResult(db);
    return {
      status: 200,
      body: {
        asOf: stored?.checkedAt ?? asOf(now),
        checks: (stored?.checks ?? []).map((check) => ({
          id: check.id,
          state: check.level === "ok" ? "ok" : check.level === "bad" ? "bad" : "unknown",
          detail: (check.summary || check.detail || "").slice(0, 160),
        })),
        checkedAt: stored?.checkedAt ?? null,
      },
    };
  }

  if (method === "GET" && path === "summary/signal") {
    const [status, jobs] = await Promise.all([
      deps.signalGet("status", operatorId),
      deps.signalGet("jobs", operatorId),
    ]);
    if (!status.ok) {
      return { status: status.status >= 500 ? 502 : status.status, body: { error: "Couldn't read MonkeSignal status" } };
    }
    const body = status.body ?? {};
    const jobItems = Array.isArray(jobs.body?.items)
      ? jobs.body.items
      : Array.isArray(jobs.body?.jobs)
        ? jobs.body.jobs
        : [];
    const polls = jobItems
      .filter((job: any) => String(job?.kind ?? job?.type ?? job?.name ?? "").toLowerCase().includes("poll")
        || String(job?.stream ?? "").length > 0
        || String(job?.job ?? "").toLowerCase().includes("poll"))
      .slice(0, 5)
      .map((job: any) => ({
        at: job.finishedAt ?? job.updatedAt ?? job.startedAt ?? null,
        state: job.state ?? job.status ?? "unknown",
        newPosts: typeof job.newPosts === "number" ? job.newPosts : (typeof job.posts === "number" ? job.posts : null),
        error: typeof job.error === "string" ? job.error.slice(0, 160) : null,
      }));
    return {
      status: 200,
      body: {
        asOf: asOf(now),
        enabled: body.enabled !== false,
        paused: Boolean(body.paused ?? body.pause?.active),
        lastSuccessfulRun: body.lastSuccessfulRun ?? body.lastSuccessAt ?? null,
        classificationQueue: typeof body.classificationQueue === "number"
          ? body.classificationQueue
          : (typeof body.pendingClassification === "number" ? body.pendingClassification : null),
        recentPolls: polls,
      },
    };
  }

  if (method === "GET" && path === "summary/credits") {
    const [status, usage] = await Promise.all([
      deps.signalGet("status", operatorId),
      deps.signalGet("usage?period=day", operatorId),
    ]);
    if (!status.ok && !usage.ok) {
      return { status: 502, body: { error: "Couldn't read MonkeSignal spend" } };
    }
    const statusBody = status.body ?? {};
    const usageBody = usage.body ?? {};
    return {
      status: 200,
      body: {
        asOf: asOf(now),
        note: "MonkeSignal's own count, not SocialData's balance",
        spentTodayMicroUsd: usageBody.spentMicroUsd ?? usageBody.day?.spentMicroUsd ?? statusBody.spentTodayMicroUsd ?? null,
        spentMonthMicroUsd: usageBody.month?.spentMicroUsd ?? statusBody.spentMonthMicroUsd ?? null,
        dayCapMicroUsd: usageBody.day?.limitMicroUsd ?? statusBody.dayCapMicroUsd ?? null,
        monthCapMicroUsd: usageBody.month?.limitMicroUsd ?? statusBody.monthCapMicroUsd ?? null,
        reservedMicroUsd: usageBody.reservedMicroUsd ?? statusBody.reservedMicroUsd ?? null,
      },
    };
  }

  if (method === "GET" && path === "summary/approvals") {
    const pending = await deps.communityApplications("pending_review", operatorId);
    if (!pending.ok) {
      return { status: pending.status >= 500 ? 502 : pending.status, body: { error: "Couldn't read community approvals" } };
    }
    const items = Array.isArray(pending.body?.items)
      ? pending.body.items
      : Array.isArray(pending.body?.applications)
        ? pending.body.applications
        : [];
    const oldest = items
      .map((item: any) => item.submittedAt ?? item.createdAt ?? item.openedAt ?? null)
      .filter(Boolean)
      .sort()[0] ?? null;
    return {
      status: 200,
      body: {
        asOf: asOf(now),
        waiting: items.length,
        oldestAgeMs: ageMs(oldest, now),
        byState: { pending_review: items.length },
        controlUrl: "/admin?tab=signal-community",
      },
    };
  }

  if (method === "GET" && path === "summary/merits") {
    const db = await deps.getDb();
    const [status, rules] = await Promise.all([
      db.collection("merits_status").findOne({ _id: "update-job" }),
      db.collection("merits_rules").findOne({ _id: "current" }),
    ]);
    const last = status?.last ?? null;
    return {
      status: 200,
      body: {
        asOf: asOf(now),
        running: Boolean(status?.running),
        lastRun: last
          ? {
              job: last.job ?? null,
              ok: last.ok ?? null,
              finishedAt: last.finishedAt ?? null,
              failedSteps: Array.isArray(last.result?.failed) ? last.result.failed.slice(0, 8) : [],
            }
          : null,
        pointsTableVersion: typeof rules?.version === "number" ? rules.version : null,
      },
    };
  }

  if (method === "GET" && path === "summary/bounce") {
    const bounce = await deps.loadBounceWeekly();
    const weeks = bounce.report?.weeks ?? [];
    const complete = weeks.find((week) => !week.partial) ?? null;
    return {
      status: 200,
      body: {
        asOf: asOf(now),
        state: bounce.state,
        weekStart: complete?.weekStart ?? null,
        players: complete?.activeWalletPlayers ?? null,
        returning: complete?.returningWalletPlayers ?? null,
        buyers: complete?.buyers ?? null,
      },
    };
  }

  if (method === "POST" && path === "pause/signal") {
    const reason = typeof (req.body as any)?.reason === "string" ? (req.body as any).reason.trim() : "";
    if (reason.length < 5 || reason.length > 500) {
      return { status: 400, body: { error: "Pause needs a reason between 5 and 500 characters" } };
    }
    const paused = await deps.signalPause(`[discord] ${reason}`, operatorId);
    if (!paused.ok) {
      return { status: paused.status >= 500 ? 502 : paused.status, body: { error: "Couldn't pause MonkeSignal" } };
    }
    return {
      status: 200,
      body: {
        asOf: asOf(now),
        paused: true,
        reason,
      },
    };
  }

  return { status: 404, body: { error: "Unknown bot route" } };
}
