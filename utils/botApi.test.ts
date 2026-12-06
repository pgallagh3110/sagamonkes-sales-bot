import assert from "node:assert/strict";
import { test } from "node:test";
import { authorizeBot, handleBotRequest, parseOperatorIds, type BotDeps, type BotRequest } from "./botApi.ts";

const KEY = "k".repeat(32);
const OPS = ["111111111111111111", "222222222222222222"];

function req(overrides: Partial<BotRequest> = {}): BotRequest {
  return {
    method: "GET",
    path: "summary/health",
    headers: {
      authorization: `Bearer ${KEY}`,
      "x-operator-id": OPS[0],
    },
    body: undefined,
    ...overrides,
  };
}

function deps(overrides: Partial<BotDeps> = {}): BotDeps {
  return {
    now: () => new Date("2026-12-06T12:00:00.000Z"),
    botKey: KEY,
    operatorIds: OPS,
    getDb: async () => ({
      collection: () => ({
        findOne: async () => null,
      }),
    }),
    lastResult: async () => ({
      checkedAt: "2026-12-06T11:00:00.000Z",
      checks: [{ id: "missed-sales", level: "ok", summary: "All clear" }],
    }),
    loadBounceWeekly: async () => ({
      state: "live",
      report: {
        weeks: [
          { weekStart: "2026-12-01", partial: true, activeWalletPlayers: 9, returningWalletPlayers: 1, buyers: 1 },
          { weekStart: "2026-11-24", partial: false, activeWalletPlayers: 40, returningWalletPlayers: 12, buyers: 8 },
        ],
      },
    }),
    signalGet: async () => ({ ok: true, status: 200, body: { paused: false, enabled: true, lastSuccessfulRun: "2026-12-06T10:00:00.000Z" } }),
    signalPause: async () => ({ ok: true, status: 200, body: { paused: true } }),
    communityApplications: async () => ({
      ok: true,
      status: 200,
      body: { items: [{ createdAt: "2026-12-01T00:00:00.000Z" }] },
    }),
    ...overrides,
  };
}

test("operator id list only keeps Discord snowflakes", () => {
  assert.deepEqual(parseOperatorIds("111111111111111111, nope, 222222222222222222"), OPS);
});

test("no key → 503", () => {
  const result = authorizeBot(req(), "", OPS);
  assert.equal("ok" in result, false);
  if (!("ok" in result)) assert.equal(result.status, 503);
});

test("wrong key → 401", () => {
  const result = authorizeBot(req({ headers: { authorization: "Bearer wrong-key-wrong-key-wrong-key-xx", "x-operator-id": OPS[0] } }), KEY, OPS);
  assert.equal("ok" in result, false);
  if (!("ok" in result)) assert.equal(result.status, 401);
});

test("right key but operator not listed → 403", () => {
  const result = authorizeBot(req({ headers: { authorization: `Bearer ${KEY}`, "x-operator-id": "999999999999999999" } }), KEY, OPS);
  assert.equal("ok" in result, false);
  if (!("ok" in result)) assert.equal(result.status, 403);
});

test("right key and listed id → 200 health", async () => {
  let ranChecks = false;
  const result = await handleBotRequest(req(), deps({
    lastResult: async () => {
      ranChecks = true;
      return {
        checkedAt: "2026-12-06T11:00:00.000Z",
        checks: [{ id: "missed-sales", level: "ok", summary: "All clear" }],
      };
    },
  }));
  assert.equal(result.status, 200);
  assert.equal(ranChecks, true);
  assert.deepEqual(Object.keys(result.body).sort(), ["asOf", "checkedAt", "checks"]);
  assert.equal(Array.isArray(result.body.checks), true);
});

test("health never exposes tokens or wallets", async () => {
  const result = await handleBotRequest(req(), deps());
  const blob = JSON.stringify(result.body);
  assert.equal(blob.includes("token"), false);
  assert.equal(blob.includes("wallet"), false);
  assert.equal(blob.includes("Bearer"), false);
});

test("pause without a reason → 400", async () => {
  const result = await handleBotRequest(
    req({ method: "POST", path: "pause/signal", body: { reason: "x" } }),
    deps(),
  );
  assert.equal(result.status, 400);
});

test("pause passes the actor through", async () => {
  let seen = "";
  const result = await handleBotRequest(
    req({ method: "POST", path: "pause/signal", body: { reason: "spend looks wrong today" } }),
    deps({
      signalPause: async (reason, operatorId) => {
        seen = `${operatorId}|${reason}`;
        return { ok: true, status: 200, body: { paused: true } };
      },
    }),
  );
  assert.equal(result.status, 200);
  assert.equal(seen.startsWith(`${OPS[0]}|[discord] `), true);
  assert.equal(result.body.paused, true);
});

test("approvals summary has no applicant details", async () => {
  const result = await handleBotRequest(req({ path: "summary/approvals" }), deps({
    communityApplications: async () => ({
      ok: true,
      status: 200,
      body: {
        items: [{
          createdAt: "2026-12-01T00:00:00.000Z",
          handle: "should-not-leak",
          wallet: "ShouldNotLeak111",
          evidence: "secret",
        }],
      },
    }),
  }));
  assert.equal(result.status, 200);
  const blob = JSON.stringify(result.body);
  assert.equal(blob.includes("should-not-leak"), false);
  assert.equal(blob.includes("ShouldNotLeak"), false);
  assert.equal(blob.includes("evidence"), false);
  assert.deepEqual(Object.keys(result.body).sort(), ["asOf", "byState", "controlUrl", "oldestAgeMs", "waiting"]);
});

test("bounce uses the last complete week", async () => {
  const result = await handleBotRequest(req({ path: "summary/bounce" }), deps());
  assert.equal(result.status, 200);
  assert.equal(result.body.weekStart, "2026-11-24");
  assert.equal(result.body.players, 40);
  assert.equal(result.body.buyers, 8);
});
