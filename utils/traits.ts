import metadata from "./metadata.json";

// Pings that existed before the dashboard. New traits start with no ping.
export const DEFAULT_TRAIT_ROLES: { trait: string; value: string; roleId: string }[] = [
  { trait: "Clothing", value: "Gold Chain", roleId: "1249092335946563625" },
  { trait: "Fur", value: "Gold Idol", roleId: "1249092124763488296" },
  { trait: "Fur", value: "Solana", roleId: "1249092201300889722" },
  { trait: "Head", value: "Crown", roleId: "1249092461595463794" },
  { trait: "Wave", value: "02", roleId: "1249092286713692201" },
];

const TRAIT_ORDER = ["Background", "Clothing", "Fur", "Eyes", "Head", "Mouth", "Wave"];

// Numbered artwork versions are one trait. "Autonomonke 6" is listed as "Autonomonke".
export function listedTraitValue(value: string): string {
  return value.replace(/ \d+$/, "");
}

export interface CatalogTrait {
  trait: string;
  values: { value: string; count: number }[];
}

// Every trait value in the current Saga Monkes metadata, with how many Monkes have it.
export function traitCatalog(source: { attributes?: Record<string, string | undefined> }[] = metadata): CatalogTrait[] {
  const counts = new Map<string, Map<string, number>>();
  for (const item of source) {
    for (const [trait, value] of Object.entries(item.attributes ?? {})) {
      if (!value) continue;
      const listed = listedTraitValue(value);
      const values = counts.get(trait) ?? new Map<string, number>();
      values.set(listed, (values.get(listed) ?? 0) + 1);
      counts.set(trait, values);
    }
  }
  const rank = (trait: string) => {
    const index = TRAIT_ORDER.indexOf(trait);
    return index === -1 ? TRAIT_ORDER.length : index;
  };
  return [...counts.keys()]
    .sort((a, b) => rank(a) - rank(b))
    .map((trait) => ({
      trait,
      values: [...counts.get(trait)!.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([value, count]) => ({ value, count })),
    }));
}
