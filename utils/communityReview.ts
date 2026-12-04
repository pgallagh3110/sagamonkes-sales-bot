export const REVIEW_CACHE_CONTROL = "private, no-store";

export const REJECTION_CODES = [
  "unrelated_art",
  "insufficient_context",
  "duplicate_case",
  "misleading_official_claim",
  "impersonation",
  "rights_dispute",
  "content_policy",
  "abuse",
  "invalid_image",
] as const;

export interface ReviewQuery {
  [name: string]: string | string[] | undefined;
}

export interface ReviewPlanInput {
  method: string;
  segments: string[];
  query: ReviewQuery;
  body: unknown;
  actorId: string;
  baseUrl: string;
  token: string;
}

export type ReviewPlan =
  | { ok: false; status: number; error: string }
  | {
      ok: true;
      url: string;
      method: string;
      headers: Record<string, string>;
      body?: string;
      image: boolean;
    };

function allowed(method: string, path: string): boolean {
  if (method === "GET" && path === "applications") return true;
  if (method === "GET" && /^applications\/[^/]+$/.test(path)) return true;
  if (method === "GET" && /^applications\/[^/]+\/image$/.test(path)) return true;
  if (method === "POST" && /^applications\/[^/]+\/decision$/.test(path)) return true;
  if (method === "POST" && /^assets\/[^/]+\/revoke$/.test(path)) return true;
  if (method === "GET" && (path === "metrics" || path === "settings")) return true;
  return false;
}

export function planCommunityReview(input: ReviewPlanInput): ReviewPlan {
  const path = input.segments.join("/");
  const method = input.method.toUpperCase();
  if (!allowed(method, path)) {
    return { ok: false, status: 404, error: "Unknown community review route" };
  }
  const actorId = input.actorId.trim();
  if (!actorId) return { ok: false, status: 401, error: "Reviewer session is missing" };
  const baseUrl = input.baseUrl.trim().replace(/\/$/, "");
  const token = input.token.trim();
  if (!baseUrl || !token) {
    return { ok: false, status: 503, error: "Community review connection is not configured" };
  }
  let destination: URL;
  try {
    destination = new URL(`/api/v1/admin/community/${path}`, baseUrl);
  } catch {
    return { ok: false, status: 503, error: "Invalid community review configuration" };
  }
  if (path === "applications") {
    for (const name of ["state", "after", "limit"]) {
      const value = input.query[name];
      if (typeof value === "string" && value.length > 0 && value.length <= 200) {
        destination.searchParams.set(name, value);
      }
    }
  }
  const image = method === "GET" && path.endsWith("/image");
  const headers: Record<string, string> = {
    Accept: image ? "image/png" : "application/json",
    Authorization: `Bearer ${token}`,
    "X-Actor-Id": actorId,
  };
  let body: string | undefined;
  if (method !== "GET") {
    const source =
      input.body && typeof input.body === "object"
        ? { ...(input.body as Record<string, unknown>) }
        : {};
    delete source.actorId;
    delete source.actor;
    delete source["X-Actor-Id"];
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(source);
  }
  return { ok: true, url: destination.toString(), method, headers, body, image };
}

export interface ReviewerLink {
  actorId: string;
  xId: string | null;
}

/** `discordId:xId:role;…`, the same shape MonkeVision stores. An xId of `-` means none. */
export function parseReviewerLinks(raw: string | undefined): ReviewerLink[] {
  return (raw ?? "")
    .split(";")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .flatMap((entry) => {
      const [actorId, xId, role] = entry.split(":").map((part) => part.trim());
      if (!actorId || !xId || (role !== "reviewer" && role !== "owner")) return [];
      return [{ actorId, xId: xId === "-" ? null : xId }];
    });
}

export function signedInReviewerOwnsAccount(
  actorId: string,
  subjectXId: string,
  reviewers: string | undefined,
): boolean {
  return parseReviewerLinks(reviewers).some((reviewer) => reviewer.actorId === actorId && reviewer.xId === subjectXId);
}

export function markSelfReview<T>(body: T, actorId: string, reviewers: string | undefined): T {
  if (!body || typeof body !== "object") return body;
  if (Array.isArray(body)) return body.map((item) => markSelfReview(item, actorId, reviewers)) as T;
  const record = body as Record<string, unknown>;
  const next: Record<string, unknown> = { ...record };
  if (typeof record.subjectXId === "string") {
    next.selfReview = signedInReviewerOwnsAccount(actorId, record.subjectXId, reviewers);
  }
  if (Array.isArray(record.applications)) {
    next.applications = record.applications.map((item) => markSelfReview(item, actorId, reviewers));
  }
  return next as T;
}

export function reviewErrorMessage(status: number, code: string | undefined): string | null {
  if (status >= 500 || code === "unavailable") return "MonkeVision is unavailable. Try again later.";
  if (status === 403 && code === "not_reviewer") return "You are not a community reviewer.";
  if (status === 403 && code === "self_review") return "Your partner must review this";
  if (status === 403 && code === "owner_required") return "Only the owner can decide this case.";
  if (status === 409 && code === "stale_revision") return "Someone else changed this case; reload";
  return null;
}

export type ReviewAction =
  | "approve_custom"
  | "approve_tribute"
  | "request_information"
  | "reject"
  | "escalate"
  | "revoke";

export function decisionSuccess(action: ReviewAction, state: string): string {
  if (action === "revoke" || state === "revoked") return "Revoked. This artwork is no longer recognised.";
  if (action === "approve_custom" || action === "approve_tribute") {
    return state === "approved_pending_registry"
      ? "Approved. This Community Monke is being registered."
      : "Approved. This Community Monke is now recognised.";
  }
  if (action === "reject") return "Rejected. This application will not be recognised.";
  if (action === "request_information") return "Information requested. The applicant can answer from their status page.";
  if (action === "escalate") return "Escalated. Only the owner can decide this case.";
  return `Decision recorded. This case is now ${state.replaceAll("_", " ")}.`;
}

export function decisionBusyLabel(action: string): string {
  if (action === "revoke") return "revoking…";
  if (action === "approve_custom" || action === "approve_tribute") return "approving…";
  if (action === "reject") return "rejecting…";
  if (action === "request_information") return "requesting…";
  if (action === "escalate") return "escalating…";
  return "sending…";
}

export function decisionFailure(input: { code?: string; message?: string }): string {
  if (input.code === "stale_revision") return "Someone else changed this case; reload";
  if (input.code === "self_review") return "Your partner must review this";
  if (input.code === "unavailable" || /unavailable/i.test(input.message ?? "")) {
    return "MonkeVision is unavailable. Try again later.";
  }
  return input.message || "The decision could not be sent.";
}

export const REVIEW_VIEWS = [
  { id: "pending_review", label: "needs a decision" },
  { id: "needs_information", label: "needs information" },
  { id: "approved_active,approved_pending_registry", label: "approved" },
  { id: "rejected", label: "not approved" },
  { id: "revoked", label: "revoked" },
  { id: "resolved_official,resolved_existing", label: "already recognised" },
  { id: "withdrawn,expired", label: "closed" },
] as const;

export function submittedInRange(submittedAt: string, from?: string, to?: string): boolean {
  const time = Date.parse(submittedAt);
  if (Number.isNaN(time)) return false;
  if (from) {
    const start = Date.parse(from);
    if (!Number.isNaN(start) && time < start) return false;
  }
  if (to) {
    const end = Date.parse(to.length === 10 ? `${to}T23:59:59.999Z` : to);
    if (!Number.isNaN(end) && time > end) return false;
  }
  return true;
}

export function queueAfterDecision<T extends { caseId: string }>(
  queue: T[],
  caseId: string,
  state: string,
  viewing = "pending_review",
): T[] {
  if (viewing.split(",").includes(state)) return queue;
  return queue.filter((item) => item.caseId !== caseId);
}

export function errorCode(body: unknown): string | undefined {
  if (!body || typeof body !== "object" || !("error" in body)) return undefined;
  const error = (body as { error?: unknown }).error;
  if (typeof error === "string") return undefined;
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return undefined;
}
