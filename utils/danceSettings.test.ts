import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDanceSettings, defaultDanceSettings, publicDanceSettings } from "./danceSettings.ts";

test("a full, valid body comes back clean", () => {
  const { settings, errors } = checkDanceSettings({
    christmas: { on: true, from: "2026-12-01", to: "2027-01-06" },
    hidden: { moves: ["nope", " nope ", ""], backgrounds: ["candy cane"], phrases: [] },
    ticker: ["  merry christmas monkes  ", "", "save as gif"],
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(settings, {
    christmas: { on: true, from: "2026-12-01", to: "2027-01-06" },
    hidden: { moves: ["nope"], backgrounds: ["candy cane"], phrases: [] },
    ticker: ["merry christmas monkes", "save as gif"],
  });
});

test("missing parts fall back to off, nothing hidden, the site's own ticker", () => {
  const { settings, errors } = checkDanceSettings({});
  assert.deepEqual(errors, []);
  assert.deepEqual(settings, defaultDanceSettings());
});

test("bad dates and an end before the start are refused", () => {
  assert.match(checkDanceSettings({ christmas: { from: "1 Dec" } }).errors.join(), /start must be a date/);
  assert.match(checkDanceSettings({ christmas: { from: "2027-01-06", to: "2026-12-01" } }).errors.join(), /ends before it starts/);
});

test("ticker limits and control characters", () => {
  assert.match(checkDanceSettings({ ticker: Array(11).fill("x") }).errors.join(), /at most 10 lines/);
  assert.match(checkDanceSettings({ ticker: ["x".repeat(81)] }).errors.join(), /at most 80 characters/);
  assert.deepEqual(checkDanceSettings({ ticker: ["a\u0007b"] }).settings?.ticker, ["a b"]);
});

test("the public view never says who saved", () => {
  const view = publicDanceSettings({ ...defaultDanceSettings(), updatedBy: "someone" });
  assert.equal("updatedBy" in view, false);
});
