import assert from "node:assert/strict";
import { test } from "node:test";
import {
  advocateAudiences,
  bounceAudiences,
  bounceFunnel,
  collectorBands,
  firstTimeBuyers,
  holderAdvocateAudience,
  studioAudiences,
} from "./crmAudiences.ts";

const now = new Date("2026-12-04T12:00:00.000Z");

test("advocates and the holder join use Matrica links only", () => {
  const posts = [
    { actorId: "111", postId: "9001", at: "2026-12-02T00:00:00.000Z" },
    { actorId: "222", postId: "9002", at: "2026-12-03T00:00:00.000Z" },
    { actorId: "111", postId: "8001", at: "2026-11-25T00:00:00.000Z" },
  ];
  const holders = [
    { wallet: "WalletA", twitterId: "111", totalMonkes: 2 },
    { wallet: "WalletB", twitterId: null, totalMonkes: 1 },
  ];
  const audiences = advocateAudiences({ posts, holders, now });
  assert.equal(audiences[0]?.count, 2);
  assert.equal(audiences[0]?.unknownLabel, "1 unlinked");
  assert.equal(audiences[1]?.count, 1);
  const joined = holderAdvocateAudience({ posts, holders, now });
  assert.equal(joined.count, 1);
  assert.equal(joined.coverage, "Matrica link");
  assert.equal(joined.unknownLabel, "1 unlinked");
  assert.equal(JSON.stringify(holders[0]).includes("username"), false);
});

test("a missing advocate source stays unknown", () => {
  const audiences = advocateAudiences({ posts: null, holders: null, now });
  assert.equal(audiences[0]?.count, null);
  assert.equal(audiences[0]?.unknownLabel, "unknown");
  assert.notEqual(audiences[0]?.count, 0);
});

test("first observed sale in the period is a first-time buyer", () => {
  const audience = firstTimeBuyers({
    sales: [
      { wallet: "WalletA", at: "2026-12-02T00:00:00.000Z" },
      { wallet: "WalletB", at: "2026-11-01T00:00:00.000Z" },
      { wallet: "WalletB", at: "2026-12-03T00:00:00.000Z" },
    ],
    missingBuyer: 2,
    now,
  });
  assert.equal(audience.count, 1);
  assert.equal(audience.unknownLabel, "2 unlinked");
});

test("collector bands do not treat a missing holder list as zero", () => {
  const missing = collectorBands(null, now);
  assert.equal(missing[0]?.count, null);
  assert.equal(missing[0]?.unknownLabel, "unknown");
  const bands = collectorBands(
    [
      { wallet: "WalletA", twitterId: "111", totalMonkes: 1 },
      { wallet: null, twitterId: null, totalMonkes: 3 },
      { wallet: "WalletC", twitterId: null, totalMonkes: 6 },
    ],
    now,
  );
  assert.equal(bands[0]?.count, 1);
  assert.equal(bands[1]?.count, 1);
  assert.equal(bands[1]?.unknownLabel, "1 unlinked");
  assert.equal(bands[2]?.count, 1);
});

test("bounce weekly stats replace the waiting adapters, and a null is not zero", () => {
  const waiting = bounceAudiences({ report: null, now });
  assert.equal(waiting.every((item) => item.count === null), true);
  assert.equal(waiting.find((item) => item.id === "lapsed_players")?.coverage, "waiting for source");
  assert.equal(waiting[0]?.coverage, "waiting for source");
  const report = {
    generatedAt: "2026-12-04T12:00:00.000Z",
    sessionsSince: "2026-11-10",
    coverage: ["Wallet players are counted once per week."],
    weeks: [
      {
        weekStart: "2026-11-23",
        partial: false,
        newDevices: 5,
        newWalletPlayers: 3,
        newWalletPlayersReturnedNextWeek: 1,
        activeWalletPlayers: 6,
        returningWalletPlayers: 5,
        buyers: 2,
        firstTimeBuyers: 1,
      },
      {
        weekStart: "2026-11-30",
        partial: true,
        newDevices: 8,
        newWalletPlayers: 4,
        newWalletPlayersReturnedNextWeek: null,
        activeWalletPlayers: 7,
        returningWalletPlayers: 2,
        buyers: 0,
        firstTimeBuyers: 0,
      },
    ],
  };
  const counted = bounceAudiences({ report, now });
  assert.equal(counted.find((item) => item.id === "new_players")?.count, 4);
  assert.equal(counted.find((item) => item.id === "new_players")?.period.includes("partial"), true);
  assert.equal(counted.find((item) => item.id === "returning_players")?.count, 2);
  assert.equal(counted.find((item) => item.id === "shop_buyers")?.count, 0);
  assert.equal(counted.find((item) => item.id === "lapsed_players")?.count, null);
  assert.equal(counted.find((item) => item.id === "lapsed_players")?.coverage, "waiting for source");
  const failed = bounceAudiences({ report: null, failed: true, now });
  assert.equal(failed.find((item) => item.id === "new_players")?.coverage, "unavailable");
  assert.equal(failed.find((item) => item.id === "new_players")?.count, null);
  assert.equal(failed.find((item) => item.id === "lapsed_players")?.coverage, "waiting for source");
  const funnel = bounceFunnel(report);
  assert.equal(funnel[0]?.weekStart, "2026-11-30");
  assert.equal(funnel[0]?.partial, true);
  assert.equal(funnel[0]?.returnedNextWeek, null);
  assert.equal(funnel[0]?.buyers, 0);
  assert.equal(funnel[1]?.returnedNextWeek, 1);
  assert.equal(JSON.stringify(funnel).includes("\"returnedNextWeek\":0"), false);
  const creators = studioAudiences({
    available: true,
    fixture: true,
    now,
    creations: [{ creationId: "c1", wallet: "WalletA", at: "2026-12-02T00:00:00.000Z" }],
  });
  assert.equal(creators[0]?.count, 1);
  assert.equal(creators[0]?.availability, "waiting");
  assert.equal(studioAudiences({ available: false, now })[0]?.count, null);
});
