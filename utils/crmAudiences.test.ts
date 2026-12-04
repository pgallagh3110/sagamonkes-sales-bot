import assert from "node:assert/strict";
import { test } from "node:test";
import {
  advocateAudiences,
  bounceAudiences,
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

test("bounce and studio stay waiting until a source exists, and fixtures count", () => {
  const waiting = bounceAudiences({ available: false, now });
  assert.equal(waiting.every((item) => item.availability === "waiting" && item.count === null), true);
  assert.equal(waiting[0]?.coverage, "waiting for source");
  const counted = bounceAudiences({
    available: true,
    fixture: true,
    now,
    sessions: [
      { playerId: "new", at: "2026-12-03T00:00:00.000Z" },
      { playerId: "regular", at: "2026-11-10T00:00:00.000Z" },
      { playerId: "regular", at: "2026-11-20T00:00:00.000Z" },
      { playerId: "regular", at: "2026-12-01T00:00:00.000Z" },
      { playerId: "gone", at: "2026-08-01T00:00:00.000Z" },
      { playerId: "gone", at: "2026-08-02T00:00:00.000Z" },
      { playerId: "gone", at: "2026-08-03T00:00:00.000Z" },
    ],
    purchases: [{ buyerId: "shopper", at: "2026-12-02T00:00:00.000Z" }],
  });
  assert.equal(counted.find((item) => item.id === "new_players")?.count, 1);
  assert.equal(counted.find((item) => item.id === "returning_players")?.count, 1);
  assert.equal(counted.find((item) => item.id === "lapsed_players")?.count, 1);
  assert.equal(counted.find((item) => item.id === "shop_buyers")?.count, 1);
  assert.equal(counted[0]?.coverage, "fixture, waiting for source");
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
