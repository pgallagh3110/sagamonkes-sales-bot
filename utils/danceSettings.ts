// MonkeDance (dance.sagamonkes.com) settings, edited from Control → monkedance
// and read by the site through the public GET /api/dance. One document in the
// `dance_settings` collection. Until someone saves, the defaults apply: every
// season off, everything else shown, the site's own ticker.
//
// The site is static, so it lists its own options and seasons in catalog.json;
// Control reads that (DANCE_SITE_URL) to offer them here. Nothing secret is in
// these settings: they are what the public page shows.

import type { Db } from "mongodb";
import type { Season } from "./danceSeason";

export const KINDS = ["moves", "eyes", "mouths", "wear", "backgrounds", "phrases"] as const;
export type Kind = (typeof KINDS)[number];

export interface DanceSettings {
  seasons: Record<string, Season>; // by season id (christmas, halloween…); missing means off
  hidden: Record<Kind, string[]>;
  ticker: string[]; // empty: the site's own ticker
  updatedAt?: Date;
  updatedBy?: string;
}

export interface DanceCatalogItem {
  id: string;
  name: string;
  season: string | null;
}
export type DanceCatalog = { seasons: { id: string; name: string }[] } & Record<Kind, DanceCatalogItem[]>;

const ID = "main";
const COLLECTION = "dance_settings";
export const LIMITS = { list: 100, item: 40, seasons: 30, tickerLines: 10, tickerChars: 80 };

export const danceSiteUrl = () => (process.env.DANCE_SITE_URL ?? "https://monkedance.ocactech.com").trim().replace(/\/$/, "");

const noneHidden = () => Object.fromEntries(KINDS.map((k) => [k, [] as string[]])) as Record<Kind, string[]>;

export function defaultDanceSettings(): DanceSettings {
  return { seasons: {}, hidden: noneHidden(), ticker: [] };
}

export async function getDanceSettings(db: Db): Promise<DanceSettings & { isDefault?: boolean }> {
  const doc = await db.collection<any>(COLLECTION).findOne({ _id: ID });
  if (!doc) return { ...defaultDanceSettings(), isDefault: true };
  // the first version kept a single `christmas` switch
  const seasons = doc.seasons ?? (doc.christmas ? { christmas: doc.christmas } : {});
  return { seasons, hidden: { ...noneHidden(), ...doc.hidden }, ticker: doc.ticker ?? [], updatedAt: doc.updatedAt, updatedBy: doc.updatedBy };
}

export async function saveDanceSettings(db: Db, s: DanceSettings, by: string) {
  await db.collection<any>(COLLECTION).updateOne(
    { _id: ID },
    { $set: { seasons: s.seasons, hidden: s.hidden, ticker: s.ticker, updatedAt: new Date(), updatedBy: by }, $unset: { christmas: "" } },
    { upsert: true },
  );
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (v: unknown) => typeof v === "string" && DATE.test(v) && !Number.isNaN(Date.parse(v));
const SEASON_ID = /^[a-z0-9][a-z0-9-]{0,29}$/;

// Checks a body from the dashboard; returns the clean settings or the problems.
export function checkDanceSettings(body: any): { settings?: DanceSettings; errors: string[] } {
  const errors: string[] = [];

  const seasons: Record<string, Season> = {};
  const given = body?.seasons ?? {};
  if (typeof given !== "object" || Array.isArray(given)) errors.push("seasons must be an object");
  else if (Object.keys(given).length > LIMITS.seasons) errors.push(`at most ${LIMITS.seasons} seasons`);
  else
    for (const [id, c] of Object.entries<any>(given)) {
      if (!SEASON_ID.test(id)) {
        errors.push(`"${id.slice(0, 40)}" isn't a season name`);
        continue;
      }
      const from = c?.from ? String(c.from) : null;
      const to = c?.to ? String(c.to) : null;
      if (from && !validDate(from)) errors.push(`${id}: the start must be a date`);
      if (to && !validDate(to)) errors.push(`${id}: the end must be a date`);
      if (from && to && validDate(from) && validDate(to) && from > to) errors.push(`${id} ends before it starts`);
      seasons[id] = { on: !!c?.on, from, to };
    }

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
  const hidden = Object.fromEntries(KINDS.map((k) => [k, list(`hidden ${k}`, body?.hidden?.[k])])) as Record<Kind, string[]>;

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
  return { settings: { seasons, hidden, ticker }, errors };
}

// What the public endpoint returns: the settings, nothing about who saved them.
export function publicDanceSettings(s: DanceSettings) {
  return { seasons: s.seasons, hidden: s.hidden, ticker: s.ticker, updatedAt: s.updatedAt ?? null };
}

// The site's own list of seasons and options.
export async function fetchDanceCatalog(): Promise<DanceCatalog> {
  const res = await fetch(`${danceSiteUrl()}/catalog.json`, { signal: AbortSignal.timeout(8_000), cache: "no-store" });
  if (!res.ok) throw new Error(`the dance site answered ${res.status}`);
  const c = await res.json();
  if (!Array.isArray(c?.seasons) || KINDS.some((k) => !Array.isArray(c?.[k]))) throw new Error("the dance site's catalog.json is an older version; redeploy the site");
  return c as DanceCatalog;
}
