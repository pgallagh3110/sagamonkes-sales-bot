import type { NextApiRequest, NextApiResponse } from "next";
import { getClient } from "../../../../utils/mongoConnect";
import { requireAdmin } from "../../../../utils/adminAuth";
import { getGuildRoles } from "../../../../utils/discordAdmin";
import {
  BotSettings,
  MAX_COOLDOWN_HOURS,
  TraitRole,
  getSettings,
  saveSettings,
  traitCatalog,
} from "../../../../utils/botSettings";
import { listedTraitValue } from "../../../../utils/traits";

export const dynamic = "force-dynamic";

// GET: current settings + every trait/value. PUT: save settings.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const db = (await getClient()).db();

  if (req.method === "GET") {
    return res.status(200).json({ settings: await getSettings(db), catalog: traitCatalog() });
  }

  if (req.method !== "PUT") return res.status(405).json({ error: "Method Not Allowed" });

  const body = req.body ?? {};
  const errors: string[] = [];

  const cooldown = Number(body.listingCooldownHours);
  if (!Number.isFinite(cooldown) || cooldown < 0 || cooldown > MAX_COOLDOWN_HOURS) {
    errors.push(`Cooldown must be between 0 and ${MAX_COOLDOWN_HOURS} hours`);
  }

  const catalog = traitCatalog();
  const validPair = new Set(catalog.flatMap((t) => t.values.map((v) => `${t.trait}\u0000${v.value}`)));
  const roleIds = new Set((await getGuildRoles()).map((r) => r.id));

  const traitRoles: TraitRole[] = [];
  if (!Array.isArray(body.traitRoles) || body.traitRoles.length > 500) {
    errors.push("traitRoles must be a list");
  } else {
    for (const tr of body.traitRoles) {
      const trait = String(tr?.trait ?? "");
      const value = listedTraitValue(String(tr?.value ?? ""));
      const roleId = String(tr?.roleId ?? "");
      if (!roleId) continue; // no role = no ping
      if (!validPair.has(`${trait}\u0000${value}`)) errors.push(`Unknown trait: ${trait} = ${value}`);
      else if (!roleIds.has(roleId)) errors.push(`Unknown role for ${trait} = ${value}`);
      else {
        const existing = traitRoles.findIndex((saved) => saved.trait === trait && saved.value === value);
        if (existing >= 0) traitRoles.splice(existing, 1);
        traitRoles.push({ trait, value, roleId });
      }
    }
  }

  if (errors.length) return res.status(400).json({ error: errors.join("; ") });

  const settings: BotSettings = {
    traitRoles,
    listingCooldownHours: cooldown,
    salesPaused: !!body.salesPaused,
    listingsPaused: !!body.listingsPaused,
  };
  await saveSettings(db, settings, admin.name);
  console.log(`Admin settings saved by ${admin.name} (${admin.discordId})`);

  return res.status(200).json({ settings: await getSettings(db) });
}
