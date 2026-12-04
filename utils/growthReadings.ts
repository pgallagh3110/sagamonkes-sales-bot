export const GROWTH_UNAVAILABLE = "data not available yet";

const UNTOUCHED: { key: string; name: string; definition: string }[] = [
  {
    key: "unique_active_advocates",
    name: "unique active advocates",
    definition: "Distinct eligible participant IDs active in the selected UTC period.",
  },
  {
    key: "new_advocates",
    name: "new advocates",
    definition: "Eligible participants not observed in the comparison history.",
  },
  {
    key: "consistent_advocates",
    name: "consistent advocates",
    definition: "Eligible participants active on at least three distinct UTC days.",
  },
  {
    key: "retained_advocates",
    name: "retained advocates",
    definition: "Eligible participants also present in the comparison history.",
  },
  {
    key: "website_referrals",
    name: "website referrals",
    definition: "Privacy-reviewed campaign referral sessions.",
  },
  {
    key: "bounce_plays",
    name: "Bounce plays",
    definition: "Attributed first-party Bounce play events.",
  },
  {
    key: "bounce_purchases",
    name: "Bounce purchases",
    definition: "Attributed first-party Bounce purchase events.",
  },
  {
    key: "campaign_conversions",
    name: "campaign conversions",
    definition: "Conversions supported by an approved attribution contract.",
  },
];

export interface StoredSales {
  count: number;
  oldest: string | null;
  newest: string | null;
}

export interface MeritsReading {
  holders: number;
  scoresUpdatedAt: string | null;
}

export interface SignalCountReading {
  eligibleEvents: number;
  lastSuccessfulRun: string | null;
}

export type ReadingState<T> =
  | { state: "pending" }
  | { state: "unavailable" }
  | { state: "ready"; value: T };

export interface GrowthCard {
  key: string;
  name: string;
  definition: string;
  valueLabel: string;
  coverage: string;
  measured: boolean;
}

const PENDING = "reading stored totals…";

function utcDay(value: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

function salesCoverage(sales: StoredSales): string {
  if (sales.count === 0) return "no stored sales";
  const oldest = utcDay(sales.oldest);
  const newest = utcDay(sales.newest);
  if (!oldest || !newest) return "stored sales have no coverage date";
  return `stored sales ${oldest} to ${newest} UTC`;
}

function measuredCard(
  key: string,
  name: string,
  definition: string,
  source: ReadingState<{ valueLabel: string; coverage: string }>,
): GrowthCard {
  if (source.state === "pending") {
    return { key, name, definition, valueLabel: PENDING, coverage: "coverage date not loaded", measured: false };
  }
  if (source.state === "unavailable") {
    return { key, name, definition, valueLabel: GROWTH_UNAVAILABLE, coverage: "coverage not available", measured: false };
  }
  return {
    key,
    name,
    definition,
    valueLabel: source.value.valueLabel,
    coverage: source.value.coverage,
    measured: true,
  };
}

export function projectGrowthCards(input: {
  sales: ReadingState<StoredSales>;
  merits: ReadingState<MeritsReading>;
  signal: ReadingState<SignalCountReading>;
}): GrowthCard[] {
  const salesCard = measuredCard(
    "saga_sales",
    "Saga sales",
    "Stored Saga Monke sale records. Not inferred from posts.",
    input.sales.state === "ready"
      ? {
          state: "ready",
          value: {
            valueLabel: String(input.sales.value.count),
            coverage: salesCoverage(input.sales.value),
          },
        }
      : input.sales,
  );
  const meritsCard = measuredCard(
    "monkemerits_holders",
    "MonkeMerits holders",
    "Wallets holding at least one Saga Monke in the stored MonkeMerits records.",
    input.merits.state === "ready"
      ? {
          state: "ready",
          value: {
            valueLabel: String(input.merits.value.holders),
            coverage: utcDay(input.merits.value.scoresUpdatedAt)
              ? `scores updated ${utcDay(input.merits.value.scoresUpdatedAt)} UTC`
              : "no score update recorded",
          },
        }
      : input.merits,
  );
  const signalCard = measuredCard(
    "eligible_stored_events",
    "eligible stored events",
    "Eligible events stored by MonkeSignal. This is not a count of unique advocates.",
    input.signal.state === "ready"
      ? {
          state: "ready",
          value: {
            valueLabel: String(input.signal.value.eligibleEvents),
            coverage: utcDay(input.signal.value.lastSuccessfulRun)
              ? `last successful run ${utcDay(input.signal.value.lastSuccessfulRun)} UTC`
              : "no successful run recorded",
          },
        }
      : input.signal,
  );

  const untouched = UNTOUCHED.map((kpi) => ({
    key: kpi.key,
    name: kpi.name,
    definition: kpi.definition,
    valueLabel: GROWTH_UNAVAILABLE,
    coverage: "coverage not available",
    measured: false,
  }));

  return [
    salesCard,
    meritsCard,
    signalCard,
    ...untouched,
  ];
}
