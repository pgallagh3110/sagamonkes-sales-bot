const CACHE_MS = 60 * 60 * 1000;

export interface BounceWeek {
  weekStart: string;
  partial: boolean;
  newDevices: number | null;
  newWalletPlayers: number | null;
  newWalletPlayersReturnedNextWeek: number | null;
  activeWalletPlayers: number | null;
  returningWalletPlayers: number | null;
  buyers: number | null;
  firstTimeBuyers: number | null;
}

export interface BounceWeeklyReport {
  generatedAt: string;
  sessionsSince: string | null;
  weeks: BounceWeek[];
  coverage: string[];
}

export interface BounceFunnelRow {
  weekStart: string;
  partial: boolean;
  newDevices: number | null;
  newWalletPlayers: number | null;
  returnedNextWeek: number | null;
  activeWalletPlayers: number | null;
  returningWalletPlayers: number | null;
  buyers: number | null;
  firstTimeBuyers: number | null;
}

function funnelRows(report: BounceWeeklyReport): BounceFunnelRow[] {
  return [...report.weeks]
    .sort((left, right) => right.weekStart.localeCompare(left.weekStart))
    .map((week) => ({
      weekStart: week.weekStart,
      partial: week.partial,
      newDevices: week.newDevices,
      newWalletPlayers: week.newWalletPlayers,
      returnedNextWeek: week.newWalletPlayersReturnedNextWeek,
      activeWalletPlayers: week.activeWalletPlayers,
      returningWalletPlayers: week.returningWalletPlayers,
      buyers: week.buyers,
      firstTimeBuyers: week.firstTimeBuyers,
    }));
}

let cached: { at: number; report: BounceWeeklyReport } | null = null;

export function resetBounceCacheForTests(): void {
  cached = null;
}

function countOrNull(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return undefined;
}

function weekOrNull(value: unknown): BounceWeek | null {
  if (!value || typeof value !== "object") return null;
  const week = value as Record<string, unknown>;
  if (typeof week.weekStart !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(week.weekStart)) return null;
  if (typeof week.partial !== "boolean") return null;
  const counts = [
    countOrNull(week.newDevices),
    countOrNull(week.newWalletPlayers),
    countOrNull(week.newWalletPlayersReturnedNextWeek),
    countOrNull(week.activeWalletPlayers),
    countOrNull(week.returningWalletPlayers),
    countOrNull(week.buyers),
    countOrNull(week.firstTimeBuyers),
  ];
  if (counts.some((count) => count === undefined)) return null;
  const [
    newDevices,
    newWalletPlayers,
    newWalletPlayersReturnedNextWeek,
    activeWalletPlayers,
    returningWalletPlayers,
    buyers,
    firstTimeBuyers,
  ] = counts;
  return {
    weekStart: week.weekStart,
    partial: week.partial,
    newDevices: newDevices ?? null,
    newWalletPlayers: newWalletPlayers ?? null,
    newWalletPlayersReturnedNextWeek: newWalletPlayersReturnedNextWeek ?? null,
    activeWalletPlayers: activeWalletPlayers ?? null,
    returningWalletPlayers: returningWalletPlayers ?? null,
    buyers: buyers ?? null,
    firstTimeBuyers: firstTimeBuyers ?? null,
  };
}

export function parseBounceWeekly(value: unknown): BounceWeeklyReport | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (typeof body.generatedAt !== "string" || !Array.isArray(body.weeks) || !Array.isArray(body.coverage)) return null;
  const sessionsSince =
    typeof body.sessionsSince === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.sessionsSince)
      ? body.sessionsSince
      : body.sessionsSince == null
        ? null
        : undefined;
  if (sessionsSince === undefined) return null;
  const coverage = body.coverage.filter((sentence): sentence is string => typeof sentence === "string" && sentence.trim().length > 0);
  if (coverage.length !== body.coverage.length) return null;
  const weeks = body.weeks.map(weekOrNull);
  if (weeks.some((week) => week === null)) return null;
  return { generatedAt: body.generatedAt, sessionsSince, weeks: weeks as BounceWeek[], coverage };
}

export function bounceEndpoint(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return null;
    parsed.pathname = "/api/stats/weekly";
    parsed.search = "weeks=26";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return null;
  }
}

export interface BounceLoad {
  state: "waiting" | "unavailable" | "live";
  report: BounceWeeklyReport | null;
  funnel: BounceFunnelRow[];
  coverage: string[];
}

export async function loadBounceWeekly(options?: {
  now?: number;
  fetchImpl?: typeof fetch;
  url?: string;
  key?: string;
}): Promise<BounceLoad> {
  const now = options?.now ?? Date.now();
  const endpoint = bounceEndpoint(options?.url ?? process.env.BOUNCE_API_URL ?? "");
  const key = (options?.key ?? process.env.BOUNCE_STATS_KEY ?? "").trim();
  if (!endpoint || !key) return { state: "waiting", report: null, funnel: [], coverage: [] };
  if (cached && now - cached.at < CACHE_MS && now >= cached.at) {
    return { state: "live", report: cached.report, funnel: funnelRows(cached.report), coverage: cached.report.coverage };
  }
  try {
    const response = await (options?.fetchImpl ?? fetch)(endpoint, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return { state: "unavailable", report: null, funnel: [], coverage: [] };
    const report = parseBounceWeekly(await response.json());
    if (!report) return { state: "unavailable", report: null, funnel: [], coverage: [] };
    cached = { at: now, report };
    return { state: "live", report, funnel: funnelRows(report), coverage: report.coverage };
  } catch {
    return { state: "unavailable", report: null, funnel: [], coverage: [] };
  }
}
