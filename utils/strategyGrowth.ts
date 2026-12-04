export const GROWTH_UNAVAILABLE = "data not available yet";

export interface GrowthKpi {
  key: string;
  name: string;
  definition: string;
  source: string;
  status: "unavailable";
  value: null;
}

/**
 * The growth readings Monke Control will show once a measured source exists.
 * Every row stays unavailable. This module does not call a provider.
 */
export const GROWTH_KPIS: readonly GrowthKpi[] = [
  {
    key: "unique_active_advocates",
    name: "unique active advocates",
    definition: "Distinct eligible participant IDs active in the selected UTC period.",
    source: "MonkeSignal, when a measured reading is wired",
    status: "unavailable",
    value: null,
  },
  {
    key: "new_advocates",
    name: "new advocates",
    definition: "Eligible participants not observed in the comparison history.",
    source: "MonkeSignal, when a measured reading is wired",
    status: "unavailable",
    value: null,
  },
  {
    key: "consistent_advocates",
    name: "consistent advocates",
    definition: "Eligible participants active on at least three distinct UTC days.",
    source: "MonkeSignal, when a measured reading is wired",
    status: "unavailable",
    value: null,
  },
  {
    key: "retained_advocates",
    name: "retained advocates",
    definition: "Eligible participants also present in the comparison history.",
    source: "MonkeSignal, when a measured reading is wired",
    status: "unavailable",
    value: null,
  },
  {
    key: "saga_sales",
    name: "Saga sales",
    definition: "Attributed Saga Monke sale events. Not inferred from posts.",
    source: "an approved sales contract, not this page",
    status: "unavailable",
    value: null,
  },
  {
    key: "website_referrals",
    name: "website referrals",
    definition: "Privacy-reviewed campaign referral sessions.",
    source: "an approved referral contract, not this page",
    status: "unavailable",
    value: null,
  },
  {
    key: "bounce_plays",
    name: "Bounce plays",
    definition: "Attributed first-party Bounce play events.",
    source: "an approved Bounce contract, not this page",
    status: "unavailable",
    value: null,
  },
  {
    key: "bounce_purchases",
    name: "Bounce purchases",
    definition: "Attributed first-party Bounce purchase events.",
    source: "an approved Bounce contract, not this page",
    status: "unavailable",
    value: null,
  },
  {
    key: "campaign_conversions",
    name: "campaign conversions",
    definition: "Conversions supported by an approved attribution contract.",
    source: "an approved attribution contract, not this page",
    status: "unavailable",
    value: null,
  },
];
