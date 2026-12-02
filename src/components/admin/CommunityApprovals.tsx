import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { REJECTION_CODES } from "../../../utils/communityReview";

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
] as const;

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
  const [notice, setNotice] = useState<string | null>(null);
  const keys = useRef<Record<string, string>>({});

  const loadQueue = useCallback(async (after?: string) => {
    const params = new URLSearchParams({ state: "pending_review", limit: "20" });
    if (after) params.set("after", after);
    const page = await reviewApi<QueuePage>(`applications?${params.toString()}`);
    setQueue((current) => (after ? [...current, ...page.applications] : page.applications));
    setNextAfter(page.nextAfter);
  }, []);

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
    setNotice(null);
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
    if (detail.selfReview) {
      setError("Your partner must review this");
      return;
    }
    if (!reason.trim()) {
      setError("Write a reason before sending a decision.");
      return;
    }
    if (action === "approve_custom" && parentToken && !/^\d{1,6}$/.test(parentToken)) {
      setError("A parent token is a Saga token number.");
      return;
    }
    setError(null);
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
      setNotice(result.state === "approved_pending_registry" ? "approved, registering…" : `Decision recorded: ${result.state.replaceAll("_", " ")}.`);
      setDetail(result);
      await loadQueue();
    } catch (value) {
      const failure = value instanceof ReviewError ? value : new ReviewError("The decision could not be sent.");
      setError(failure.message);
      if (failure.code === "stale_revision") {
        delete keys.current[`${detail.caseId}:${action}`];
        await loadCase(detail.caseId);
      }
    }
  };

  const revoke = async () => {
    if (!detail?.communityAssetId) return;
    if (!reason.trim()) {
      setError("Write a reason before revoking an approval.");
      return;
    }
    const idempotencyKey = keyFor("revoke");
    try {
      const result = await reviewApi<CaseDetail>(`assets/${detail.communityAssetId}/revoke`, {
        method: "POST",
        body: JSON.stringify({ reason: reason.trim(), idempotencyKey }),
      });
      delete keys.current[`${detail.caseId}:revoke`];
      setDetail(result);
      setNotice("Approval revoked.");
    } catch (value) {
      setError(value instanceof Error ? value.message : "The approval could not be revoked.");
    }
  };

  return (
    <div className="space-y-4">
      <p className="border-2 border-amber-300 p-3 text-xxs text-amber-300">
        Decisions are sent to MonkeVision as the signed-in reviewer. The review key stays on the server.
      </p>
      {error && <p className="border-2 border-red-400 p-3 text-xxs text-red-300">{error}</p>}
      {notice && <p className="border-2 border-monke-green p-3 text-xxs text-monke-green">{notice}</p>}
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
      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        <Box title="queue, oldest first">
          <ul className="space-y-2">
            {queue.map((item) => (
              <li key={item.caseId}>
                <button onClick={() => void openCase(item.caseId)} className="w-full border border-gray-700 p-2 text-left text-xxs hover:border-white">
                  <span className="block font-bold">{item.requestType}</span>
                  <span className="block text-gray-400">{new Date(item.submittedAt).toLocaleString()}</span>
                  {item.selfReview && <span className="mt-1 block font-bold text-amber-300">Your partner must review this</span>}
                </button>
              </li>
            ))}
          </ul>
          {queue.length === 0 && <p className="text-xxs text-gray-400">No cases are waiting.</p>}
          {nextAfter && (
            <button onClick={() => void loadQueue(nextAfter).catch((value) => setError(value.message))} className="monke-button mt-3">
              older cases
            </button>
          )}
        </Box>
        {detail && (
          <div className="space-y-4">
            <Box title={`case ${detail.caseId}`}>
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
                  <button key={action} onClick={() => void decide(action)} className="monke-button" disabled={detail.selfReview}>{label}</button>
                ))}
                {detail.communityAssetId && (
                  <button onClick={() => void revoke()} className="monke-button border-red-400 text-red-300">revoke approval</button>
                )}
              </div>
            </Box>
          </div>
        )}
      </div>
    </div>
  );
}
