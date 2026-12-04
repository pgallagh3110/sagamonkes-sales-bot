import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  REJECTION_CODES,
  decisionBusyLabel,
  decisionFailure,
  decisionSuccess,
  queueAfterDecision,
  REVIEW_VIEWS,
  submittedInRange,
  type ReviewAction,
} from "../../../utils/communityReview";

interface QueueItem {
  caseId: string;
  subjectXId: string;
  state: string;
  requestType: string;
  submittedAt: string;
  revision: number;
  selfReview?: boolean;
}

interface QueuePage {
  applications: QueueItem[];
  nextAfter: string | null;
}

interface Metrics {
  queue: number;
  oldestPendingSubmittedAt: string | null;
  submittedToday: number;
}

interface Screening {
  officialStatus?: string;
  officialCandidates?: { source: string; sourceAssetId: string; name: string | null; similarity: number }[];
  similarApprovedCaseIds?: string[];
}

interface HistoryEntry {
  at: string;
  actor: string;
  action: string;
  from: string | null;
  to: string;
  reason?: string;
}

interface CaseDetail {
  caseId: string;
  subjectXId: string;
  state: string;
  revision: number;
  requestType: string;
  parentTokenHint: string | null;
  explanation: string;
  notes: { at: string; text: string }[];
  screening?: Screening;
  history?: HistoryEntry[];
  communityAssetId: string | null;
  escalated: boolean;
  selfReview?: boolean;
}

const ACTIONS = [
  ["approve_custom", "approve custom"],
  ["approve_tribute", "approve tribute"],
  ["request_information", "request information"],
  ["reject", "reject"],
  ["escalate", "escalate"],
] as const satisfies ReadonlyArray<readonly [ReviewAction, string]>;

interface DecisionBanner {
  tone: "success" | "error";
  text: string;
}

class ReviewError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

async function reviewApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/admin/monkevision/community/${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (response.headers.get("content-type")?.includes("image/")) {
    throw new ReviewError("This response is an image.");
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new ReviewError(body.error ?? `Request failed (${response.status})`, body.code);
  return body as T;
}

function Box({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-2 border-white bg-monke-bg p-4">
      <h3 className="mb-4 text-xs font-bold lowercase">{title}</h3>
      {children}
    </section>
  );
}

export function CommunityApprovals() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [nextAfter, setNextAfter] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [reason, setReason] = useState("");
  const [reasonCode, setReasonCode] = useState<(typeof REJECTION_CODES)[number]>("unrelated_art");
  const [parentToken, setParentToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<DecisionBanner | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("pending_review");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const keys = useRef<Record<string, string>>({});

  useEffect(() => {
    if (!banner) return;
    const timer = window.setTimeout(() => setBanner(null), 6000);
    return () => window.clearTimeout(timer);
  }, [banner]);

  const loadQueue = useCallback(async (after?: string) => {
    const params = new URLSearchParams({ state: statusFilter, limit: "50" });
    if (after) params.set("after", after);
    const page = await reviewApi<QueuePage>(`applications?${params.toString()}`);
    setQueue((current) => (after ? [...current, ...page.applications] : page.applications));
    setNextAfter(page.nextAfter);
  }, [statusFilter]);

  const loadCase = useCallback(async (caseId: string) => {
    setDetail(await reviewApi<CaseDetail>(`applications/${caseId}`));
  }, []);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const [nextMetrics] = await Promise.all([
        reviewApi<Metrics>("metrics"),
        loadQueue(),
      ]);
      setMetrics(nextMetrics);
      if (selected) await loadCase(selected);
    } catch (value) {
      setError(value instanceof Error ? value.message : "Could not load the queue.");
    }
  }, [loadCase, loadQueue, selected]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openCase = async (caseId: string) => {
    setSelected(caseId);
    setBanner(null);
    setError(null);
    try {
      await loadCase(caseId);
    } catch (value) {
      setError(value instanceof Error ? value.message : "Could not open the case.");
    }
  };

  const keyFor = (action: string) => {
    const id = `${detail?.caseId}:${action}`;
    keys.current[id] ??= crypto.randomUUID();
    return keys.current[id];
  };

  const decide = async (action: (typeof ACTIONS)[number][0]) => {
    if (!detail) return;
    if (pendingAction) return;
    if (detail.selfReview) {
      setBanner({ tone: "error", text: "Your partner must review this" });
      return;
    }
    if (!reason.trim()) {
      setBanner({ tone: "error", text: "Write a reason before sending a decision." });
      return;
    }
    if (action === "approve_custom" && parentToken && !/^\d{1,6}$/.test(parentToken)) {
      setBanner({ tone: "error", text: "A parent token is a Saga token number." });
      return;
    }
    setBanner(null);
    setPendingAction(action);
    const idempotencyKey = keyFor(action);
    try {
      const result = await reviewApi<CaseDetail>(`applications/${detail.caseId}/decision`, {
        method: "POST",
        body: JSON.stringify({
          action,
          expectedRevision: detail.revision,
          idempotencyKey,
          reason: reason.trim(),
          ...(action === "reject" ? { reasonCode } : {}),
          ...(action === "approve_custom" && parentToken ? { parentSourceAssetId: parentToken } : {}),
        }),
      });
      delete keys.current[`${detail.caseId}:${action}`];
      setDetail(result);
      setQueue((current) => queueAfterDecision(current, detail.caseId, result.state, statusFilter));
      setBanner({ tone: "success", text: decisionSuccess(action, result.state) });
      try {
        await loadQueue();
      } catch {
        // The decision is already saved. The pending list was updated locally.
      }
    } catch (value) {
      const failure = value instanceof ReviewError ? value : new ReviewError("The decision could not be sent.");
      setBanner({ tone: "error", text: decisionFailure(failure) });
      if (failure.code === "stale_revision") {
        delete keys.current[`${detail.caseId}:${action}`];
        await loadCase(detail.caseId);
      }
    } finally {
      setPendingAction(null);
    }
  };

  const revoke = async () => {
    if (!detail?.communityAssetId || pendingAction) return;
    if (!reason.trim()) {
      setBanner({ tone: "error", text: "Write a reason before revoking an approval." });
      return;
    }
    setBanner(null);
    setPendingAction("revoke");
    const idempotencyKey = keyFor("revoke");
    try {
      const result = await reviewApi<CaseDetail>(`assets/${detail.communityAssetId}/revoke`, {
        method: "POST",
        body: JSON.stringify({ reason: reason.trim(), idempotencyKey }),
      });
      delete keys.current[`${detail.caseId}:revoke`];
      setDetail(result);
      setQueue((current) => queueAfterDecision(current, detail.caseId, result.state || "revoked", statusFilter));
      setBanner({ tone: "success", text: decisionSuccess("revoke", result.state || "revoked") });
    } catch (value) {
      const failure = value instanceof ReviewError ? value : new ReviewError("The approval could not be revoked.");
      setBanner({ tone: "error", text: decisionFailure(failure) });
    } finally {
      setPendingAction(null);
    }
  };

  const visible = queue.filter((item) => submittedInRange(item.submittedAt, fromDate, toDate));

  return (
    <div className="space-y-4">
      <p className="border-2 border-amber-300 p-3 text-xxs text-amber-300">
        Decisions are sent to MonkeVision as the signed-in reviewer. The review key stays on the server.
      </p>
      {error && <p className="border-2 border-red-400 p-3 text-xs text-red-300" role="alert">{error}</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ["queue", metrics ? String(metrics.queue) : "…"],
          ["oldest case", metrics?.oldestPendingSubmittedAt ? new Date(metrics.oldestPendingSubmittedAt).toLocaleString() : "none"],
          ["today's submissions", metrics ? String(metrics.submittedToday) : "…"],
        ].map(([label, value]) => (
          <div key={label} className="border border-gray-700 bg-monke-card p-3">
            <div className="text-xms text-gray-500">{label}</div>
            <div className="mt-2 text-xs font-bold">{value}</div>
          </div>
        ))}
      </div>
      <Box title="submissions">
        <div className="mb-3 flex flex-wrap gap-3 text-xxs">
          <label className="grid gap-1">
            status
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="border border-gray-700 bg-monke-bg px-2 py-1">
              {REVIEW_VIEWS.map((view) => <option key={view.id} value={view.id}>{view.label}</option>)}
            </select>
          </label>
          <label className="grid gap-1">
            from
            <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className="border border-gray-700 bg-monke-bg px-2 py-1" />
          </label>
          <label className="grid gap-1">
            to
            <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} className="border border-gray-700 bg-monke-bg px-2 py-1" />
          </label>
        </div>
        <div className="max-h-80 overflow-auto border border-gray-700">
          <table className="w-full border-collapse text-xxs">
            <thead className="sticky top-0 bg-monke-bg">
              <tr>
                <th className="p-2 text-left">submitted</th>
                <th className="p-2 text-left">type</th>
                <th className="p-2 text-left">status</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 ? (
                <tr><td className="p-2 text-gray-400" colSpan={3}>No cases in this view.</td></tr>
              ) : visible.map((item) => (
                <tr key={item.caseId} className={item.caseId === selected ? "bg-monke-card" : undefined}>
                  <td className="border-t border-gray-800 p-2">
                    <button type="button" onClick={() => void openCase(item.caseId)} className="underline">
                      {new Date(item.submittedAt).toLocaleString()}
                    </button>
                  </td>
                  <td className="border-t border-gray-800 p-2">{item.requestType.replaceAll("_", " ")}</td>
                  <td className="border-t border-gray-800 p-2">{item.state.replaceAll("_", " ")}{item.selfReview ? " · partner review" : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {nextAfter && (
          <button onClick={() => void loadQueue(nextAfter).catch((value) => setError(value instanceof Error ? value.message : "Could not load older cases."))} className="monke-button mt-3">
            older cases
          </button>
        )}
      </Box>
      {detail && (
          <div className="space-y-4">
            {banner && (
              <p
                role="status"
                className={`flex items-start justify-between gap-3 border-2 p-3 text-xs font-bold ${banner.tone === "error" ? "border-red-400 text-red-300" : "border-monke-green text-monke-green"}`}
              >
                <span>{banner.text}</span>
                <button type="button" onClick={() => setBanner(null)} className="text-xms underline">dismiss</button>
              </p>
            )}
            <Box title={`case ${detail.caseId}`}>
              <p className="mb-3">
                <span className="inline-block border-2 border-white px-2 py-1 text-xs font-bold">{detail.state.replaceAll("_", " ")}</span>
              </p>
              {detail.selfReview && (
                <p className="mb-3 border-2 border-amber-300 p-3 text-xs font-bold text-amber-300">Your partner must review this</p>
              )}
              {detail.state === "approved_pending_registry" && (
                <p className="mb-3 text-xs font-bold">approved, registering…</p>
              )}
              <Image
                unoptimized
                width={112}
                height={112}
                src={`/api/admin/monkevision/community/applications/${detail.caseId}/image`}
                alt="Frozen avatar submitted with this application"
                className="mb-4 h-28 w-28 border border-gray-700 object-contain"
              />
              <p className="text-xxs">
                X account{" "}
                <a className="underline" href={`https://x.com/i/user/${detail.subjectXId}`} target="_blank" rel="noreferrer">
                  {detail.subjectXId}
                </a>
              </p>
              <p className="mt-2 text-xxs">Request: {detail.requestType}. Revision {detail.revision}. State: {detail.state.replaceAll("_", " ")}.</p>
              {detail.parentTokenHint && <p className="mt-2 text-xxs">Applicant parent hint: {detail.parentTokenHint}</p>}
              {detail.escalated && <p className="mt-2 text-xxs">This case is escalated. Only the owner can decide it.</p>}
              <p className="mt-3 whitespace-pre-wrap text-xs">{detail.explanation || "No explanation."}</p>
            </Box>
            <Box title="screening">
              <p className="text-xxs">Official match: {detail.screening?.officialStatus ?? "unknown"}</p>
              <ul className="mt-2 space-y-1 text-xxs text-gray-300">
                {(detail.screening?.officialCandidates ?? []).map((candidate) => (
                  <li key={`${candidate.source}:${candidate.sourceAssetId}`}>
                    {candidate.source} {candidate.sourceAssetId} {candidate.name ?? ""} similarity {candidate.similarity}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xxs">Similar approved cases: {(detail.screening?.similarApprovedCaseIds ?? []).join(", ") || "none"}</p>
            </Box>
            <Box title="notes and history">
              <ul className="space-y-2 text-xxs">
                {(detail.notes ?? []).map((note, index) => (
                  <li key={`${note.at}:${index}`}>{note.text}</li>
                ))}
                {(detail.history ?? []).map((entry, index) => (
                  <li key={`${entry.at}:${index}`}>
                    {entry.action}: {entry.from ?? "new"} to {entry.to}
                    {entry.reason ? ` — ${entry.reason}` : ""}
                  </li>
                ))}
              </ul>
            </Box>
            <Box title="decision">
              <label className="block text-xms text-gray-500">
                reason
                <textarea value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 w-full border border-gray-700 bg-monke-card p-2 text-xs" rows={3} />
              </label>
              <label className="mt-3 block text-xms text-gray-500">
                rejection code
                <select value={reasonCode} onChange={(event) => setReasonCode(event.target.value as (typeof REJECTION_CODES)[number])} className="mt-1 w-full border border-gray-700 bg-monke-card p-2 text-xs">
                  {REJECTION_CODES.map((code) => (
                    <option key={code} value={code}>{code.replaceAll("_", " ")}</option>
                  ))}
                </select>
              </label>
              <label className="mt-3 block text-xms text-gray-500">
                parent token, optional for a custom approval
                <input value={parentToken} onChange={(event) => setParentToken(event.target.value)} className="mt-1 w-full border border-gray-700 bg-monke-card p-2 text-xs" />
              </label>
              <div className="mt-4 flex flex-wrap gap-2">
                {ACTIONS.map(([action, label]) => (
                  <button
                    key={action}
                    onClick={() => void decide(action)}
                    className="monke-button"
                    disabled={detail.selfReview || pendingAction !== null}
                  >
                    {pendingAction === action ? decisionBusyLabel(action) : label}
                  </button>
                ))}
                {detail.communityAssetId && (
                  <button
                    onClick={() => void revoke()}
                    className="monke-button border-red-400 text-red-300"
                    disabled={pendingAction !== null}
                  >
                    {pendingAction === "revoke" ? "revoking…" : "revoke approval"}
                  </button>
                )}
              </div>
            </Box>
          </div>
        )}
    </div>
  );
}
