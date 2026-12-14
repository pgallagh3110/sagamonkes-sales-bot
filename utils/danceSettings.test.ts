import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDanceSettings, defaultDanceSettings, publicDanceSettings } from "./danceSettings.ts";
import { seasonState } from "./danceSeason.ts";

test("a full, valid body comes back clean", () => {
  const { settings, errors } = checkDanceSettings({
    seasons: { christmas: { on: true, from: "2026-12-01", to: "2027-01-06" }, valentines: { on: false } },
    hidden: { moves: ["nope", " nope ", ""], backgrounds: ["candy cane"], eyes: ["rainbow"] },
    ticker: ["  merry christmas monkes  ", "", "save as gif"],
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(settings, {
    seasons: { christmas: { on: true, from: "2026-12-01", to: "2027-01-06" }, valentines: { on: false, from: null, to: null } },
    hidden: { moves: ["nope"], eyes: ["rainbow"], mouths: [], wear: [], backgrounds: ["candy cane"], phrases: [] },
    ticker: ["merry christmas monkes", "save as gif"],
  });
});

test("missing parts fall back to no seasons, nothing hidden, the site's own ticker", () => {
  const { settings, errors } = checkDanceSettings({});
  assert.deepEqual(errors, []);
  assert.deepEqual(settings, defaultDanceSettings());
});

test("bad dates, an end before the start and odd season names are refused", () => {
  assert.match(checkDanceSettings({ seasons: { christmas: { from: "1 Dec" } } }).errors.join(), /start must be a date/);
  assert.match(checkDanceSettings({ seasons: { christmas: { from: "2027-01-06", to: "2026-12-01" } } }).errors.join(), /ends before it starts/);
  assert.match(checkDanceSettings({ seasons: { "<b>": { on: true } } }).errors.join(), /isn't a season name/);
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

test("a season is off, scheduled, live or ended", () => {
  const v = { on: true, from: "2027-02-07", to: "2027-02-15" };
  assert.equal(seasonState(undefined, "2027-02-10"), "off");
  assert.equal(seasonState({ ...v, on: false }, "2027-02-10"), "off");
  assert.equal(seasonState(v, "2026-12-14"), "scheduled");
  assert.equal(seasonState(v, "2027-02-07"), "live");
  assert.equal(seasonState(v, "2027-02-15"), "live");
  assert.equal(seasonState(v, "2027-02-16"), "ended");
  assert.equal(seasonState({ on: true, from: null, to: null }, "2026-12-14"), "live");
});
