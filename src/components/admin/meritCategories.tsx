// The categories merits show in on the website, and each merit's pixel icon.
// Kept in step with monkemerits-front src/app/lib/categories.ts and
// monkemerits-back update/rules.js (CATEGORIES, ICONS). Display only.
import { PIXEL_ICONS, ICON_NAMES, isIconName, type IconName } from "./pixelIcons";

export type Category = "collector" | "saga_family" | "bounce" | "signal" | "community";

export const CATEGORIES: { key: Category; title: string; icon: IconName; colour: string }[] = [
  { key: "collector", title: "collector", icon: "diamond-gem", colour: "#f2c94c" },
  { key: "saga_family", title: "saga family", icon: "smartphone", colour: "#00f0b5" },
  { key: "bounce", title: "bounce", icon: "gamepad", colour: "#8be04e" },
  { key: "signal", title: "signal", icon: "megaphone", colour: "#5aa9ff" },
  { key: "community", title: "community", icon: "users", colour: "#b48cff" },
];
export { ICON_NAMES };

const KEYS = new Set<string>(CATEGORIES.map((c) => c.key));

// Tables from before the categories used holder / trifecta / general
export function categoryOf(rule: { group: string; kind: string }): Category {
  if (KEYS.has(rule.group)) return rule.group as Category;
  if (rule.kind === "discord_role") return "community";
  return rule.group === "holder" ? "collector" : "saga_family";
}

const DEFAULT_ICONS: Record<string, IconName> = {
  clothing_set: "shirt", eyes_set: "eye", fur_set: "feather", head_set: "crown", mouth_set: "smile", wave_set: "waves",
  unlisted_monke: "lock", all_unlisted: "shield", discord: "discord", datcat: "fish", squatch: "tree-pine",
  trifecta: "star", genesis: "smartphone", seeker_phone: "compass", seeker: "compass",
};

export function iconOf(rule: { id: string; icon?: string; group: string; kind: string }): IconName {
  if (isIconName(rule.icon)) return rule.icon;
  return DEFAULT_ICONS[rule.id] ?? CATEGORIES.find((c) => c.key === categoryOf(rule))!.icon;
}

export const categoryTitle = (group: string) => CATEGORIES.find((c) => c.key === group)?.title ?? group;

export function PixelIcon({ name, size = 14 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" shapeRendering="crispEdges" aria-hidden="true" className="inline-block shrink-0 align-[-2px]">
      {PIXEL_ICONS[name].map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}
