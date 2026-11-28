import Head from "next/head";
import { useRouter } from "next/router";
import { signIn, signOut, useSession } from "next-auth/react";
import { useCallback, useEffect, useMemo, useState } from "react";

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

type Tab = "health" | "pings" | "settings";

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

// ---- Page ------------------------------------------------------------------
export default function Admin() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const authError = router.query.error;

  return (
    <>
      <Head>
        <title>MonkeSales Admin</title>
      </Head>
      <div className="min-h-screen bg-neutral-950 text-neutral-100">
        <header className="border-b border-neutral-800">
          <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
            <h1 className="text-lg font-semibold">MonkeSales Admin</h1>
            {session && (
              <div className="flex items-center gap-3 text-sm text-neutral-400">
                <span>{session.user?.name}</span>
                <button onClick={() => signOut({ callbackUrl: "/admin" })} className="rounded border border-neutral-700 px-2 py-1 hover:bg-neutral-800">
                  Sign out
                </button>
              </div>
            )}
          </div>
        </header>

        <main className="mx-auto max-w-5xl px-4 py-6">
          {status === "loading" && <p className="text-neutral-400">Loading…</p>}
          {status === "unauthenticated" && <SignIn error={typeof authError === "string" ? authError : undefined} />}
          {status === "authenticated" && <Dashboard />}
        </main>
      </div>
    </>
  );
}

function SignIn({ error }: { error?: string }) {
  return (
    <div className="mx-auto mt-16 max-w-sm rounded-lg border border-neutral-800 bg-neutral-900 p-6 text-center">
      <h2 className="mb-2 text-base font-semibold">Sign in</h2>
      <p className="mb-5 text-sm text-neutral-400">Only members with the admin role in the Saga Monkes Discord can use this page.</p>
      {error && (
        <p className="mb-4 rounded bg-red-950 px-3 py-2 text-sm text-red-300">
          {error === "AccessDenied" ? "Your Discord account doesn't have the admin role." : `Sign-in failed, please try again. (code: ${error})`}
        </p>
      )}
      <button onClick={() => signIn("discord", { callbackUrl: "/admin" })} className="w-full rounded bg-indigo-600 px-4 py-2 text-sm font-medium hover:bg-indigo-500">
        Sign in with Discord
      </button>
    </div>
  );
}

function Dashboard() {
  const [tab, setTab] = useState<Tab>("health");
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

  const tabs: { id: Tab; label: string }[] = [
    { id: "health", label: "Health" },
    { id: "pings", label: "Trait pings" },
    { id: "settings", label: "Settings" },
  ];

  return (
    <div className="pb-24">
      <nav className="mb-6 flex gap-1 border-b border-neutral-800">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm ${tab === t.id ? "border-indigo-500 text-white" : "border-transparent text-neutral-400 hover:text-neutral-200"}`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {error && <p className="mb-4 rounded bg-red-950 px-3 py-2 text-sm text-red-300">{error}</p>}
      {notice && <p className="mb-4 rounded bg-emerald-950 px-3 py-2 text-sm text-emerald-300">{notice}</p>}

      {tab === "health" && <HealthPanel settings={saved} />}
      {tab !== "health" && !settings && !error && <p className="text-neutral-400">Loading settings…</p>}
      {tab === "pings" && settings && <TraitPings settings={settings} setSettings={setSettings} catalog={catalog} roles={roles} />}
      {tab === "settings" && settings && <SettingsPanel settings={settings} setSettings={setSettings} />}

      {dirty && (
        <div className="fixed inset-x-0 bottom-0 border-t border-neutral-800 bg-neutral-900/95">
          <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
            <span className="text-sm text-amber-300">You have unsaved changes</span>
            <div className="flex gap-2">
              <button onClick={() => setSettings(saved)} className="rounded border border-neutral-700 px-3 py-1.5 text-sm hover:bg-neutral-800">
                Discard
              </button>
              <button onClick={save} disabled={saving} className="rounded bg-indigo-600 px-4 py-1.5 text-sm font-medium hover:bg-indigo-500 disabled:opacity-50">
                {saving ? "Saving…" : "Save changes"}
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

  if (error) return <p className="rounded bg-red-950 px-3 py-2 text-sm text-red-300">{error}</p>;
  if (!health) return <p className="text-neutral-400">Loading…</p>;

  const lr = health.lastRun;
  const stale = lr && Date.now() - new Date(lr.at).getTime() > 30 * 60_000;
  const stuck = health.stuck.sales + health.stuck.listings;

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Last run" value={ago(lr?.at)} tone={!lr || stale ? "warn" : lr.ok ? "ok" : "bad"} detail={lr ? (lr.ok ? `scanned ${lr.scanned ?? 0}, posted ${lr.posted ?? 0}` : lr.error) : "No run recorded yet"} />
        <Stat label="Running now" value={health.runningNow ? "Yes" : "No"} />
        <Stat label="Waiting on images" value={String(health.pendingImages.length)} tone={health.pendingImages.length ? "warn" : undefined} />
        <Stat label="Stuck claims" value={String(stuck)} tone={stuck ? "bad" : "ok"} detail={stuck ? "Claimed but never posted" : undefined} />
      </div>

      {(settings?.salesPaused || settings?.listingsPaused) && (
        <p className="rounded bg-amber-950 px-3 py-2 text-sm text-amber-300">
          Paused: {[settings.salesPaused && "sales", settings.listingsPaused && "listings"].filter(Boolean).join(" and ")}. Activity during the pause is skipped.
        </p>
      )}

      <PostTable title="Recent sales" rows={health.recentSales} name={(r) => r.tokenMint?.slice(0, 6) + "…"} link={(r) => `https://solscan.io/tx/${r.signature}`} />
      <PostTable title="Recent listings" rows={health.recentListings} name={(r) => r.nft_details?.name ?? r.nft_id?.slice(0, 6) + "…"} link={(r) => `https://solscan.io/tx/${r.signature}`} />

      <button onClick={load} className="rounded border border-neutral-700 px-3 py-1.5 text-sm hover:bg-neutral-800">
        Refresh
      </button>
    </div>
  );
}

function Stat({ label, value, detail, tone }: { label: string; value: string; detail?: string; tone?: "ok" | "warn" | "bad" }) {
  const color = tone === "ok" ? "text-emerald-400" : tone === "warn" ? "text-amber-300" : tone === "bad" ? "text-red-400" : "text-neutral-100";
  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-3">
      <div className="text-xs text-neutral-400">{label}</div>
      <div className={`mt-1 text-lg font-semibold ${color}`}>{value}</div>
      {detail && <div className="mt-0.5 truncate text-xs text-neutral-500" title={detail}>{detail}</div>}
    </div>
  );
}

function PostTable({ title, rows, name, link }: { title: string; rows: any[]; name: (r: any) => string; link: (r: any) => string }) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-neutral-300">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-neutral-500">None yet.</p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-neutral-800">
          <table className="w-full text-sm">
            <tbody>
              {rows.map((r) => (
                <tr key={r.signature} className="border-b border-neutral-800 last:border-0">
                  <td className="px-3 py-2">
                    <a href={link(r)} target="_blank" rel="noreferrer" className="hover:underline">{name(r)}</a>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{Number(r.price).toFixed(2)} ◎</td>
                  <td className="px-3 py-2 text-neutral-400">{r.marketplace}</td>
                  <td className="px-3 py-2 text-neutral-400">{r.status === "claimed" ? <span className="text-amber-300">claimed</span> : r.status ?? "posted"}</td>
                  <td className="px-3 py-2 text-right text-neutral-500">{ago(r.createdAt)}</td>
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
      <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-3 text-sm text-neutral-300">
        When a listed Monke has a trait below, the bot pings its role. Members sign up for these roles through <b>MEE6</b>, so if you add a ping
        for a new role here, also add that role to the MEE6 sign-up message.
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter traits…" className="w-56 rounded border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm outline-none focus:border-indigo-500" />
        <label className="flex items-center gap-2 text-sm text-neutral-400">
          <input type="checkbox" checked={onlyMapped} onChange={(e) => setOnlyMapped(e.target.checked)} /> Only traits with a ping
        </label>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={test} disabled={testing} className="rounded border border-neutral-700 px-3 py-1.5 text-sm hover:bg-neutral-800 disabled:opacity-50" title="Re-posts the latest listing as a marked test, using the SAVED settings, without pinging anyone">
            {testing ? "Sending…" : "Send test listing"}
          </button>
        </div>
      </div>
      {testMsg && <p className="text-sm text-neutral-300">{testMsg}</p>}

      {catalog.map((t) => {
        const values = t.values.filter((v) => {
          const mapped = !!mapping.get(key(t.trait, v.value));
          if (onlyMapped && !mapped) return false;
          return !q || t.trait.toLowerCase().includes(q) || v.value.toLowerCase().includes(q);
        });
        if (!values.length) return null;
        return (
          <section key={t.trait}>
            <h3 className="mb-2 text-sm font-semibold text-neutral-300">{t.trait}</h3>
            <div className="overflow-hidden rounded-lg border border-neutral-800">
              {values.map((v) => {
                const roleId = mapping.get(key(t.trait, v.value)) ?? "";
                const role = roleById.get(roleId);
                return (
                  <div key={v.value} className="flex items-center gap-3 border-b border-neutral-800 px-3 py-2 last:border-0">
                    <span className="w-40 truncate text-sm">{v.value}</span>
                    <span className="w-24 text-xs tabular-nums text-neutral-500">{v.count.toLocaleString()} Monkes</span>
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: role ? roleColor(role.color) : "transparent" }} />
                    <select
                      value={roleId}
                      onChange={(e) => setRole(t.trait, v.value, e.target.value)}
                      className="ml-auto w-64 rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm outline-none focus:border-indigo-500"
                    >
                      <option value="">No ping</option>
                      {roleId && !role && <option value={roleId}>Unknown role ({roleId})</option>}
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
      <section className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
        <h3 className="mb-1 text-sm font-semibold">Listing cooldown</h3>
        <p className="mb-3 text-sm text-neutral-400">Don&apos;t post the same Monke&apos;s listing again within this many hours of its last posted listing (any seller, any price). 0 turns it off.</p>
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={0}
            max={168}
            step={1}
            value={settings.listingCooldownHours}
            onChange={(e) => setSettings({ ...settings, listingCooldownHours: Math.max(0, Math.min(168, Number(e.target.value) || 0)) })}
            className="w-24 rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-sm outline-none focus:border-indigo-500"
          />
          <span className="text-sm text-neutral-400">hours</span>
        </div>
      </section>

      <section className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
        <h3 className="mb-1 text-sm font-semibold">Pause posting</h3>
        <p className="mb-3 text-sm text-neutral-400">While paused, the bot keeps reading the chain but skips posting. Activity during a pause isn&apos;t posted later.</p>
        <Toggle label="Pause sales" checked={settings.salesPaused} onChange={(v) => setSettings({ ...settings, salesPaused: v })} />
        <Toggle label="Pause listings" checked={settings.listingsPaused} onChange={(v) => setSettings({ ...settings, listingsPaused: v })} />
      </section>

      <p className="text-xs text-neutral-500">
        {settings.isDefault ? "Using defaults (nothing saved from the dashboard yet)." : `Last saved ${ago(settings.updatedAt)}${settings.updatedBy ? ` by ${settings.updatedBy}` : ""}.`}
      </p>
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between py-1.5">
      <span className="text-sm">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 rounded-full transition ${checked ? "bg-amber-500" : "bg-neutral-700"}`}
      >
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${checked ? "left-[18px]" : "left-0.5"}`} />
      </button>
    </label>
  );
}
