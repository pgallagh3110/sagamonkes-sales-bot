import assert from "node:assert/strict";
import { test } from "node:test";
import { GROWTH_KPIS, GROWTH_UNAVAILABLE } from "./strategyGrowth.ts";

test("growth KPIs stay unavailable and do not name a paid call", () => {
  assert.equal(GROWTH_UNAVAILABLE, "data not available yet");
  assert.deepEqual(
    GROWTH_KPIS.map((kpi) => kpi.key),
    [
      "unique_active_advocates",
      "new_advocates",
      "consistent_advocates",
      "retained_advocates",
      "saga_sales",
      "website_referrals",
      "bounce_plays",
      "bounce_purchases",
      "campaign_conversions",
    ],
  );
  for (const kpi of GROWTH_KPIS) {
    assert.equal(kpi.status, "unavailable");
    assert.equal(kpi.value, null);
    assert.equal(JSON.stringify(kpi).includes("http"), false);
  }
});
