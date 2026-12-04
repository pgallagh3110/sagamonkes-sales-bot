import assert from "node:assert/strict";
import { test } from "node:test";
import { loadBounceWeekly, parseBounceWeekly, resetBounceCacheForTests } from "./bounceStats.ts";

const report = {
  generatedAt: "2026-12-04T12:00:00.000Z",
  sessionsSince: "2026-11-10",
  coverage: ["Wallet players are counted once per week."],
  weeks: [
    {
      weekStart: "2026-11-30",
      partial: true,
      newDevices: 9,
      newWalletPlayers: 4,
      newWalletPlayersReturnedNextWeek: null,
      activeWalletPlayers: 8,
      returningWalletPlayers: 2,
      buyers: 1,
      firstTimeBuyers: 1,
      purchases: { shop: 1, lootbox: 0, seasonPass: 0 },
    },
  ],
};

test("a weekly payload keeps null and does not invent zero", () => {
  const parsed = parseBounceWeekly(report);
  assert.equal(parsed?.weeks[0]?.newWalletPlayersReturnedNextWeek, null);
  assert.equal(parsed?.weeks[0]?.buyers, 1);
  assert.equal(parsed?.weeks[0]?.activeWalletPlayers, 8);
  assert.equal(parsed?.coverage[0], "Wallet players are counted once per week.");
  assert.equal(parseBounceWeekly({ ...report, weeks: [{ ...report.weeks[0], newWalletPlayersReturnedNextWeek: "0" }] }), null);
});

test("the weekly stats are cached for an hour and a failure stays unavailable", async () => {
  resetBounceCacheForTests();
  let calls = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    calls += 1;
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("Authorization"), "Bearer test-key");
    assert.equal(String(input).includes("test-key"), false);
    assert.equal(String(input), "https://bounce.example/api/stats/weekly?weeks=26");
    return new Response(JSON.stringify(report), { status: 200 });
  };
  const first = await loadBounceWeekly({
    now: 1_000,
    url: "https://bounce.example",
    key: "test-key",
    fetchImpl,
  });
  const second = await loadBounceWeekly({
    now: 30 * 60 * 1000,
    url: "https://bounce.example",
    key: "test-key",
    fetchImpl,
  });
  assert.equal(calls, 1);
  assert.equal(first.state, "live");
  assert.equal(second.funnel[0]?.returnedNextWeek, null);
  assert.equal(second.funnel[0]?.activeWalletPlayers, 8);
  assert.equal(second.funnel[0]?.partial, true);
  const later = await loadBounceWeekly({
    now: 1_000 + 60 * 60 * 1000,
    url: "https://bounce.example",
    key: "test-key",
    fetchImpl,
  });
  assert.equal(calls, 2);
  assert.equal(later.state, "live");
  resetBounceCacheForTests();
  const failed = await loadBounceWeekly({
    now: 5_000,
    url: "https://bounce.example",
    key: "test-key",
    fetchImpl: async () => {
      throw new Error("https://bounce.example/secret");
    },
  });
  assert.equal(failed.state, "unavailable");
  assert.equal(failed.funnel.length, 0);
  const off = await loadBounceWeekly({ now: 6_000, url: "", key: "", fetchImpl });
  assert.equal(off.state, "waiting");
});
