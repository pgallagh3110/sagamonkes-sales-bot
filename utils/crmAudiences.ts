export const CRM_RULE_VERSION = "crm-audiences-v1";

export interface Audience {
  id: string;
  name: string;
  rule: string;
  ruleVersion: string;
  period: string;
  count: number | null;
  unknownCount: number | null;
  unknownLabel: string;
  availability: "live" | "waiting";
  coverage: string;
}

export interface PeriodWindow {
  start: Date;
  end: Date;
  previousStart: Date;
  previousEnd: Date;
  label: string;
}

export interface AdvocatePost {
  actorId: string;
  postId: string;
  at: string;
}

export interface HolderLink {
  wallet: string | null;
  twitterId: string | null;
  totalMonkes: number;
}

export interface ObservedSale {
  wallet: string;
  at: string;
}

export interface PlayerSession {
  playerId: string;
  at: string;
}

export interface ShopPurchase {
  buyerId: string;
  at: string;
}

export interface StudioCreation {
  creationId: string;
  wallet: string | null;
  at: string;
}

export interface CommunityApproval {
  caseId: string;
  state: string;
}

function dayStart(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function dayKey(value: string): string | null {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return null;
  return new Date(time).toISOString().slice(0, 10);
}

function weekKey(value: string): string | null {
  const day = dayKey(value);
  if (!day) return null;
  const date = new Date(`${day}T00:00:00.000Z`);
  const monday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - monday);
  return date.toISOString().slice(0, 10);
}

function inRange(value: string, start: Date, end: Date): boolean {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return false;
  const last = addDays(end, 1).getTime();
  return time >= start.getTime() && time < last;
}

function unknownLabel(count: number | null, unknownCount: number | null): string {
  if (count === null || unknownCount === null) return "unknown";
  if (unknownCount === 0) return "none unlinked";
  return `${unknownCount} unlinked`;
}

function audience(input: Omit<Audience, "ruleVersion" | "unknownLabel"> & { unknownLabel?: string }): Audience {
  return {
    ...input,
    ruleVersion: CRM_RULE_VERSION,
    unknownLabel: input.unknownLabel ?? unknownLabel(input.count, input.unknownCount),
  };
}

export function periodWindow(now: Date, days = 7): PeriodWindow {
  const end = dayStart(now);
  const start = addDays(end, -(days - 1));
  const previousEnd = addDays(start, -1);
  const previousStart = addDays(previousEnd, -(days - 1));
  return {
    start,
    end,
    previousStart,
    previousEnd,
    label: `${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)} UTC`,
  };
}

function uniqueActors(posts: AdvocatePost[], start: Date, end: Date): { actors: Set<string>; missing: number } {
  const actors = new Set<string>();
  let missing = 0;
  for (const post of posts) {
    if (!inRange(post.at, start, end)) continue;
    if (!/^\d{1,25}$/.test(post.actorId)) {
      missing += 1;
      continue;
    }
    actors.add(post.actorId);
  }
  return { actors, missing };
}

export function advocateAudiences(input: {
  posts: AdvocatePost[] | null;
  holders: HolderLink[] | null;
  now: Date;
}): Audience[] {
  const period = periodWindow(input.now);
  if (!input.posts) {
    return [
      audience({
        id: "advocates",
        name: "Advocates",
        rule: "An eligible X post in the period. One person is one X account.",
        period: period.label,
        count: null,
        unknownCount: null,
        availability: "live",
        coverage: "MonkeSignal advocate list is unavailable",
      }),
      audience({
        id: "returning_advocates",
        name: "Returning advocates",
        rule: "An eligible X post in this period and in the previous period.",
        period: period.label,
        count: null,
        unknownCount: null,
        availability: "live",
        coverage: "MonkeSignal advocate list is unavailable",
      }),
    ];
  }
  const current = uniqueActors(input.posts, period.start, period.end);
  const previous = uniqueActors(input.posts, period.previousStart, period.previousEnd);
  let returning = 0;
  for (const actor of current.actors) {
    if (previous.actors.has(actor)) returning += 1;
  }
  const linked = new Set(
    (input.holders ?? [])
      .filter((holder) => holder.totalMonkes > 0 && holder.twitterId && /^\d{1,25}$/.test(holder.twitterId))
      .map((holder) => holder.twitterId as string),
  );
  const unlinked = input.holders
    ? [...current.actors].filter((actor) => !linked.has(actor)).length
    : null;
  return [
    audience({
      id: "advocates",
      name: "Advocates",
      rule: "An eligible X post in the period. One person is one X account.",
      period: period.label,
      count: current.actors.size,
      unknownCount: unlinked === null ? current.missing : current.missing + unlinked,
      availability: "live",
      coverage: input.holders
        ? "eligible stored posts; unlinked means no Matrica link"
        : "eligible stored posts; Matrica links are unavailable",
    }),
    audience({
      id: "returning_advocates",
      name: "Returning advocates",
      rule: "An eligible X post in this period and in the previous period.",
      period: period.label,
      count: returning,
      unknownCount: current.missing + previous.missing,
      availability: "live",
      coverage: "eligible stored posts in both periods",
    }),
  ];
}

export function holderAdvocateAudience(input: {
  posts: AdvocatePost[] | null;
  holders: HolderLink[] | null;
  now: Date;
}): Audience {
  const period = periodWindow(input.now);
  const base = {
    id: "holder_and_advocate",
    name: "Holder and advocate",
    rule: "A holder with an eligible X post in the period. Joined only by a Matrica link or an exact wallet.",
    period: period.label,
    availability: "live" as const,
  };
  if (!input.posts || !input.holders) {
    return audience({
      ...base,
      count: null,
      unknownCount: null,
      coverage: "Needs both the advocate list and Matrica links",
    });
  }
  const current = uniqueActors(input.posts, period.start, period.end);
  const linked = new Set(
    input.holders
      .filter((holder) => holder.totalMonkes > 0 && holder.twitterId && /^\d{1,25}$/.test(holder.twitterId))
      .map((holder) => holder.twitterId as string),
  );
  let joined = 0;
  for (const actor of current.actors) {
    if (linked.has(actor)) joined += 1;
  }
  return audience({
    ...base,
    count: joined,
    unknownCount: current.actors.size - joined + current.missing,
    coverage: "Matrica link",
  });
}

export function firstTimeBuyers(input: {
  sales: ObservedSale[] | null;
  missingBuyer: number | null;
  now: Date;
}): Audience {
  const period = periodWindow(input.now);
  if (!input.sales || input.missingBuyer === null) {
    return audience({
      id: "first_time_buyers",
      name: "First-time Saga buyers",
      rule: "A wallet whose earliest stored Saga sale was observed in this period. Not a first-ever purchase.",
      period: period.label,
      count: null,
      unknownCount: null,
      availability: "live",
      coverage: "Stored sales are unavailable",
    });
  }
  const first = new Map<string, number>();
  for (const sale of input.sales) {
    const wallet = sale.wallet.trim();
    const time = new Date(sale.at).getTime();
    if (!wallet || Number.isNaN(time)) continue;
    const seen = first.get(wallet);
    if (seen === undefined || time < seen) first.set(wallet, time);
  }
  let count = 0;
  for (const time of first.values()) {
    if (time >= period.start.getTime() && time < addDays(period.end, 1).getTime()) count += 1;
  }
  return audience({
    id: "first_time_buyers",
    name: "First-time Saga buyers",
    rule: "A wallet whose earliest stored Saga sale was observed in this period. Not a first-ever purchase.",
    period: period.label,
    count,
    unknownCount: input.missingBuyer,
    availability: "live",
    coverage: "stored Saga sales",
  });
}

export function collectorBands(holders: HolderLink[] | null, now: Date): Audience[] {
  const period = periodWindow(inputPeriod(now));
  const bands = [
    { id: "collectors_1", name: "Collectors, 1", rule: "A holder with exactly 1 Saga Monke.", min: 1, max: 1 },
    { id: "collectors_2_4", name: "Collectors, 2–4", rule: "A holder with 2 to 4 Saga Monkes.", min: 2, max: 4 },
    { id: "collectors_5_plus", name: "Collectors, 5+", rule: "A holder with 5 or more Saga Monkes.", min: 5, max: Number.POSITIVE_INFINITY },
  ];
  return bands.map((band) => {
    if (!holders) {
      return audience({
        id: band.id,
        name: band.name,
        rule: band.rule,
        period: period.label,
        count: null,
        unknownCount: null,
        availability: "live",
        coverage: "MonkeMerits holders are unavailable",
      });
    }
    const inBand = holders.filter((holder) => holder.totalMonkes >= band.min && holder.totalMonkes <= band.max);
    const unlinked = inBand.filter((holder) => !holder.wallet?.trim()).length;
    return audience({
      id: band.id,
      name: band.name,
      rule: band.rule,
      period: period.label,
      count: inBand.length,
      unknownCount: unlinked,
      availability: "live",
      coverage: "MonkeMerits holder counts",
    });
  });
}

function inputPeriod(now: Date): Date {
  return now;
}

export function approvedCommunity(cases: CommunityApproval[] | null, now: Date): Audience {
  const period = periodWindow(now);
  if (!cases) {
    return audience({
      id: "approved_community",
      name: "Approved community art",
      rule: "A community application in approved_active.",
      period: period.label,
      count: null,
      unknownCount: null,
      availability: "live",
      coverage: "MonkeVision community review is unavailable",
    });
  }
  const approved = cases.filter((item) => item.state === "approved_active" && item.caseId.trim());
  const missing = cases.filter((item) => item.state === "approved_active" && !item.caseId.trim()).length;
  return audience({
    id: "approved_community",
    name: "Approved community art",
    rule: "A community application in approved_active.",
    period: period.label,
    count: approved.length,
    unknownCount: missing,
    availability: "live",
    coverage: "MonkeVision community applications",
  });
}

export function bounceAudiences(input: {
  available: boolean;
  now: Date;
  sessions?: PlayerSession[];
  purchases?: ShopPurchase[];
  fixture?: boolean;
}): Audience[] {
  const period = periodWindow(input.now);
  const waiting = {
    availability: "waiting" as const,
    coverage: input.fixture ? "fixture, waiting for source" : "waiting for source",
  };
  if (!input.available) {
    return [
      audience({ id: "new_players", name: "New players", rule: "First game session in the last 7 days.", period: period.label, count: null, unknownCount: null, ...waiting }),
      audience({ id: "returning_players", name: "Returning players", rule: "Played in 2 or more of the last 4 weeks.", period: period.label, count: null, unknownCount: null, ...waiting }),
      audience({ id: "lapsed_players", name: "Lapsed players", rule: "Played 3 or more times, and none in the last 30 days.", period: period.label, count: null, unknownCount: null, ...waiting }),
      audience({ id: "shop_buyers", name: "Shop buyers", rule: "A shop or loot box purchase in the period.", period: period.label, count: null, unknownCount: null, ...waiting }),
    ];
  }
  const sessions = input.sessions ?? [];
  const byPlayer = new Map<string, string[]>();
  let missingPlayer = 0;
  for (const session of sessions) {
    if (!session.playerId.trim() || !dayKey(session.at)) {
      missingPlayer += 1;
      continue;
    }
    const list = byPlayer.get(session.playerId) ?? [];
    list.push(session.at);
    byPlayer.set(session.playerId, list);
  }
  const recentWeeks = new Set<string>();
  for (let age = 0; age < 28; age += 1) {
    const key = weekKey(addDays(period.end, -age).toISOString());
    if (key) recentWeeks.add(key);
  }
  const thirty = addDays(dayStart(input.now), -30);
  let fresh = 0;
  let returning = 0;
  let lapsed = 0;
  for (const times of byPlayer.values()) {
    const sorted = times
      .map((value) => new Date(value).getTime())
      .filter((time) => !Number.isNaN(time))
      .sort((left, right) => left - right);
    if (sorted.length === 0) continue;
    if (sorted[0] >= period.start.getTime() && sorted[0] < addDays(period.end, 1).getTime()) fresh += 1;
    const playedWeeks = new Set(
      times.map(weekKey).filter((week): week is string => week !== null && recentWeeks.has(week)),
    );
    if (playedWeeks.size >= 2) returning += 1;
    if (sorted.length >= 3 && sorted[sorted.length - 1] < thirty.getTime()) lapsed += 1;
  }
  const buyers = new Set<string>();
  let missingBuyer = 0;
  for (const purchase of input.purchases ?? []) {
    if (!purchase.buyerId.trim() || !inRange(purchase.at, period.start, period.end)) {
      if (inRange(purchase.at, period.start, period.end)) missingBuyer += 1;
      continue;
    }
    buyers.add(purchase.buyerId);
  }
  return [
    audience({ id: "new_players", name: "New players", rule: "First game session in the last 7 days.", period: period.label, count: fresh, unknownCount: missingPlayer, ...waiting }),
    audience({ id: "returning_players", name: "Returning players", rule: "Played in 2 or more of the last 4 weeks.", period: period.label, count: returning, unknownCount: missingPlayer, ...waiting }),
    audience({ id: "lapsed_players", name: "Lapsed players", rule: "Played 3 or more times, and none in the last 30 days.", period: period.label, count: lapsed, unknownCount: missingPlayer, ...waiting }),
    audience({ id: "shop_buyers", name: "Shop buyers", rule: "A shop or loot box purchase in the period.", period: period.label, count: buyers.size, unknownCount: missingBuyer, ...waiting }),
  ];
}

export function studioAudiences(input: {
  available: boolean;
  now: Date;
  creations?: StudioCreation[];
  fixture?: boolean;
}): Audience[] {
  const period = periodWindow(input.now);
  const waiting = {
    availability: "waiting" as const,
    coverage: input.fixture ? "fixture, waiting for source" : "waiting for source",
  };
  if (!input.available) {
    return [
      audience({
        id: "creators",
        name: "Creators",
        rule: "A completed Studio creation in the period.",
        period: period.label,
        count: null,
        unknownCount: null,
        ...waiting,
      }),
    ];
  }
  const wallets = new Set<string>();
  let missing = 0;
  for (const creation of input.creations ?? []) {
    if (!inRange(creation.at, period.start, period.end)) continue;
    if (!creation.wallet?.trim()) {
      missing += 1;
      continue;
    }
    wallets.add(creation.wallet.trim());
  }
  return [
    audience({
      id: "creators",
      name: "Creators",
      rule: "A completed Studio creation in the period.",
      period: period.label,
      count: wallets.size,
      unknownCount: missing,
      ...waiting,
    }),
  ];
}

export function discordAudiences(input: {
  enabled: boolean;
  mode?: "except" | "only" | null;
  current: string[] | null;
  previous: string[] | null;
  now: Date;
  waitingCoverage?: string;
}): Audience[] {
  const period = periodWindow(input.now);
  const waiting = input.waitingCoverage ?? "off until a mode is saved";
  const contributorRule = input.mode === "only"
    ? "A message in a chosen public channel this week. Counts only."
    : "A message in a public channel this week, except channels left out. Counts only.";
  if (!input.enabled) {
    return [
      audience({
        id: "discord_contributors",
        name: "Discord contributors",
        rule: contributorRule,
        period: period.label,
        count: null,
        unknownCount: null,
        availability: "waiting",
        coverage: waiting,
      }),
      audience({
        id: "returning_contributors",
        name: "Returning Discord contributors",
        rule: "A counted message this week and in the previous week.",
        period: period.label,
        count: null,
        unknownCount: null,
        availability: "waiting",
        coverage: waiting,
      }),
    ];
  }
  if (!input.current || !input.previous) {
    return [
      audience({
        id: "discord_contributors",
        name: "Discord contributors",
        rule: contributorRule,
        period: period.label,
        count: null,
        unknownCount: null,
        availability: "live",
        coverage: "Discord counts are unavailable",
      }),
      audience({
        id: "returning_contributors",
        name: "Returning Discord contributors",
        rule: "A counted message this week and in the previous week.",
        period: period.label,
        count: null,
        unknownCount: null,
        availability: "live",
        coverage: "Discord counts are unavailable",
      }),
    ];
  }
  const previous = new Set(input.previous);
  const returning = input.current.filter((userId) => previous.has(userId)).length;
  return [
    audience({
      id: "discord_contributors",
      name: "Discord contributors",
      rule: contributorRule,
      period: period.label,
      count: input.current.length,
      unknownCount: 0,
      availability: "live",
      coverage: "Mechamonke daily counts, rolled up by week",
    }),
    audience({
      id: "returning_contributors",
      name: "Returning Discord contributors",
      rule: "A counted message this week and in the previous week.",
      period: period.label,
      count: returning,
      unknownCount: 0,
      availability: "live",
      coverage: "Mechamonke weekly totals",
    }),
  ];
}

export const waitingBounce = { available: false as const };
export const waitingStudio = { available: false as const };
