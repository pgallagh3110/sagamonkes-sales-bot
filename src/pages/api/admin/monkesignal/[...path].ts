import { randomUUID } from "crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdmin } from "../../../../../utils/adminAuth";

type Scope = "read" | "control";

interface AllowedRoute {
  methods: readonly string[];
  controlMethods: readonly string[];
  query: readonly string[];
}

const STATIC_ROUTES: Record<string, AllowedRoute> = {
  status: { methods: ["GET"], controlMethods: [], query: [] },
  settings: { methods: ["GET", "PUT"], controlMethods: ["PUT"], query: [] },
  usage: { methods: ["GET"], controlMethods: [], query: ["period"] },
  "alerts/test": { methods: ["POST"], controlMethods: ["POST"], query: [] },
  "crm/advocates": { methods: ["GET"], controlMethods: [], query: [] },
  activity: { methods: ["GET"], controlMethods: [], query: ["status", "cursor"] },
  jobs: { methods: ["GET", "POST"], controlMethods: ["POST"], query: ["cursor"] },
  "jobs/preview": { methods: ["POST"], controlMethods: ["POST"], query: [] },
  "jobs/catchup": { methods: ["POST"], controlMethods: ["POST"], query: [] },
  "jobs/classify-drain": { methods: ["POST"], controlMethods: ["POST"], query: [] },
  pause: { methods: ["POST"], controlMethods: ["POST"], query: [] },
  resume: { methods: ["POST"], controlMethods: ["POST"], query: [] },
  enable: { methods: ["POST"], controlMethods: ["POST"], query: [] },
  disable: { methods: ["POST"], controlMethods: ["POST"], query: [] },
  campaigns: { methods: ["GET", "POST"], controlMethods: ["POST"], query: ["cursor"] },
};

function routeFor(path: string): AllowedRoute | null {
  if (STATIC_ROUTES[path]) return STATIC_ROUTES[path];
  if (/^campaigns\/[a-f0-9]{24}$/i.test(path)) {
    return { methods: ["PUT"], controlMethods: ["PUT"], query: [] };
  }
  if (/^campaigns\/[a-f0-9]{24}\/action$/i.test(path)) {
    return { methods: ["POST"], controlMethods: ["POST"], query: [] };
  }
  if (/^activity\/[a-f0-9]{24}\/review$/i.test(path)) {
    return { methods: ["POST"], controlMethods: ["POST"], query: [] };
  }
  if (/^jobs\/[a-f0-9]{24}\/retry$/i.test(path)) {
    return { methods: ["POST"], controlMethods: ["POST"], query: [] };
  }
  return null;
}

function baseUrl(): string {
  return (process.env.MONKESIGNAL_BASE_URL ?? "").trim().replace(/\/$/, "");
}

function token(scope: Scope): string {
  const read = (process.env.MONKESIGNAL_ADMIN_READ_TOKEN ?? "").trim();
  const control = (process.env.MONKESIGNAL_ADMIN_CONTROL_TOKEN ?? "").trim();
  return scope === "control" ? control : read || control;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  res.setHeader("Cache-Control", "no-store");

  const segments = Array.isArray(req.query.path) ? req.query.path : [];
  const path = segments.join("/");
  const allowed = routeFor(path);
  const method = req.method ?? "GET";
  if (!allowed) return res.status(404).json({ error: "Unknown MonkeSignal route" });
  if (!allowed.methods.includes(method)) {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  const serviceUrl = baseUrl();
  const serviceToken = token(
    allowed.controlMethods.includes(method) ? "control" : "read",
  );
  if (!serviceUrl || !serviceToken) {
    return res.status(503).json({
      error: "MonkeSignal admin connection is not configured",
    });
  }

  let destination: URL;
  try {
    destination = new URL(`/api/v1/admin/${path}`, serviceUrl);
  } catch {
    return res.status(503).json({ error: "Invalid MonkeSignal service configuration" });
  }
  for (const name of allowed.query) {
    const value = req.query[name];
    if (typeof value === "string" && value.length <= 200) {
      destination.searchParams.set(name, value);
    }
  }

  const requestId = randomUUID();
  let upstream: Response;
  try {
    upstream = await fetch(destination, {
      method,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${serviceToken}`,
        "Content-Type": "application/json",
        "x-monkesignal-actor": `discord:${admin.discordId}`,
        "x-request-id": requestId,
      },
      body: method === "GET" ? undefined : JSON.stringify(req.body ?? {}),
      signal: AbortSignal.timeout(path === "jobs/catchup" ? 30_000 : 10_000),
    });
  } catch {
    return res.status(502).json({
      error: "Can't reach MonkeSignal.",
      requestId,
    });
  }

  const body = await upstream.json().catch(() => null);
  if (body === null || typeof body !== "object") {
    return res.status(502).json({
      error: "Can't reach MonkeSignal.",
      requestId,
    });
  }
  if (!upstream.ok) {
    return res.status(upstream.status >= 500 ? 502 : upstream.status).json({
      error:
        "error" in body && typeof body.error === "string"
          ? body.error
          : `MonkeSignal request failed (${upstream.status})`,
      requestId,
    });
  }

  return res.status(upstream.status).json(body ?? {});
}
