// MonkeDance (dance.sagamonkes.com) settings, edited from Control → monkedance
// and read by the site through the public GET /api/dance. One document in the
// `dance_settings` collection. Until someone saves, the defaults apply:
// Christmas off, everything shown, the site's own ticker.
//
// The site is static, so it lists its own options in catalog.json; Control
// reads that (DANCE_SITE_URL) to offer them here. Nothing secret is in these
// settings: they are what the public page shows.

import type { Db } from "mongodb";

export interface DanceSettings {
  christmas: { on: boolean; from: string | null; to: string | null }; // dates as YYYY-MM-DD, inclusive
  hidden: { moves: string[]; backgrounds: string[]; phrases: string[] };
  ticker: string[]; // empty: the site's own ticker
  updatedAt?: Date;
  updatedBy?: string;
}

export interface DanceCatalog {
  moves: { id: string; name: string }[];
  backgrounds: { id: string; season: string | null }[];
  phrases: { id: string; season: string | null }[];
  wear: { id: string; season: string | null }[];
}

const ID = "main";
const COLLECTION = "dance_settings";
export const LIMITS = { list: 100, item: 40, tickerLines: 10, tickerChars: 80 };

export const danceSiteUrl = () => (process.env.DANCE_SITE_URL ?? "https://monkedance.ocactech.com").trim().replace(/\/$/, "");

export function defaultDanceSettings(): DanceSettings {
  return { christmas: { on: false, from: null, to: null }, hidden: { moves: [], backgrounds: [], phrases: [] }, ticker: [] };
}

export async function getDanceSettings(db: Db): Promise<DanceSettings & { isDefault?: boolean }> {
  const doc = await db.collection<any>(COLLECTION).findOne({ _id: ID });
  if (!doc) return { ...defaultDanceSettings(), isDefault: true };
  return { ...defaultDanceSettings(), christmas: doc.christmas, hidden: doc.hidden, ticker: doc.ticker ?? [], updatedAt: doc.updatedAt, updatedBy: doc.updatedBy };
}

export async function saveDanceSettings(db: Db, s: DanceSettings, by: string) {
  await db.collection<any>(COLLECTION).updateOne(
    { _id: ID },
    { $set: { christmas: s.christmas, hidden: s.hidden, ticker: s.ticker, updatedAt: new Date(), updatedBy: by } },
    { upsert: true },
  );
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (v: unknown) => typeof v === "string" && DATE.test(v) && !Number.isNaN(Date.parse(v));

// Checks a body from the dashboard; returns the clean settings or the problems.
export function checkDanceSettings(body: any): { settings?: DanceSettings; errors: string[] } {
  const errors: string[] = [];
  const c = body?.christmas ?? {};
  const from = c.from ? String(c.from) : null;
  const to = c.to ? String(c.to) : null;
  if (from && !validDate(from)) errors.push("Christmas start must be a date");
  if (to && !validDate(to)) errors.push("Christmas end must be a date");
  if (from && to && validDate(from) && validDate(to) && from > to) errors.push("Christmas ends before it starts");

  const list = (name: string, v: unknown): string[] => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || v.length > LIMITS.list) {
      errors.push(`${name} must be a list of at most ${LIMITS.list}`);
      return [];
    }
    const out = [...new Set(v.map((x) => String(x).trim()).filter(Boolean))];
    if (out.some((x) => x.length > LIMITS.item)) errors.push(`${name}: names are at most ${LIMITS.item} characters`);
    return out;
  };
  const hidden = { moves: list("hidden moves", body?.hidden?.moves), backgrounds: list("hidden backgrounds", body?.hidden?.backgrounds), phrases: list("hidden phrases", body?.hidden?.phrases) };

  let ticker: string[] = [];
  if (body?.ticker !== undefined && body?.ticker !== null) {
    if (!Array.isArray(body.ticker)) errors.push("ticker must be a list of lines");
    else {
      // plain text only: the site shows it as text, never markup
      ticker = body.ticker.map((x: unknown) => String(x).replace(/[\u0000-\u001f]/g, " ").trim()).filter(Boolean);
      if (ticker.length > LIMITS.tickerLines) errors.push(`the ticker has at most ${LIMITS.tickerLines} lines`);
      if (ticker.some((x) => x.length > LIMITS.tickerChars)) errors.push(`ticker lines are at most ${LIMITS.tickerChars} characters`);
    }
  }
  if (errors.length) return { errors };
  return { settings: { christmas: { on: !!c.on, from, to }, hidden, ticker }, errors };
}

// What the public endpoint returns: the settings, nothing about who saved them.
export function publicDanceSettings(s: DanceSettings) {
  return { christmas: s.christmas, hidden: s.hidden, ticker: s.ticker, updatedAt: s.updatedAt ?? null };
}

// The site's own list of options (moves, backgrounds, phrases, wear).
export async function fetchDanceCatalog(): Promise<DanceCatalog> {
  const res = await fetch(`${danceSiteUrl()}/catalog.json`, { signal: AbortSignal.timeout(8_000), cache: "no-store" });
  if (!res.ok) throw new Error(`the dance site answered ${res.status}`);
  const c = await res.json();
  if (!Array.isArray(c?.moves) || !Array.isArray(c?.backgrounds) || !Array.isArray(c?.phrases)) throw new Error("the dance site's catalog.json isn't in the expected shape");
  return c as DanceCatalog;
}
