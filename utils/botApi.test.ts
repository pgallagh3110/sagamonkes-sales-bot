import assert from "node:assert/strict";
import { test } from "node:test";
import { authorizeBot, handleBotRequest, parseOperatorIds, type BotDeps, type BotRequest } from "./botApi.ts";

const KEY = "k".repeat(32);
const OPS = ["111111111111111111", "222222222222222222"];

/** Exact MonkeSignal GET status shape Control already consumes. */
const SIGNAL_STATUS_LIVE = {
  enabled: true,
  emergencyPaused: false,
  lastSuccessfulRun: "2026-12-06T10:00:00.000Z",
  queues: { pending: 3, failed: 1 },
  usage: { todayMicroUsd: 125_000, monthMicroUsd: 2_500_000 },
  asOf: "2026-12-06T11:55:00.000Z",
};

const SIGNAL_STATUS_PAUSED = {
  ...SIGNAL_STATUS_LIVE,
  enabled: false,
  emergencyPaused: true,
  asOf: "2026-12-06T11:58:00.000Z",
};

/** Exact MonkeSignal GET settings shape (caps live here). */
const SIGNAL_SETTINGS = {
  settings: {
    dailyBudgetMicroUsd: 5_000_000,
    monthlyBudgetMicroUsd: 50_000_000,
    runBudgetMicroUsd: 1_000_000,
  },
};

/** Exact MonkeSignal GET jobs shape for scheduled searches. */
const SIGNAL_JOBS = {
  jobs: [
    {
      type: "poll",
      state: "succeeded",
      createdAt: "2026-12-06T10:00:00.000Z",
      counters: {
        summary: {
          streams: [
            { streamId: "saga-main", state: "ok", pages: 2, observed: 14, error: null },
            { streamId: "saga-alt", state: "ok", pages: 1, observed: 3, error: null },
          ],
        },
      },
    },
    {
      type: "classify",
      state: "queued",
      createdAt: "2026-12-06T10:01:00.000Z",
    },
    {
      type: "poll",
      state: "failed",
      createdAt: "2026-12-06T09:00:00.000Z",
      errorMessage: "provider timeout",
      counters: {
        summary: {
          streams: [
            { streamId: "saga-main", state: "error", pages: 0, observed: 0, error: "rate limited" },
          ],
        },
      },
    },
  ],
};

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
        // Oldest-first, matching Bounce's stored report order.
        weeks: [
          { weekStart: "2026-06-08", partial: false, activeWalletPlayers: null, returningWalletPlayers: null, buyers: null },
          { weekStart: "2026-11-24", partial: false, activeWalletPlayers: 40, returningWalletPlayers: 12, buyers: 8 },
          { weekStart: "2026-12-01", partial: true, activeWalletPlayers: 9, returningWalletPlayers: 1, buyers: 1 },
        ],
      },
    }),
    signalGet: async (path) => {
      if (path === "status") {
        return { ok: true, status: 200, body: SIGNAL_STATUS_LIVE };
      }
      if (path === "settings") {
        return { ok: true, status: 200, body: SIGNAL_SETTINGS };
      }
      if (path === "jobs") {
        return { ok: true, status: 200, body: SIGNAL_JOBS };
      }
      return { ok: false, status: 404, body: { error: `unexpected signal path ${path}` } };
    },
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

test("bounce uses the latest complete week (oldest-first list)", async () => {
  const result = await handleBotRequest(req({ path: "summary/bounce" }), deps());
  assert.equal(result.status, 200);
  assert.equal(result.body.weekStart, "2026-11-24");
  assert.equal(result.body.players, 40);
  assert.equal(result.body.returning, 12);
  assert.equal(result.body.buyers, 8);
});

test("bounce shows not recorded when a complete week has null players", async () => {
  const result = await handleBotRequest(
    req({ path: "summary/bounce" }),
    deps({
      loadBounceWeekly: async () => ({
        state: "live",
        report: {
          weeks: [
            {
              weekStart: "2026-06-08",
              partial: false,
              activeWalletPlayers: null,
              returningWalletPlayers: null,
              buyers: null,
            },
            { weekStart: "2026-06-15", partial: true, activeWalletPlayers: 2, returningWalletPlayers: 1, buyers: 0 },
          ],
        },
      }),
    }),
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.weekStart, "2026-06-08");
  assert.equal(result.body.players, "not recorded");
  assert.equal(result.body.returning, "not recorded");
  assert.equal(result.body.buyers, "not recorded");
});

test("approvals 403 says the operator is not a MonkeVision reviewer", async () => {
  let seenOperator = "";
  const result = await handleBotRequest(
    req({ path: "summary/approvals" }),
    deps({
      communityApplications: async (_state, operatorId) => {
        seenOperator = operatorId;
        return { ok: false, status: 403, body: { error: "forbidden" } };
      },
    }),
  );
  assert.equal(seenOperator, OPS[0]);
  assert.equal(result.status, 403);
  assert.equal(result.body.error, "you're not set up as a reviewer in MonkeVision");
});

test("signal summary uses status + poll jobs (no guessed fields)", async () => {
  const paths: string[] = [];
  const result = await handleBotRequest(
    req({ path: "summary/signal" }),
    deps({
      signalGet: async (path) => {
        paths.push(path);
        if (path === "status") return { ok: true, status: 200, body: SIGNAL_STATUS_LIVE };
        if (path === "jobs") return { ok: true, status: 200, body: SIGNAL_JOBS };
        return { ok: false, status: 404, body: { error: path } };
      },
    }),
  );
  assert.equal(result.status, 200);
  assert.deepEqual(paths.sort(), ["jobs", "status"]);
  assert.equal(result.body.paused, false);
  assert.equal(result.body.enabled, true);
  assert.equal(result.body.lastSuccessfulRun, SIGNAL_STATUS_LIVE.lastSuccessfulRun);
  assert.equal(result.body.classificationQueue, 3);
  assert.equal(result.body.failedQueue, 1);
  assert.equal(result.body.asOf, SIGNAL_STATUS_LIVE.asOf);
  assert.deepEqual(result.body.recentPolls, [
    {
      at: "2026-12-06T10:00:00.000Z",
      state: "succeeded",
      newPosts: 17,
      error: null,
    },
    {
      at: "2026-12-06T09:00:00.000Z",
      state: "failed",
      newPosts: 0,
      error: "rate limited",
    },
  ]);
});

test("emergencyPaused status must show as paused", async () => {
  const result = await handleBotRequest(
    req({ path: "summary/signal" }),
    deps({
      signalGet: async (path) => {
        if (path === "status") return { ok: true, status: 200, body: SIGNAL_STATUS_PAUSED };
        if (path === "jobs") return { ok: true, status: 200, body: { jobs: [] } };
        return { ok: false, status: 404, body: { error: path } };
      },
    }),
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.paused, true);
  assert.equal(result.body.enabled, false);
});

test("credits spend comes from status.usage; caps from settings", async () => {
  const paths: string[] = [];
  const result = await handleBotRequest(
    req({ path: "summary/credits" }),
    deps({
      signalGet: async (path) => {
        paths.push(path);
        if (path === "status") return { ok: true, status: 200, body: SIGNAL_STATUS_LIVE };
        if (path === "settings") return { ok: true, status: 200, body: SIGNAL_SETTINGS };
        return { ok: false, status: 404, body: { error: path } };
      },
    }),
  );
  assert.equal(result.status, 200);
  assert.deepEqual(paths.sort(), ["settings", "status"]);
  assert.equal(result.body.spentTodayMicroUsd, 125_000);
  assert.equal(result.body.spentMonthMicroUsd, 2_500_000);
  assert.equal(result.body.dayCapMicroUsd, 5_000_000);
  assert.equal(result.body.monthCapMicroUsd, 50_000_000);
  assert.equal(result.body.runCapMicroUsd, 1_000_000);
  assert.equal("reservedMicroUsd" in result.body, false);
});
