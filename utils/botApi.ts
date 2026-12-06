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
    const jobItems = Array.isArray(jobs.body?.jobs) ? jobs.body.jobs : [];
    const polls = jobItems
      .filter((job: any) => job?.type === "poll")
      .slice(0, 5)
      .map((job: any) => {
        const streams = Array.isArray(job?.counters?.summary?.streams)
          ? job.counters.summary.streams
          : [];
        const observed = streams.reduce(
          (sum: number, stream: any) => sum + (typeof stream?.observed === "number" ? stream.observed : 0),
          0,
        );
        const streamError = streams.find((stream: any) => typeof stream?.error === "string" && stream.error)?.error;
        const error =
          typeof streamError === "string"
            ? streamError.slice(0, 160)
            : typeof job?.errorMessage === "string"
              ? job.errorMessage.slice(0, 160)
              : null;
        return {
          at: typeof job?.createdAt === "string" ? job.createdAt : null,
          state: typeof job?.state === "string" ? job.state : "unknown",
          newPosts: streams.length ? observed : null,
          error,
        };
      });
    return {
      status: 200,
      body: {
        asOf: typeof body.asOf === "string" ? body.asOf : asOf(now),
        enabled: Boolean(body.enabled),
        paused: Boolean(body.emergencyPaused),
        lastSuccessfulRun: typeof body.lastSuccessfulRun === "string" ? body.lastSuccessfulRun : null,
        classificationQueue: typeof body.queues?.pending === "number" ? body.queues.pending : null,
        failedQueue: typeof body.queues?.failed === "number" ? body.queues.failed : null,
        recentPolls: polls,
      },
    };
  }

  if (method === "GET" && path === "summary/credits") {
    const [status, settings] = await Promise.all([
      deps.signalGet("status", operatorId),
      deps.signalGet("settings", operatorId),
    ]);
    if (!status.ok) {
      return { status: status.status >= 500 ? 502 : status.status, body: { error: "Couldn't read MonkeSignal spend" } };
    }
    if (!settings.ok) {
      return { status: settings.status >= 500 ? 502 : settings.status, body: { error: "Couldn't read MonkeSignal caps" } };
    }
    const statusBody = status.body ?? {};
    const caps = settings.body?.settings ?? {};
    return {
      status: 200,
      body: {
        asOf: typeof statusBody.asOf === "string" ? statusBody.asOf : asOf(now),
        note: "MonkeSignal's own count, not SocialData's balance",
        spentTodayMicroUsd: typeof statusBody.usage?.todayMicroUsd === "number" ? statusBody.usage.todayMicroUsd : null,
        spentMonthMicroUsd: typeof statusBody.usage?.monthMicroUsd === "number" ? statusBody.usage.monthMicroUsd : null,
        dayCapMicroUsd: typeof caps.dailyBudgetMicroUsd === "number" ? caps.dailyBudgetMicroUsd : null,
        monthCapMicroUsd: typeof caps.monthlyBudgetMicroUsd === "number" ? caps.monthlyBudgetMicroUsd : null,
        runCapMicroUsd: typeof caps.runBudgetMicroUsd === "number" ? caps.runBudgetMicroUsd : null,
      },
    };
  }

  if (method === "GET" && path === "summary/approvals") {
    const pending = await deps.communityApplications("pending_review", operatorId);
    if (!pending.ok) {
      if (pending.status === 403) {
        return {
          status: 403,
          body: { error: "you're not set up as a reviewer in MonkeVision" },
        };
      }
      return {
        status: pending.status >= 500 ? 502 : pending.status,
        body: { error: "Couldn't read community approvals" },
      };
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
    // report.weeks is oldest-first; take the latest complete week.
    const weeks = bounce.report?.weeks ?? [];
    let complete: (typeof weeks)[number] | null = null;
    for (let i = weeks.length - 1; i >= 0; i -= 1) {
      if (!weeks[i]?.partial) {
        complete = weeks[i] ?? null;
        break;
      }
    }
    const bounceMetric = (value: number | null | undefined): number | "not recorded" | null => {
      if (!complete) return null;
      return typeof value === "number" ? value : "not recorded";
    };
    return {
      status: 200,
      body: {
        asOf: asOf(now),
        state: bounce.state,
        weekStart: complete?.weekStart ?? null,
        players: bounceMetric(complete?.activeWalletPlayers),
        returning: bounceMetric(complete?.returningWalletPlayers),
        buyers: bounceMetric(complete?.buyers),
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
