import crypto from "crypto";
import type { Db } from "mongodb";

// Keys for the MonkeMerits read API (merits.sagamonkes.com/api/v1), managed
// from the dashboard. The API itself (monkemerits-front, src/app/lib/apiKeys.ts)
// checks them; both share the api_keys collection, so the shape here must
// match that file.
//
// A key is mm_live_ + 32 random characters. It's shown once, when created:
// only its SHA-256 hash is stored, so the database never holds a usable key.

export const SCOPES = {
  public: "Leaderboard, user records and status: what the website shows",
  discord: "Also look users up by Discord id. MechaMonke only, never give it to anyone else",
} as const;
export type Scope = keyof typeof SCOPES;

export const MAX_PER_MINUTE = 6000;

interface KeyDoc {
  _id: string; // sha256 hex of the key
  prefix: string; // first 16 characters
  name: string;
  scopes: Scope[];
  perMinute: number;
  createdAt: Date;
  createdBy?: string;
  revokedAt?: Date | null;
  revokedBy?: string;
  lastUsedAt?: Date;
}

// What the dashboard sees: never the hash
export interface KeySummary {
  prefix: string;
  name: string;
  scopes: Scope[];
  perMinute: number;
  createdAt: string;
  createdBy: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  lastUsedAt: string | null;
}

const keys = (db: Db) => db.collection<KeyDoc>("api_keys");

const iso = (d?: Date | null) => (d ? new Date(d).toISOString() : null);

export async function listKeys(db: Db): Promise<KeySummary[]> {
  const docs = await keys(db).find({}).sort({ createdAt: -1 }).toArray();
  return docs.map((k) => ({
    prefix: k.prefix,
    name: k.name,
    scopes: k.scopes,
    perMinute: k.perMinute,
    createdAt: iso(k.createdAt)!,
    createdBy: k.createdBy ?? null,
    revokedAt: iso(k.revokedAt),
    revokedBy: k.revokedBy ?? null,
    lastUsedAt: iso(k.lastUsedAt),
  }));
}

// The indexes the API relies on (safe to run again)
async function ensureIndexes(db: Db) {
  await Promise.all([
    db.collection("meritsmerits").createIndex({ finalScore: -1, _id: 1 }),
    db.collection("meritsmerits").createIndex({ discordId: 1 }, { sparse: true }),
    keys(db).createIndex({ prefix: 1 }),
    db.collection("api_rate").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
  ]);
}

export async function createKey(db: Db, opts: { name: string; scopes: Scope[]; perMinute: number; by: string }) {
  await ensureIndexes(db);
  for (;;) {
    const key = `mm_live_${crypto.randomBytes(24).toString("base64url")}`;
    const prefix = key.slice(0, 16);
    if (await keys(db).countDocuments({ prefix }, { limit: 1 })) continue; // prefixes stay unique
    await keys(db).insertOne({
      _id: crypto.createHash("sha256").update(key).digest("hex"),
      prefix,
      name: opts.name,
      scopes: opts.scopes,
      perMinute: opts.perMinute,
      createdAt: new Date(),
      createdBy: opts.by,
      revokedAt: null,
    });
    return { key, prefix };
  }
}

// Stops the key working (within a minute: the API caches lookups)
export async function revokeKey(db: Db, prefix: string, by: string) {
  const r = await keys(db).updateOne({ prefix, revokedAt: null }, { $set: { revokedAt: new Date(), revokedBy: by } });
  return r.modifiedCount === 1;
}

// Only revoked keys can be deleted, so a live key is never removed by mistake
export async function deleteKey(db: Db, prefix: string) {
  const r = await keys(db).deleteOne({ prefix, revokedAt: { $ne: null } });
  return r.deletedCount === 1;
}
