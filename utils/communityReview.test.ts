import assert from "node:assert/strict";
import test from "node:test";
import {
  REVIEW_CACHE_CONTROL,
  decisionBusyLabel,
  decisionFailure,
  decisionSuccess,
  markSelfReview,
  planCommunityReview,
  queueAfterDecision,
  reviewErrorMessage,
  submittedInRange,
} from "./communityReview.ts";

const base = {
  actorId: "discord-reviewer",
  baseUrl: "https://vision.example",
  token: "review-key",
};

test("allows only the community review routes", () => {
  const denied = planCommunityReview({
    ...base,
    method: "GET",
    segments: ["applications", "case-1", "notes"],
    query: {},
    body: undefined,
  });
  assert.equal(denied.ok, false);
  if (!denied.ok) assert.equal(denied.status, 404);

  const listed = planCommunityReview({
    ...base,
    method: "GET",
    segments: ["applications"],
    query: { state: "pending_review", after: "cursor", limit: "20", token: "stolen" },
    body: undefined,
  });
  assert.equal(listed.ok, true);
  if (listed.ok) {
    const url = new URL(listed.url);
    assert.equal(url.pathname, "/api/v1/admin/community/applications");
    assert.equal(url.searchParams.get("state"), "pending_review");
    assert.equal(url.searchParams.get("token"), null);
    assert.equal(listed.headers.Authorization, "Bearer review-key");
    assert.equal(listed.headers["X-Actor-Id"], "discord-reviewer");
  }
});

test("takes the actor from the session and drops one supplied in the body", () => {
  const plan = planCommunityReview({
    ...base,
    method: "POST",
    segments: ["applications", "case-1", "decision"],
    query: { actorId: "browser-actor" },
    body: { actorId: "browser-actor", action: "escalate", expectedRevision: 2, idempotencyKey: "key-1", reason: "needs the owner" },
  });
  assert.equal(plan.ok, true);
  if (plan.ok) {
    assert.equal(plan.headers["X-Actor-Id"], "discord-reviewer");
    assert.equal(JSON.parse(plan.body ?? "{}").actorId, undefined);
    assert.equal(new URL(plan.url).searchParams.get("actorId"), null);
  }
});

test("marks the frozen image as a no-store PNG", () => {
  const plan = planCommunityReview({
    ...base,
    method: "GET",
    segments: ["applications", "case-1", "image"],
    query: {},
    body: undefined,
  });
  assert.equal(plan.ok, true);
  if (plan.ok) {
    assert.equal(plan.image, true);
    assert.equal(plan.headers.Accept, "image/png");
    assert.equal(REVIEW_CACHE_CONTROL, "private, no-store");
  }
});

test("marks the signed-in reviewer's own application before a decision", () => {
  const reviewers = "111:999:owner;222:-:owner";
  const marked = markSelfReview(
    { applications: [{ caseId: "a", subjectXId: "999" }, { caseId: "b", subjectXId: "1000" }] },
    "111",
    reviewers,
  );
  assert.equal(marked.applications[0].selfReview, true);
  assert.equal(marked.applications[1].selfReview, false);
  assert.equal(markSelfReview({ subjectXId: "999" }, "222", reviewers).selfReview, false);
});

test("maps reviewer errors into plain words", () => {
  assert.equal(reviewErrorMessage(403, "not_reviewer"), "You are not a community reviewer.");
  assert.equal(reviewErrorMessage(403, "self_review"), "Your partner must review this");
  assert.equal(reviewErrorMessage(403, "owner_required"), "Only the owner can decide this case.");
  assert.equal(reviewErrorMessage(409, "stale_revision"), "Someone else changed this case; reload");
  assert.equal(reviewErrorMessage(502, "unavailable"), "MonkeVision is unavailable. Try again later.");
  assert.equal(reviewErrorMessage(403, "something_else"), null);
});

test("says what a community decision did, in plain words", () => {
  assert.equal(decisionSuccess("approve_tribute", "approved_active"), "Approved. This Community Monke is now recognised.");
  assert.equal(decisionSuccess("approve_custom", "approved_pending_registry"), "Approved. This Community Monke is being registered.");
  assert.equal(decisionSuccess("revoke", "revoked"), "Revoked. This artwork is no longer recognised.");
  assert.equal(decisionSuccess("reject", "rejected"), "Rejected. This application will not be recognised.");
  assert.equal(decisionSuccess("request_information", "needs_information"), "Information requested. The applicant can answer from their status page.");
  assert.equal(decisionSuccess("escalate", "pending_review"), "Escalated. Only the owner can decide this case.");
  assert.equal(decisionBusyLabel("approve_tribute"), "approving…");
  assert.equal(decisionBusyLabel("revoke"), "revoking…");
});

test("names a failed decision without hiding the reason", () => {
  assert.equal(decisionFailure({ code: "stale_revision" }), "Someone else changed this case; reload");
  assert.equal(decisionFailure({ code: "self_review" }), "Your partner must review this");
  assert.equal(decisionFailure({ code: "unavailable" }), "MonkeVision is unavailable. Try again later.");
  assert.equal(decisionFailure({ message: "Community review service is unavailable" }), "MonkeVision is unavailable. Try again later.");
});

test("drops a decided case from the pending queue", () => {
  const queue = [{ caseId: "cc_keep", state: "pending_review" }, { caseId: "cc_done", state: "pending_review" }];
  assert.deepEqual(queueAfterDecision(queue, "cc_done", "approved_active"), [{ caseId: "cc_keep", state: "pending_review" }]);
  assert.deepEqual(queueAfterDecision(queue, "cc_done", "revoked"), [{ caseId: "cc_keep", state: "pending_review" }]);
  assert.deepEqual(queueAfterDecision(queue, "cc_done", "pending_review"), queue);
  assert.deepEqual(
    queueAfterDecision(queue, "cc_done", "approved_active", "approved_active,approved_pending_registry"),
    queue,
  );
  assert.equal(submittedInRange("2026-12-03T12:00:00.000Z", "2026-12-03", "2026-12-03"), true);
  assert.equal(submittedInRange("2026-12-02T12:00:00.000Z", "2026-12-03", "2026-12-03"), false);
});
