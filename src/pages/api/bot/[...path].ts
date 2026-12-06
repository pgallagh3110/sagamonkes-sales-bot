import { randomUUID } from "crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../../utils/mongoConnect";
import { loadBounceWeekly } from "../../../../utils/bounceStats";
import { lastResult } from "../../../../utils/watchdog";
import { planCommunityReview } from "../../../../utils/communityReview";
import { handleBotRequest } from "../../../../utils/botApi";

export const dynamic = "force-dynamic";

function baseSignalUrl(): string {
  return (process.env.MONKESIGNAL_BASE_URL ?? "").trim().replace(/\/$/, "");
}

function signalToken(scope: "read" | "control"): string {
  const read = (process.env.MONKESIGNAL_ADMIN_READ_TOKEN ?? "").trim();
  const control = (process.env.MONKESIGNAL_ADMIN_CONTROL_TOKEN ?? "").trim();
  return scope === "control" ? control : read || control;
}

async function signalFetch(
  path: string,
  operatorId: string,
  init?: { method?: string; body?: unknown; scope?: "read" | "control" },
): Promise<{ ok: boolean; status: number; body: any }> {
  const serviceUrl = baseSignalUrl();
  const token = signalToken(init?.scope ?? "read");
  if (!serviceUrl || !token) return { ok: false, status: 503, body: { error: "MonkeSignal is not configured" } };
  const requestId = randomUUID();
  try {
    const upstream = await fetch(new URL(`/api/v1/admin/${path}`, serviceUrl), {
      method: init?.method ?? "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "x-monkesignal-actor": `discord:${operatorId}`,
        "x-request-id": requestId,
      },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await upstream.json().catch(() => ({}));
    return { ok: upstream.ok, status: upstream.status, body };
  } catch {
    return { ok: false, status: 502, body: { error: "Can't reach MonkeSignal" } };
  }
}

async function communityApplications(state: string, operatorId: string) {
  const plan = planCommunityReview({
    method: "GET",
    segments: ["applications"],
    query: { state, limit: "50" },
    body: null,
    // MonkeVision COMMUNITY_REVIEWERS matches the bare Discord id.
    actorId: operatorId,
    baseUrl: process.env.MONKEVISION_BASE_URL ?? "",
    token: process.env.MONKEVISION_COMMUNITY_REVIEW_KEY ?? "",
  });
  if (!plan.ok) return { ok: false, status: plan.status, body: { error: plan.error } };
  try {
    const upstream = await fetch(plan.url, {
      method: plan.method,
      headers: plan.headers,
      signal: AbortSignal.timeout(10_000),
    });
    const body = await upstream.json().catch(() => ({}));
    return { ok: upstream.ok, status: upstream.status, body };
  } catch {
    return { ok: false, status: 502, body: { error: "Can't reach MonkeVision" } };
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  const segments = Array.isArray(req.query.path) ? req.query.path : [];
  const path = segments.join("/");
  const headers: Record<string, string | string[] | undefined> = {};
  for (const [name, value] of Object.entries(req.headers)) headers[name] = value;

  const result = await handleBotRequest(
    {
      method: req.method ?? "GET",
      path,
      headers,
      body: req.body,
    },
    {
      getDb: async () => (await getClient()).db(),
      lastResult,
      loadBounceWeekly,
      signalGet: (signalPath, operatorId) => signalFetch(signalPath, operatorId),
      signalPause: (reason, operatorId) =>
        signalFetch("pause", operatorId, { method: "POST", body: { reason }, scope: "control" }),
      communityApplications,
    },
  );

  return res.status(result.status).json(result.body);
}
