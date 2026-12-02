import type { NextApiRequest, NextApiResponse } from "next";
import { getServerSession } from "next-auth/next";
import { authOptions } from "./authOptions";
import { isAdminMember } from "./discordAdmin";

export interface AdminUser {
  discordId: string;
  name: string;
}

// Guard for /api/admin/* routes. Sends 401/403 and returns null if the caller
// isn't a signed-in member who currently holds the admin role.
export async function requireAdmin(
  req: NextApiRequest,
  res: NextApiResponse
): Promise<AdminUser | null> {
  const session = await getServerSession(req, res, authOptions);
  const discordId: string | undefined = (session as any)?.discordId;

  if (!discordId) {
    res.status(401).json({ error: "Not signed in" });
    return null;
  }

  // Changes must come from this site's own pages
  if (req.method !== "GET") {
    const origin = req.headers.origin;
    if (!origin) {
      res.status(403).json({ error: "Missing origin" });
      return null;
    }
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      res.status(403).json({ error: "Bad origin" });
      return null;
    }
    if (originHost !== req.headers.host) {
      res.status(403).json({ error: "Bad origin" });
      return null;
    }
  }

  let ok = false;
  try {
    ok = await isAdminMember(discordId);
  } catch (err) {
    console.error("Admin role check failed:", err);
    res.status(503).json({ error: "Couldn't check your Discord role, try again" });
    return null;
  }
  if (!ok) {
    res.status(403).json({ error: "You need the admin role in the Discord server" });
    return null;
  }

  return { discordId, name: session?.user?.name ?? discordId };
}
