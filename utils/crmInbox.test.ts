import assert from "node:assert/strict";
import { test } from "node:test";
import { planInbox, purgeClosed, visibleItems, type InboxItem } from "./crmInbox.ts";

const now = new Date("2026-12-04T12:00:00.000Z");

function item(overrides: Partial<InboxItem> & Pick<InboxItem, "key">): InboxItem {
  return {
    type: "reply_on_x",
    who: "111",
    what: "Eligible post, not yet thanked",
    why: "The post is eligible and has no open thanks.",
    action: "Open the post and write the reply yourself.",
    link: "https://x.com/i/status/9001",
    assignee: "",
    status: "todo",
    snoozeUntil: null,
    openedAt: now.toISOString(),
    closedAt: null,
    ...overrides,
  };
}

test("inbox items are deduped, capped, and a skip stays quiet for 30 days", () => {
  const first = planInbox({
    now,
    cap: 5,
    existing: [],
    replies: [
      { postId: "9001", actorId: "111" },
      { postId: "9001", actorId: "111" },
      { postId: "9002", actorId: "222" },
    ],
    approvals: [{ caseId: "cc_1" }, { caseId: "cc_2" }, { caseId: "cc_3" }, { caseId: "cc_4" }],
    spotlights: null,
  });
  assert.equal(first.waiting[0], "Spotlight a creator is waiting for Studio.");
  assert.equal(first.items.length, 5);
  assert.equal(first.items.filter((entry) => entry.key === "reply:9001").length, 1);
  assert.equal(first.items.some((entry) => entry.who.includes("@")), false);

  const skipped = first.items.map((entry) =>
    entry.key === "reply:9001"
      ? { ...entry, status: "skipped" as const, closedAt: now.toISOString() }
      : entry,
  );
  const again = planInbox({
    now: new Date("2026-12-10T00:00:00.000Z"),
    cap: 12,
    existing: skipped,
    replies: [{ postId: "9001", actorId: "111" }],
    approvals: [],
    spotlights: null,
  });
  assert.equal(again.items.find((entry) => entry.key === "reply:9001")?.status, "skipped");

  const later = planInbox({
    now: new Date("2027-01-20T00:00:00.000Z"),
    cap: 12,
    existing: skipped,
    replies: [{ postId: "9001", actorId: "111" }],
    approvals: [],
    spotlights: null,
  });
  assert.equal(later.items.find((entry) => entry.key === "reply:9001")?.status, "todo");
});

test("closed items leave after 90 days and a snooze hides the row", () => {
  const closed = item({
    key: "reply:1",
    status: "done",
    closedAt: "2026-08-01T00:00:00.000Z",
  });
  assert.equal(purgeClosed([closed], now).length, 0);
  const snoozed = item({
    key: "reply:2",
    snoozeUntil: "2026-12-10T00:00:00.000Z",
  });
  assert.equal(visibleItems([snoozed], now).length, 0);
  assert.equal(visibleItems([snoozed], new Date("2026-12-11T00:00:00.000Z")).length, 1);
});
