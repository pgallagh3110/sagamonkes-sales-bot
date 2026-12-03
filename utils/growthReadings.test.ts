import assert from "node:assert/strict";
import { test } from "node:test";
import { projectGrowthCards } from "./growthReadings.ts";
import { GROWTH_UNAVAILABLE } from "./strategyGrowth.ts";

const unavailable = { state: "unavailable" as const };

test("stored readings fill only the cards with a local source", () => {
  const cards = projectGrowthCards({
    sales: {
      state: "ready",
      value: {
        count: 12,
        oldest: "2026-01-02T03:00:00.000Z",
        newest: "2026-11-30T18:00:00.000Z",
      },
    },
    merits: {
      state: "ready",
      value: { holders: 40, scoresUpdatedAt: "2026-12-01T08:00:00.000Z" },
    },
    signal: {
      state: "ready",
      value: { eligibleEvents: 7, lastSuccessfulRun: "2026-11-20T00:00:00.000Z" },
    },
  });

  const byKey = new Map(cards.map((card) => [card.key, card]));
  assert.equal(byKey.get("saga_sales")?.valueLabel, "12");
  assert.equal(byKey.get("saga_sales")?.coverage, "stored sales 2026-01-02 to 2026-11-30 UTC");
  assert.equal(byKey.get("monkemerits_holders")?.valueLabel, "40");
  assert.equal(byKey.get("monkemerits_holders")?.coverage, "scores updated 2026-12-01 UTC");
  assert.equal(byKey.get("eligible_stored_events")?.valueLabel, "7");
  assert.equal(byKey.get("eligible_stored_events")?.coverage, "last successful run 2026-11-20 UTC");
  for (const key of [
    "unique_active_advocates",
    "new_advocates",
    "consistent_advocates",
    "retained_advocates",
    "website_referrals",
    "bounce_plays",
    "bounce_purchases",
    "campaign_conversions",
  ]) {
    assert.equal(byKey.get(key)?.valueLabel, GROWTH_UNAVAILABLE);
    assert.equal(byKey.get(key)?.measured, false);
  }
  assert.equal(JSON.stringify(cards).includes("monkevision"), false);
  assert.equal(JSON.stringify(cards).includes("http"), false);
});

test("a missing source stays unavailable instead of inventing a number", () => {
  const [sales, merits, signal] = projectGrowthCards({
    sales: { state: "ready", value: { count: 0, oldest: null, newest: null } },
    merits: unavailable,
    signal: { state: "ready", value: { eligibleEvents: 3, lastSuccessfulRun: null } },
  });
  assert.equal(sales?.valueLabel, "0");
  assert.equal(sales?.coverage, "no stored sales");
  assert.equal(merits?.valueLabel, GROWTH_UNAVAILABLE);
  assert.equal(signal?.coverage, "no successful run recorded");
});
