import Head from "next/head";
import Image from "next/image";
import { useRouter } from "next/router";
import { signIn, signOut, useSession } from "next-auth/react";
import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { API_BASE, COMMON_ERRORS, ENDPOINTS, Endpoint, MONKE_SHAPE, RATE_HEADERS, USER_SHAPE } from "../../utils/apiDocs";

// Saga Monkes control panel: the sales bot and the MonkeMerits API.
// Styled like merits.sagamonkes.com (globals.css .monke / .monke-button).

// ---- Types (mirror the /api/admin/* responses) ----------------------------
interface TraitRole { trait: string; value: string; roleId: string }
interface Settings {
  traitRoles: TraitRole[];
  listingCooldownHours: number;
  salesPaused: boolean;
  listingsPaused: boolean;
  updatedAt?: string;
  updatedBy?: string;
  isDefault?: boolean;
}
interface Catalog { trait: string; values: { value: string; count: number }[] }
interface Role { id: string; name: string; color: number }
interface Health {
  lastRun: { at: string; ok: boolean; scanned?: number; posted?: number; error?: string } | null;
  runningNow: boolean;
  recentSales: any[];
  recentListings: any[];
  pendingImages: { signature: string; attempts: number; createdAt: string }[];
  stuck: { sales: number; listings: number };
}
interface ApiKeySummary {
  prefix: string;
  name: string;
  scopes: string[];
  perMinute: number;
  createdAt: string;
  createdBy: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  lastUsedAt: string | null;
}

type Tab = "health" | "pings" | "settings" | "keys" | "docs";

const SECTIONS: { title: string; tabs: { id: Tab; label: string }[] }[] = [
  { title: "sales bot", tabs: [{ id: "health", label: "health" }, { id: "pings", label: "trait pings" }, { id: "settings", label: "settings" }] },
  { title: "monkemerits api", tabs: [{ id: "keys", label: "api keys" }, { id: "docs", label: "api docs" }] },
];
const TABS = SECTIONS.flatMap((s) => s.tabs.map((t) => t.id));

// ---- Helpers ---------------------------------------------------------------
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body as T;
}

function ago(iso?: string | null): string {
  if (!iso) return "never";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

const key = (trait: string, value: string) => `${trait}\u0000${value}`;
const roleColor = (c: number) => (c ? `#${c.toString(16).padStart(6, "0")}` : "#99aab5");

// ---- Building blocks -------------------------------------------------------
function Panel({ title, children, className = "" }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`border-2 border-white bg-monke-bg p-4 ${className}`}>
      {title && <h3 className="mb-3 text-xs font-bold lowercase">{title}</h3>}
      {children}
    </section>
  );
}

function Note({ tone, children }: { tone: "ok" | "warn" | "bad" | "info"; children: ReactNode }) {
  const color = { ok: "border-monke-green text-monke-green", warn: "border-amber-300 text-amber-300", bad: "border-red-400 text-red-400", info: "border-gray-500 text-gray-300" }[tone];
  return <div className={`border-2 px-3 py-2 text-xxs leading-relaxed ${color}`}>{children}</div>;
}

function Code({ children }: { children: string }) {
  return <pre className="overflow-x-auto border border-gray-700 bg-monke-card p-3 text-xs leading-relaxed text-gray-200">{children}</pre>;
}

// ---- Page ------------------------------------------------------------------
export default function Admin() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const authError = router.query.error;

  return (
    <>
      <Head>
        <title>monke control</title>
      </Head>
      <div className="monke flex min-h-screen flex-col">
        <header className="sticky top-0 z-40 border-b border-gray-700 bg-monke-bg">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-2">
            <div className="flex items-center gap-3">
              <Image src="/monke-logo.png" alt="" width={48} height={48} className="h-12 w-12" />
              <h1 className="text-base font-bold lowercase sm:text-xl">monke control</h1>
            </div>
            {session && (
              <div className="flex items-center gap-3 text-xxs">
                <span className="hidden text-gray-300 sm:inline">{session.user?.name}</span>
                <button onClick={() => signOut({ callbackUrl: "/admin" })} className="monke-button">
                  sign out
                </button>
              </div>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-grow px-4 py-6">
          {status === "loading" && <p className="text-xs">loading…</p>}
          {status === "unauthenticated" && <SignIn error={typeof authError === "string" ? authError : undefined} />}
          {status === "authenticated" && <Dashboard />}
        </main>

        <Footer />
      </div>
    </>
  );
}

// The same footer as merits.sagamonkes.com
function Footer() {
  const link = "text-white transition-colors duration-200 hover:text-gray-300";
  return (
    <footer className="mt-3 flex w-full flex-col items-center gap-3 bg-monke-bg p-3 text-center text-xs">
      <div className="w-full border-t border-gray-700" />
      <div className="flex items-center gap-4">
        <a href="https://twitter.com/sagamonkes" target="_blank" rel="noopener noreferrer" className={link} title="Follow on X">
          <svg height="20" width="20" fill="currentColor" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
            <path d="M389.2 48h70.6L305.6 224.2 487 464H345L233.7 318.6 106.5 464H35.8L200.7 275.5 26.8 48H172.4L272.9 180.9 389.2 48zM364.4 421.8h39.1L151.1 88h-42L364.4 421.8z" />
          </svg>
          <span className="sr-only">Follow on X</span>
        </a>
        <a href="https://discord.gg/sagamonkes" target="_blank" rel="noopener noreferrer" className={link} title="Join Discord">
          <svg height="20" width="20" fill="currentColor" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
            <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.074.074 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
          </svg>
          <span className="sr-only">Join Discord</span>
        </a>
        <a href="mailto:gm@sagamonkes.com" className={link} title="Email">
          <svg height="20" width="20" fill="currentColor" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
            <path d="M20 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z" />
          </svg>
          <span className="sr-only">Email</span>
        </a>
      </div>
      <div className="flex items-center gap-2 text-white">
        <a href="https://ocac.xyz/" target="_blank" rel="noopener noreferrer" className={link}>ocac</a>
        <span>|</span>
        <a href="https://sagamonkes.com/privacy-policy/" target="_blank" rel="noopener noreferrer" className={link}>privacy policy</a>
        <span>|</span>
        <a href="https://sagamonkes.com/disclaimer/" target="_blank" rel="noopener noreferrer" className={link}>disclaimer</a>
      </div>
      <p className="text-xxs">© monke control | saga monkes</p>
    </footer>
  );
}

function SignIn({ error }: { error?: string }) {
  return (
    <div className="mx-auto mt-16 max-w-md border-2 border-white p-6 text-center">
      <h2 className="mb-3 text-sm font-bold lowercase">sign in</h2>
      <p className="mb-5 text-xxs leading-relaxed lowercase text-gray-300">Only members with the admin role in the Saga Monkes Discord can use this page.</p>
      {error && (
        <div className="mb-4">
          <Note tone="bad">{error === "AccessDenied" ? "Your Discord account doesn't have the admin role." : `Sign-in failed, please try again. (code: ${error})`}</Note>
        </div>
      )}
      <button onClick={() => signIn("discord", { callbackUrl: "/admin" })} className="monke-button w-full">
        sign in with discord
      </button>
    </div>
  );
}

function Dashboard() {
  const router = useRouter();
  const queryTab = typeof router.query.tab === "string" && TABS.includes(router.query.tab as Tab) ? (router.query.tab as Tab) : null;
  const [tab, setTabState] = useState<Tab>(queryTab ?? "health");
  useEffect(() => {
    if (queryTab) setTabState(queryTab);
  }, [queryTab]);
  const setTab = (t: Tab) => {
    setTabState(t);
    router.replace({ pathname: "/admin", query: { tab: t } }, undefined, { shallow: true });
  };

  const [settings, setSettings] = useState<Settings | null>(null);
  const [saved, setSaved] = useState<Settings | null>(null);
  const [catalog, setCatalog] = useState<Catalog[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([api<{ settings: Settings; catalog: Catalog[] }>("/api/admin/settings"), api<{ roles: Role[] }>("/api/admin/roles")])
      .then(([s, r]) => {
        setSettings(s.settings);
        setSaved(s.settings);
        setCatalog(s.catalog);
        setRoles(r.roles);
      })
      .catch((e) => setError(e.message));
  }, []);

  const dirty = useMemo(() => {
    if (!settings || !saved) return false;
    const norm = (s: Settings) =>
      JSON.stringify({
        t: [...s.traitRoles].filter((x) => x.roleId).map((x) => key(x.trait, x.value) + "=" + x.roleId).sort(),
        c: s.listingCooldownHours,
        sp: s.salesPaused,
        lp: s.listingsPaused,
      });
    return norm(settings) !== norm(saved);
  }, [settings, saved]);

  const save = async () => {
    if (!settings) return;
    setSaving(true);
    setError(null);
    try {
      const r = await api<{ settings: Settings }>("/api/admin/settings", { method: "PUT", body: JSON.stringify(settings) });
      setSettings(r.settings);
      setSaved(r.settings);
      setNotice("Saved. The bot uses these settings from its next run.");
      setTimeout(() => setNotice(null), 5000);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const botTab = tab === "health" || tab === "pings" || tab === "settings";

  return (
    <div className="pb-24">
      <nav className="mb-6 flex flex-col gap-4 sm:flex-row sm:gap-10">
        {SECTIONS.map((s) => (
          <div key={s.title}>
            <div className="mb-2 text-xxs lowercase text-gray-400">{s.title}</div>
            <div className="flex flex-wrap gap-2">
              {s.tabs.map((t) => (
                <button key={t.id} onClick={() => setTab(t.id)} className={`monke-button ${tab === t.id ? "monke-button-selected" : ""}`}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </nav>

      {botTab && error && <div className="mb-4"><Note tone="bad">{error}</Note></div>}
      {botTab && notice && <div className="mb-4"><Note tone="ok">{notice}</Note></div>}

      {tab === "health" && <HealthPanel settings={saved} />}
      {botTab && tab !== "health" && !settings && !error && <p className="text-xs">loading settings…</p>}
      {tab === "pings" && settings && <TraitPings settings={settings} setSettings={setSettings} catalog={catalog} roles={roles} />}
      {tab === "settings" && settings && <SettingsPanel settings={settings} setSettings={setSettings} />}
      {tab === "keys" && <ApiKeysPanel />}
      {tab === "docs" && <ApiDocsPanel />}

      {dirty && (
        <div className="fixed inset-x-0 bottom-0 z-50 border-t-2 border-white bg-monke-bg">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
            <span className="text-xxs text-amber-300">you have unsaved changes</span>
            <div className="flex gap-2">
              <button onClick={() => setSettings(saved)} className="monke-button">
                discard
              </button>
              <button onClick={save} disabled={saving} className="monke-button monke-button-active">
                {saving ? "saving…" : "save changes"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Health ----------------------------------------------------------------
function HealthPanel({ settings }: { settings: Settings | null }) {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Health>("/api/admin/health").then(setHealth).catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  if (error) return <Note tone="bad">{error}</Note>;
  if (!health) return <p className="text-xs">loading…</p>;

  const lr = health.lastRun;
  const stale = lr && Date.now() - new Date(lr.at).getTime() > 30 * 60_000;
  const stuck = health.stuck.sales + health.stuck.listings;

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="last run" value={ago(lr?.at)} tone={!lr || stale ? "warn" : lr.ok ? "ok" : "bad"} detail={lr ? (lr.ok ? `scanned ${lr.scanned ?? 0}, posted ${lr.posted ?? 0}` : lr.error) : "No run recorded yet"} />
        <Stat label="running now" value={health.runningNow ? "yes" : "no"} />
        <Stat label="waiting on images" value={String(health.pendingImages.length)} tone={health.pendingImages.length ? "warn" : undefined} />
        <Stat label="stuck claims" value={String(stuck)} tone={stuck ? "bad" : "ok"} detail={stuck ? "Claimed but never posted" : undefined} />
      </div>

      {(settings?.salesPaused || settings?.listingsPaused) && (
        <Note tone="warn">
          Paused: {[settings.salesPaused && "sales", settings.listingsPaused && "listings"].filter(Boolean).join(" and ")}. Activity during the pause is skipped.
        </Note>
      )}

      <PostTable title="recent sales" rows={health.recentSales} name={(r) => r.tokenMint?.slice(0, 6) + "…"} link={(r) => `https://solscan.io/tx/${r.signature}`} />
      <PostTable title="recent listings" rows={health.recentListings} name={(r) => r.nft_details?.name ?? r.nft_id?.slice(0, 6) + "…"} link={(r) => `https://solscan.io/tx/${r.signature}`} />

      <button onClick={load} className="monke-button">
        refresh
      </button>
    </div>
  );
}

function Stat({ label, value, detail, tone }: { label: string; value: string; detail?: string; tone?: "ok" | "warn" | "bad" }) {
  const color = tone === "ok" ? "text-monke-green" : tone === "warn" ? "text-amber-300" : tone === "bad" ? "text-red-400" : "text-white";
  return (
    <div className="border-2 border-white p-3">
      <div className="text-xxs lowercase text-gray-400">{label}</div>
      <div className={`mt-2 text-base font-bold ${color}`}>{value}</div>
      {detail && <div className="mt-1 truncate text-xxs text-gray-500" title={detail}>{detail}</div>}
    </div>
  );
}

function PostTable({ title, rows, name, link }: { title: string; rows: any[]; name: (r: any) => string; link: (r: any) => string }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-bold lowercase">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-xxs text-gray-500">none yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse border border-gray-200 text-xxs">
            <tbody>
              {rows.map((r) => (
                <tr key={r.signature}>
                  <td className="border border-gray-300 px-3 py-2">
                    <a href={link(r)} target="_blank" rel="noreferrer" className="hover:text-monke-green">{name(r)}</a>
                  </td>
                  <td className="border border-gray-300 px-3 py-2 text-right tabular-nums">{Number(r.price).toFixed(2)} ◎</td>
                  <td className="border border-gray-300 px-3 py-2 text-gray-300">{r.marketplace}</td>
                  <td className="border border-gray-300 px-3 py-2 text-gray-300">{r.status === "claimed" ? <span className="text-amber-300">claimed</span> : r.status ?? "posted"}</td>
                  <td className="border border-gray-300 px-3 py-2 text-right text-gray-400">{ago(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ---- Trait pings -----------------------------------------------------------
function TraitPings({
  settings,
  setSettings,
  catalog,
  roles,
}: {
  settings: Settings;
  setSettings: (s: Settings) => void;
  catalog: Catalog[];
  roles: Role[];
}) {
  const [filter, setFilter] = useState("");
  const [onlyMapped, setOnlyMapped] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<string | null>(null);

  const mapping = useMemo(() => new Map(settings.traitRoles.map((t) => [key(t.trait, t.value), t.roleId])), [settings.traitRoles]);
  const roleById = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);

  const setRole = (trait: string, value: string, roleId: string) => {
    const rest = settings.traitRoles.filter((t) => key(t.trait, t.value) !== key(trait, value));
    setSettings({ ...settings, traitRoles: roleId ? [...rest, { trait, value, roleId }] : rest });
  };

  const test = async () => {
    setTesting(true);
    setTestMsg(null);
    try {
      const r = await api<{ wouldPing: number }>("/api/admin/test-post", { method: "POST" });
      setTestMsg(`Test post sent to the listings channel (it would ping ${r.wouldPing} role${r.wouldPing === 1 ? "" : "s"}; nobody was notified).`);
    } catch (e: any) {
      setTestMsg(`Test failed: ${e.message}`);
    } finally {
      setTesting(false);
    }
  };

  const q = filter.trim().toLowerCase();

  return (
    <div className="space-y-5">
      <Note tone="info">
        When a listed Monke has a trait below, the bot pings its role. Members sign up for these roles through <b>MEE6</b>, so if you add a ping for a new role here,
        also add that role to the MEE6 sign-up message.
      </Note>

      <div className="flex flex-wrap items-center gap-3">
        <input type="text" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="filter traits…" className="w-56" />
        <label className="flex items-center gap-2 text-xxs lowercase">
          <input type="checkbox" checked={onlyMapped} onChange={(e) => setOnlyMapped(e.target.checked)} /> only traits with a ping
        </label>
        <div className="ml-auto">
          <button onClick={test} disabled={testing} className="monke-button" title="Re-posts the latest listing as a marked test, using the SAVED settings, without pinging anyone">
            {testing ? "sending…" : "send test listing"}
          </button>
        </div>
      </div>
      {testMsg && <p className="text-xxs">{testMsg}</p>}

      {catalog.map((t) => {
        const values = t.values.filter((v) => {
          const mapped = !!mapping.get(key(t.trait, v.value));
          if (onlyMapped && !mapped) return false;
          return !q || t.trait.toLowerCase().includes(q) || v.value.toLowerCase().includes(q);
        });
        if (!values.length) return null;
        return (
          <section key={t.trait}>
            <h3 className="mb-2 text-xs font-bold lowercase">{t.trait}</h3>
            <div className="border border-gray-200">
              {values.map((v) => {
                const roleId = mapping.get(key(t.trait, v.value)) ?? "";
                const role = roleById.get(roleId);
                return (
                  <div key={v.value} className="flex items-center gap-3 border-b border-gray-700 px-3 py-2 text-xxs last:border-0">
                    <span className="w-40 truncate">{v.value}</span>
                    <span className="w-28 tabular-nums text-gray-400">{v.count.toLocaleString()} monkes</span>
                    <span className="h-2.5 w-2.5" style={{ background: role ? roleColor(role.color) : "transparent" }} />
                    <select value={roleId} onChange={(e) => setRole(t.trait, v.value, e.target.value)} className="ml-auto w-64">
                      <option value="">no ping</option>
                      {roleId && !role && <option value={roleId}>unknown role ({roleId})</option>}
                      {roles.map((r) => (
                        <option key={r.id} value={r.id}>@{r.name}</option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ---- Settings --------------------------------------------------------------
function SettingsPanel({ settings, setSettings }: { settings: Settings; setSettings: (s: Settings) => void }) {
  return (
    <div className="max-w-xl space-y-6">
      <Panel title="listing cooldown">
        <p className="mb-3 text-xxs leading-relaxed text-gray-300">
          Don&apos;t post the same Monke&apos;s listing again within this many hours of its last posted listing (any seller, any price). 0 turns it off.
        </p>
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={0}
            max={168}
            step={1}
            value={settings.listingCooldownHours}
            onChange={(e) => setSettings({ ...settings, listingCooldownHours: Math.max(0, Math.min(168, Number(e.target.value) || 0)) })}
            className="w-24"
          />
          <span className="text-xxs">hours</span>
        </div>
      </Panel>

      <Panel title="pause posting">
        <p className="mb-3 text-xxs leading-relaxed text-gray-300">While paused, the bot keeps reading the chain but skips posting. Activity during a pause isn&apos;t posted later.</p>
        <Toggle label="pause sales" checked={settings.salesPaused} onChange={(v) => setSettings({ ...settings, salesPaused: v })} />
        <Toggle label="pause listings" checked={settings.listingsPaused} onChange={(v) => setSettings({ ...settings, listingsPaused: v })} />
      </Panel>

      <p className="text-xxs text-gray-500">
        {settings.isDefault ? "Using defaults (nothing saved from the dashboard yet)." : `Last saved ${ago(settings.updatedAt)}${settings.updatedBy ? ` by ${settings.updatedBy}` : ""}.`}
      </p>
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between py-2">
      <span className="text-xxs">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-10 border-2 transition ${checked ? "border-monke-green bg-monke-green" : "border-white bg-transparent"}`}
      >
        <span className={`absolute top-0.5 h-3 w-3 transition-all ${checked ? "left-[22px] bg-black" : "left-0.5 bg-white"}`} />
      </button>
    </label>
  );
}

// ---- MonkeMerits API keys --------------------------------------------------
function ApiKeysPanel() {
  const [keys, setKeys] = useState<ApiKeySummary[] | null>(null);
  const [scopeHelp, setScopeHelp] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ key: string; name: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [showRevoked, setShowRevoked] = useState(false);

  const [name, setName] = useState("");
  const [discord, setDiscord] = useState(false);
  const [perMinute, setPerMinute] = useState(60);

  useEffect(() => {
    api<{ keys: ApiKeySummary[]; scopes: Record<string, string> }>("/api/admin/api-keys")
      .then((r) => {
        setKeys(r.keys);
        setScopeHelp(r.scopes);
      })
      .catch((e) => setError(e.message));
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const create = () =>
    run(async () => {
      const r = await api<{ key: string; keys: ApiKeySummary[] }>("/api/admin/api-keys", {
        method: "POST",
        body: JSON.stringify({ name, scopes: discord ? ["public", "discord"] : ["public"], perMinute }),
      });
      setKeys(r.keys);
      setCreated({ key: r.key, name });
      setCopied(false);
      setName("");
      setDiscord(false);
      setPerMinute(60);
    });

  const revoke = (k: ApiKeySummary) => {
    if (!window.confirm(`Revoke "${k.name}"? Anything using it stops working within a minute. This can't be undone.`)) return;
    run(async () => {
      const r = await api<{ keys: ApiKeySummary[] }>("/api/admin/api-keys", { method: "PATCH", body: JSON.stringify({ prefix: k.prefix, action: "revoke" }) });
      setKeys(r.keys);
    });
  };

  const remove = (k: ApiKeySummary) =>
    run(async () => {
      const r = await api<{ keys: ApiKeySummary[] }>("/api/admin/api-keys", { method: "DELETE", body: JSON.stringify({ prefix: k.prefix }) });
      setKeys(r.keys);
    });

  const copy = async () => {
    if (!created) return;
    await navigator.clipboard.writeText(created.key);
    setCopied(true);
  };

  const active = keys?.filter((k) => !k.revokedAt) ?? [];
  const revoked = keys?.filter((k) => k.revokedAt) ?? [];

  return (
    <div className="space-y-6">
      <Note tone="info">
        Keys for the MonkeMerits API ({API_BASE}). A key is shown once, when it&apos;s made: only a fingerprint of it is stored, so if one is lost, revoke it and make a new
        one. See <b>api docs</b> for what each key can call.
      </Note>

      {error && <Note tone="bad">{error}</Note>}

      {created && (
        <div className="border-2 border-monke-green p-4">
          <h3 className="mb-2 text-xs font-bold lowercase text-monke-green">new key: {created.name}</h3>
          <p className="mb-3 text-xxs leading-relaxed">Copy it now and put it where it&apos;s used (for MechaMonke: <b>MERITS_API_KEY</b> in its PebbleHost settings). It won&apos;t be shown again.</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all border border-gray-700 bg-monke-card px-3 py-2 text-sm">{created.key}</code>
            <button onClick={copy} className={`monke-button ${copied ? "monke-button-active" : ""}`}>
              {copied ? "copied" : "copy"}
            </button>
            <button onClick={() => setCreated(null)} className="monke-button">
              done
            </button>
          </div>
        </div>
      )}

      <Panel title="make a key">
        <div className="grid gap-4 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <label className="block">
            <span className="mb-1 block text-xxs text-gray-400">name (who or what uses it)</span>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. mechamonke" maxLength={60} className="w-full" />
          </label>
          <label className="block">
            <span className="mb-1 block text-xxs text-gray-400">requests a minute</span>
            <input type="number" min={1} max={6000} value={perMinute} onChange={(e) => setPerMinute(Math.max(1, Math.min(6000, Number(e.target.value) || 1)))} className="w-28" />
          </label>
          <button onClick={create} disabled={busy || !name.trim()} className="monke-button monke-button-active">
            make key
          </button>
        </div>
        <label className="mt-4 flex items-start gap-2 text-xxs leading-relaxed">
          <input type="checkbox" checked={discord} onChange={(e) => setDiscord(e.target.checked)} className="mt-0.5 shrink-0" />
          <span>
            discord lookups. {scopeHelp.discord ?? ""}
            {discord && <span className="mt-1 block text-amber-300">Only tick this for MechaMonke.</span>}
          </span>
        </label>
        <p className="mt-3 text-xxs text-gray-500">Every key can read: {scopeHelp.public ?? "the leaderboard, users and status"}.</p>
      </Panel>

      <section>
        <h3 className="mb-2 text-xs font-bold lowercase">active keys</h3>
        {!keys ? (
          !error && <p className="text-xxs">loading…</p>
        ) : active.length === 0 ? (
          <p className="text-xxs text-gray-500">no keys yet.</p>
        ) : (
          <KeyTable keys={active} action={(k) => <button onClick={() => revoke(k)} disabled={busy} className="monke-button monke-button-danger">revoke</button>} />
        )}
      </section>

      {revoked.length > 0 && (
        <section>
          <button onClick={() => setShowRevoked(!showRevoked)} className="mb-2 text-xxs text-gray-400 hover:text-white">
            {showRevoked ? "▾" : "▸"} revoked keys ({revoked.length})
          </button>
          {showRevoked && <KeyTable keys={revoked} action={(k) => <button onClick={() => remove(k)} disabled={busy} className="monke-button">delete</button>} />}
        </section>
      )}
    </div>
  );
}

function KeyTable({ keys, action }: { keys: ApiKeySummary[]; action: (k: ApiKeySummary) => ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse border border-gray-200 text-left text-xxs">
        <thead>
          <tr>
            {["name", "key", "can use", "limit", "last used", "made", ""].map((h) => (
              <th key={h} className="border border-gray-300 p-2 font-bold">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => (
            <tr key={k.prefix}>
              <td className="border border-gray-300 p-2">{k.name}</td>
              <td className="border border-gray-300 p-2"><code className="text-xs">{k.prefix}…</code></td>
              <td className="border border-gray-300 p-2">
                {k.scopes.map((s) => (
                  <span key={s} className={`mr-1 inline-block border px-1.5 py-0.5 ${s === "discord" ? "border-amber-300 text-amber-300" : "border-gray-400"}`}>{s}</span>
                ))}
              </td>
              <td className="border border-gray-300 p-2 tabular-nums">{k.perMinute}/min</td>
              <td className="border border-gray-300 p-2">{ago(k.lastUsedAt)}</td>
              <td className="border border-gray-300 p-2 text-gray-400">
                {ago(k.createdAt)}
                {k.createdBy ? ` by ${k.createdBy}` : ""}
                {k.revokedAt && <span className="block text-red-400">revoked {ago(k.revokedAt)}{k.revokedBy ? ` by ${k.revokedBy}` : ""}</span>}
              </td>
              <td className="border border-gray-300 p-2 text-right">{action(k)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---- MonkeMerits API docs --------------------------------------------------
function ApiDocsPanel() {
  return (
    <div className="space-y-8 text-xxs leading-relaxed">
      <Panel title="the basics">
        <ul className="list-disc space-y-2 pl-5">
          <li>Read-only: scores, ranks, bonuses and Monkes for Saga Monke holders. Wallets and linked Discord/Twitter accounts are never returned.</li>
          <li>
            Base URL: <code className="text-xs text-monke-green">{API_BASE}</code>
          </li>
          <li>
            Every request needs a key from <b>api keys</b>, sent as a header: <code className="text-xs text-monke-green">Authorization: Bearer mm_live_…</code>
          </li>
          <li>Only GET requests. Responses are JSON.</li>
          <li>Keys are for servers: don&apos;t put one in a browser page or mobile app, where anyone can read it. Requests from other websites&apos; pages are blocked anyway.</li>
          <li>Scores change about once a day, so cache responses and check <code className="text-xs">/status</code> to know when to refresh.</li>
        </ul>
        <div className="mt-4">
          <Code>{`curl -H "Authorization: Bearer mm_live_…" \\\n  "${API_BASE}/leaderboard?limit=10"`}</Code>
        </div>
      </Panel>

      <section className="space-y-6">
        <h3 className="text-xs font-bold lowercase">endpoints</h3>
        {ENDPOINTS.map((e) => (
          <EndpointDoc key={e.path} e={e} />
        ))}
      </section>

      <Panel title="shapes">
        <p className="mb-2">
          <b>&lt;user&gt;</b>, in leaderboard and user responses:
        </p>
        <Code>{USER_SHAPE}</Code>
        <p className="mb-2 mt-4">
          <b>&lt;monke&gt;</b>, with include=monkes:
        </p>
        <Code>{MONKE_SHAPE}</Code>
      </Panel>

      <Panel title="limits">
        <p className="mb-3">Each key has its own requests-per-minute limit (set when it&apos;s made). Every response carries:</p>
        <DocTable head={["header", "meaning"]} rows={RATE_HEADERS} />
      </Panel>

      <Panel title="errors">
        <p className="mb-3">Errors come back as:</p>
        <Code>{`{ "error": { "code": "not_found", "message": "No MonkeMerits record for this user" } }`}</Code>
        <div className="mt-3">
          <DocTable head={["status", "code", "when"]} rows={COMMON_ERRORS} />
        </div>
      </Panel>
    </div>
  );
}

function EndpointDoc({ e }: { e: Endpoint }) {
  return (
    <div className="border-2 border-white p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="bg-monke-green px-2 py-1 font-bold text-black">{e.method}</span>
        <code className="text-sm">{e.path}</code>
        {e.scope === "discord" && <span className="border border-amber-300 px-1.5 py-0.5 text-amber-300">needs discord lookups</span>}
      </div>
      <p className="mb-3">{e.summary}</p>
      {e.params.length > 0 && (
        <div className="mb-3">
          <DocTable
            head={["parameter", "in", "", "description"]}
            rows={e.params.map((p) => [p.name, p.in, p.required ? "required" : "optional", p.description])}
          />
        </div>
      )}
      <p className="mb-1 text-gray-400">example</p>
      <Code>{`curl -H "Authorization: Bearer mm_live_…" \\\n  "${API_BASE}${e.example}"`}</Code>
      <p className="mb-1 mt-3 text-gray-400">response</p>
      <Code>{e.response}</Code>
      {e.errors.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-gray-300">
          {e.errors.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {e.notes?.map((n) => (
        <div key={n} className="mt-3">
          <Note tone={e.scope === "discord" ? "warn" : "info"}>{n}</Note>
        </div>
      ))}
    </div>
  );
}

function DocTable({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse border border-gray-200 text-left">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} className="border border-gray-300 p-2 font-bold">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className={`border border-gray-300 p-2 ${j === 0 ? "whitespace-nowrap" : ""}`}>
                  {j === 0 ? <code className="text-xs">{c}</code> : c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
