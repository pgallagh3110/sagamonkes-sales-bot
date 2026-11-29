import type { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../../utils/mongoConnect";
import { requireAdmin } from "../../../../utils/adminAuth";
import { MAX_PER_MINUTE, SCOPES, Scope, createKey, deleteKey, listKeys, revokeKey } from "../../../../utils/apiKeys";

export const dynamic = "force-dynamic";

// MonkeMerits API keys.
//   GET                                   list keys (never the keys themselves)
//   POST   { name, scopes, perMinute }    create one; the response holds the key, once
//   PATCH  { prefix, action: "revoke" }   stop a key working
//   DELETE { prefix }                     remove a revoked key from the list
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  res.setHeader("Cache-Control", "no-store");

  const db = (await getClient()).db();
  const body = req.body ?? {};
  const prefix = typeof body.prefix === "string" && /^mm_live_[A-Za-z0-9_-]{8}$/.test(body.prefix) ? body.prefix : null;

  if (req.method === "GET") {
    return res.status(200).json({ keys: await listKeys(db), scopes: SCOPES });
  }

  if (req.method === "POST") {
    const name = String(body.name ?? "").trim().slice(0, 60);
    const scopes = (Array.isArray(body.scopes) ? body.scopes : []).map(String) as Scope[];
    const perMinute = Number(body.perMinute);
    if (!name) return res.status(400).json({ error: "Give the key a name" });
    if (!scopes.includes("public") || scopes.some((s) => !(s in SCOPES))) {
      return res.status(400).json({ error: "Scopes must include public" });
    }
    if (!Number.isInteger(perMinute) || perMinute < 1 || perMinute > MAX_PER_MINUTE) {
      return res.status(400).json({ error: `Requests per minute must be 1 to ${MAX_PER_MINUTE}` });
    }
    const { key } = await createKey(db, { name, scopes: [...new Set(scopes)], perMinute, by: admin.name });
    console.log(`API key "${name}" (${key.slice(0, 16)}) created by ${admin.name} (${admin.discordId}), scopes ${scopes.join(",")}`);
    return res.status(201).json({ key, keys: await listKeys(db) });
  }

  if (req.method === "PATCH") {
    if (!prefix || body.action !== "revoke") return res.status(400).json({ error: "Bad request" });
    if (!(await revokeKey(db, prefix, admin.name))) return res.status(404).json({ error: "No active key with that prefix" });
    console.log(`API key ${prefix} revoked by ${admin.name} (${admin.discordId})`);
    return res.status(200).json({ keys: await listKeys(db) });
  }

  if (req.method === "DELETE") {
    if (!prefix) return res.status(400).json({ error: "Bad request" });
    if (!(await deleteKey(db, prefix))) return res.status(404).json({ error: "Only revoked keys can be deleted" });
    console.log(`API key ${prefix} deleted by ${admin.name} (${admin.discordId})`);
    return res.status(200).json({ keys: await listKeys(db) });
  }

  return res.status(405).json({ error: "Method Not Allowed" });
}
