// Bot settings, editable from the /admin dashboard and read by the bot on
// every run. Stored as one document in the `bot_settings` collection. Until
// someone saves from the dashboard, the defaults below apply: trait pings
// from utils/traits.ts and the cooldown from LISTING_COOLDOWN_HOURS.

import type { Db } from "mongodb";
import traitData from "./traits";

export interface TraitRole {
  trait: string; // e.g. "Fur"
  value: string; // e.g. "Gold Idol"
  roleId: string; // Discord role pinged when a listing has this trait
}

export interface BotSettings {
  traitRoles: TraitRole[];
  listingCooldownHours: number;
  salesPaused: boolean;
  listingsPaused: boolean;
  updatedAt?: Date;
  updatedBy?: string; // Discord username of whoever saved
}

const SETTINGS_ID = "main";
export const MAX_COOLDOWN_HOURS = 168;

function envCooldownHours(): number {
  const raw = process.env.LISTING_COOLDOWN_HOURS?.trim();
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 6;
}

export function defaultSettings(): BotSettings {
  const traitRoles: TraitRole[] = [];
  for (const t of traitData.items) {
    for (const v of t.values) {
      if (v.role) traitRoles.push({ trait: t.trait_type, value: v.value, roleId: v.role });
    }
  }
  return {
    traitRoles,
    listingCooldownHours: envCooldownHours(),
    salesPaused: false,
    listingsPaused: false,
  };
}

// Every trait and value a Monke can have, for the editor
export function traitCatalog() {
  return traitData.items.map((t) => ({
    trait: t.trait_type,
    values: t.values.map((v) => ({ value: v.value, count: v.count })),
  }));
}

export async function getSettings(db: Db): Promise<BotSettings & { isDefault: boolean }> {
  const doc = await db.collection<any>("bot_settings").findOne({ _id: SETTINGS_ID });
  if (!doc) return { ...defaultSettings(), isDefault: true };
  const d = defaultSettings();
  return {
    traitRoles: Array.isArray(doc.traitRoles) ? doc.traitRoles : d.traitRoles,
    listingCooldownHours:
      typeof doc.listingCooldownHours === "number" ? doc.listingCooldownHours : d.listingCooldownHours,
    salesPaused: !!doc.salesPaused,
    listingsPaused: !!doc.listingsPaused,
    updatedAt: doc.updatedAt,
    updatedBy: doc.updatedBy,
    isDefault: false,
  };
}

export async function saveSettings(db: Db, settings: BotSettings, updatedBy: string) {
  await db.collection<any>("bot_settings").updateOne(
    { _id: SETTINGS_ID },
    {
      $set: {
        traitRoles: settings.traitRoles,
        listingCooldownHours: settings.listingCooldownHours,
        salesPaused: settings.salesPaused,
        listingsPaused: settings.listingsPaused,
        updatedAt: new Date(),
        updatedBy,
      },
    },
    { upsert: true }
  );
}

// Discord role mentions for a listing's traits
export function rolesForAttributes(
  attributes: Record<string, string>,
  traitRoles: TraitRole[]
): string[] {
  const ids = new Set<string>();
  for (const [trait, value] of Object.entries(attributes)) {
    for (const tr of traitRoles) {
      if (tr.trait === trait && tr.value === value && tr.roleId) ids.add(tr.roleId);
    }
  }
  return Array.from(ids).map((id) => `<@&${id}>`);
}
