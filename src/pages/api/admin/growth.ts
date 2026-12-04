import type { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../../utils/mongoConnect";
import { requireAdmin } from "../../../../utils/adminAuth";

export const dynamic = "force-dynamic";

function iso(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === "string" && !Number.isNaN(new Date(value).getTime())) {
    return new Date(value).toISOString();
  }
  return null;
}

// Stored Saga sale totals only. This route does not call a provider.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method Not Allowed" });
  if (!(await requireAdmin(req, res))) return;
  res.setHeader("Cache-Control", "no-store");

  const sales = (await getClient()).db().collection("sales");
  const filter = { signature: { $type: "string" } };
  const [count, oldest, newest] = await Promise.all([
    sales.countDocuments(filter),
    sales.find(filter).sort({ createdAt: 1 }).limit(1).project({ createdAt: 1 }).next(),
    sales.find(filter).sort({ createdAt: -1 }).limit(1).project({ createdAt: 1 }).next(),
  ]);

  return res.status(200).json({
    count,
    oldest: iso(oldest?.createdAt),
    newest: iso(newest?.createdAt),
  });
}
