// Discord calls for the control panel, made as the MechaMonke
// bot (DISCORD_TOKEN): roles, channels, the admin check and alert posts.
// Reading roles, channels and members needs no special permissions or
// intents; posting needs the bot to see and write in the channel.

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

export interface TextChannel {
  id: string;
  name: string;
  category: string | null;
}

// Text channels the alerts can go to, grouped under their category
export async function getTextChannels(): Promise<TextChannel[]> {
  const raw: any[] = (await discordGet(`/guilds/${GUILD_ID}/channels`)) ?? [];
  const categories = new Map(raw.filter((c) => c.type === 4).map((c) => [c.id, c]));
  return raw
    .filter((c) => c.type === 0 || c.type === 5) // text and announcement channels
    .sort((a, b) => {
      const ca = categories.get(a.parent_id)?.position ?? -1;
      const cb = categories.get(b.parent_id)?.position ?? -1;
      return ca - cb || a.position - b.position;
    })
    .map((c) => ({ id: c.id, name: c.name, category: categories.get(c.parent_id)?.name ?? null }));
}

// Posts a message as the bot. Throws with Discord's reason (e.g. the bot
// can't see or write in the channel).
export async function postToChannel(channelId: string, body: Record<string, unknown>) {
  const token = process.env.DISCORD_TOKEN;
  if (!token) throw new Error("DISCORD_TOKEN is not set");
  const res = await fetch(`${API}/channels/${channelId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ allowed_mentions: { parse: [] }, ...body }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) {
    const reason = (await res.json().catch(() => null))?.message ?? res.statusText;
    throw new Error(res.status === 403 || res.status === 404 ? `The bot can't post in that channel (${reason})` : `Discord: ${res.status} ${reason}`);
  }
}

// The channel a webhook posts into (webhook URLs can be read without auth)
export async function webhookChannelId(webhookUrl?: string): Promise<string | null> {
  if (!webhookUrl) return null;
  const res = await fetch(webhookUrl, { signal: AbortSignal.timeout(8_000) });
  return res.ok ? ((await res.json()).channel_id ?? null) : null;
}

// The newest messages in a channel (the bot needs to see the channel)
export async function getChannelMessages(channelId: string, limit = 50): Promise<any[]> {
  return (await discordGet(`/channels/${channelId}/messages?limit=${Math.min(100, limit)}`)) ?? [];
}
