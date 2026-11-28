import type { NextAuthOptions } from "next-auth";
import DiscordProvider from "next-auth/providers/discord";
import { isAdminMember } from "./discordAdmin";

const clean = (v?: string) => (v ?? "").trim().replace(/^["']|["']$/g, "");

// "Sign in with Discord" for the /admin dashboard. Only members holding
// ADMIN_ROLE_ID in DISCORD_GUILD_ID can sign in; the role is re-checked on
// every admin API request (see utils/adminAuth.ts).
export const authOptions: NextAuthOptions = {
  providers: [
    DiscordProvider({
      // trimmed: a stray space or quotes pasted into Vercel breaks the login
      clientId: clean(process.env.DISCORD_CLIENT_ID),
      clientSecret: clean(process.env.DISCORD_CLIENT_SECRET),
      authorization: { params: { scope: "identify" } },
      // Discord now adds ?iss=https://discord.com to the login redirect;
      // next-auth v4 rejects that unless the issuer is set here.
      issuer: "https://discord.com",
    }),
  ],
  secret: clean(process.env.NEXTAUTH_SECRET) || undefined,
  session: { strategy: "jwt", maxAge: 12 * 60 * 60 },
  logger: {
    error: (code, meta) => console.error("[auth] error", code, (meta as any)?.message ?? meta),
    warn: (code) => console.warn("[auth] warning", code),
    debug: () => {},
  },
  pages: { signIn: "/admin", error: "/admin" },
  callbacks: {
    async signIn({ account }) {
      const id = account?.providerAccountId;
      if (!id) return false;
      try {
        return await isAdminMember(id);
      } catch (err) {
        console.error("Admin role check failed during sign-in:", err);
        return false;
      }
    },
    async jwt({ token, account, profile }) {
      if (account) {
        token.discordId = account.providerAccountId;
        const p = profile as any;
        token.name = p?.global_name ?? p?.username ?? token.name;
      }
      return token;
    },
    async session({ session, token }) {
      (session as any).discordId = token.discordId;
      return session;
    },
  },
};
