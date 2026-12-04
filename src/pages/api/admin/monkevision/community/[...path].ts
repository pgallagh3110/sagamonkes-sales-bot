import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdmin } from "../../../../../../utils/adminAuth";
import { REVIEW_CACHE_CONTROL, errorCode, markSelfReview, planCommunityReview, reviewErrorMessage } from "../../../../../../utils/communityReview";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  res.setHeader("Cache-Control", REVIEW_CACHE_CONTROL);

  const segments = Array.isArray(req.query.path) ? req.query.path : [];
  const plan = planCommunityReview({
    method: req.method ?? "GET",
    segments,
    query: req.query,
    body: req.body,
    actorId: admin.discordId,
    baseUrl: process.env.MONKEVISION_BASE_URL ?? "",
    token: process.env.MONKEVISION_COMMUNITY_REVIEW_KEY ?? "",
  });
  if (!plan.ok) return res.status(plan.status).json({ error: plan.error });

  let upstream: Response;
  try {
    upstream = await fetch(plan.url, {
      method: plan.method,
      headers: plan.headers,
      body: plan.body,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return res.status(502).json({
      error: "MonkeVision is unavailable. Try again later.",
      code: "unavailable",
    });
  }

  if (plan.image) {
    if (!upstream.ok) {
      return res.status(upstream.status === 404 ? 404 : 502).json({
        error: "The frozen image is not available.",
      });
    }
    const bytes = Buffer.from(await upstream.arrayBuffer());
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", REVIEW_CACHE_CONTROL);
    return res.status(200).send(bytes);
  }

  const body = await upstream.json().catch(() => null);
  if (!upstream.ok) {
    const code = errorCode(body);
    const mapped = reviewErrorMessage(upstream.status, code);
    const message =
      body &&
      typeof body === "object" &&
      "error" in body &&
      body.error &&
      typeof body.error === "object" &&
      "message" in body.error &&
      typeof body.error.message === "string"
        ? body.error.message
        : `Community review failed (${upstream.status})`;
    return res.status(upstream.status >= 500 ? 502 : upstream.status).json({
      error: mapped ?? message,
      ...(code ? { code } : {}),
    });
  }
  return res.status(upstream.status).json(
    markSelfReview(body ?? {}, admin.discordId, process.env.COMMUNITY_REVIEWERS),
  );
}
