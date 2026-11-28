// Read-only Discord lookups for the admin dashboard, made as the MechaMonke
// bot (DISCORD_TOKEN). The bot only needs to be in the server: listing roles
// and reading a member's roles need no special permissions or intents.

const API = "https://discord.com/api/v10";

// Just the Discord ID number from a setting, so stray quotes, spaces or a
// note after it (e.g. "1199… (creators)") don't break the match
const discordId = (raw?: string) => raw?.match(/\d{17,20}/)?.[0] ?? "";

export const GUILD_ID = discordId(process.env.DISCORD_GUILD_ID);
export const ADMIN_ROLE_ID = discordId(process.env.ADMIN_ROLE_ID);

export interface GuildRole {
  id: string;
  name: string;
  color: number;
  position: number;
}

async function discordGet(path: string) {
  const token = process.env.DISCORD_TOKEN;
  if (!token) throw new Error("DISCORD_TOKEN is not set");
  const res = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bot ${token}` },
    signal: AbortSignal.timeout(8_000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Discord ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

let rolesCache: { at: number; roles: GuildRole[] } | null = null;

// Roles a trait can ping: excludes @everyone and bot-managed roles
export async function getGuildRoles(): Promise<GuildRole[]> {
  if (rolesCache && Date.now() - rolesCache.at < 5 * 60_000) return rolesCache.roles;
  const raw: any[] = (await discordGet(`/guilds/${GUILD_ID}/roles`)) ?? [];
  const roles = raw
    .filter((r) => r.id !== GUILD_ID && !r.managed)
    .map((r) => ({ id: r.id, name: r.name, color: r.color, position: r.position }))
    .sort((a, b) => b.position - a.position);
  rolesCache = { at: Date.now(), roles };
  return roles;
}

const adminCache = new Map<string, { at: number; ok: boolean }>();

// Does this Discord user currently hold the admin role in the server?
// Cached for 60s, so removing the role cuts access within about a minute.
export async function isAdminMember(userId: string): Promise<boolean> {
  if (!GUILD_ID || !ADMIN_ROLE_ID || !userId) return false;
  const hit = adminCache.get(userId);
  if (hit && Date.now() - hit.at < 60_000) return hit.ok;
  const member = await discordGet(`/guilds/${GUILD_ID}/members/${userId}`);
  const ok = Array.isArray(member?.roles) && member.roles.includes(ADMIN_ROLE_ID);
  adminCache.set(userId, { at: Date.now(), ok });
  return ok;
}
