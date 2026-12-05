import Head from "next/head";
import Image from "next/image";
import Link from "next/link";
import { Sora } from "next/font/google";
import { useRouter } from "next/router";
import { signIn, signOut, useSession } from "next-auth/react";
import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { API_BASE, COMMON_ERRORS, ENDPOINTS, Endpoint, MONKE_SHAPE, RATE_HEADERS, USER_SHAPE } from "../../utils/apiDocs";
import {
  MonkeSignalAdminPanel,
  MonkeSignalView,
} from "../components/admin/MonkeSignalPanels";
import { CommunityApprovals } from "../components/admin/CommunityApprovals";
import { StrategyGrowth } from "../components/admin/StrategyGrowth";
import { CrmAudiences, CrmInbox } from "../components/admin/CrmPanels";
import { listedTraitValue } from "../../utils/traits";

// Saga Monkes control panel. Same shell as MonkeSignal: pixel wordmark, Sora text.
const sora = Sora({ subsets: ["latin"], weight: ["400", "600"], variable: "--font-sora" });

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

type Tab = "overview" | "health" | "pings" | "settings" | "updates" | "keys" | "docs" | "weekly" | "alerts" | MonkeSignalView | "signal-community" | "growth" | "audiences" | "inbox";

// The side menu: one section per app. A new page is one more line here.
const SECTIONS: { title: string | null; tabs: { id: Tab; label: string }[] }[] = [
  { title: null, tabs: [{ id: "overview", label: "overview" }] },
  { title: "sales bot", tabs: [{ id: "health", label: "health" }, { id: "pings", label: "trait pings" }, { id: "settings", label: "settings" }] },
  { title: "monkemerits", tabs: [{ id: "updates", label: "updates" }, { id: "keys", label: "api keys" }, { id: "docs", label: "api docs" }] },
  { title: "mechamonke", tabs: [{ id: "weekly", label: "weekly post" }, { id: "alerts", label: "alerts" }] },
  { title: "strategy", tabs: [{ id: "growth", label: "growth" }, { id: "audiences", label: "audiences" }, { id: "inbox", label: "inbox" }] },
  { title: "monkesignal", tabs: [
    { id: "signal-overview", label: "overview & health" },
    { id: "signal-activity", label: "activity review" },
    { id: "signal-settings", label: "settings" },
    { id: "signal-campaigns", label: "campaigns" },
    { id: "signal-costs", label: "costs & jobs" },
    { id: "signal-community", label: "community approvals" },
  ] },
];
const TABS = SECTIONS.flatMap((s) => s.tabs.map((t) => t.id));

function pageTitle(tab: Tab): string {
  const section = SECTIONS.find((item) => item.tabs.some((page) => page.id === tab));
  const label = section?.tabs.find((page) => page.id === tab)?.label ?? tab;
  return section?.title ? `${section.title} ${label}` : label;
}

function PagePin({ title, lede, children }: { title: string; lede?: string; children?: ReactNode }) {
  return (
    <div className="control-pin">
      <h2>{title}</h2>
      {lede && <p className="control-pin__lede">{lede}</p>}
      {children}
    </div>
  );
}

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
      <div className={`monke control ${sora.variable}`}>
        <header className="control-header">
          <Link href="/admin" className="wordmark" aria-label="Monke Control">
            <Image src="/monke-logo.png" alt="" width={42} height={42} className="wordmark-logo" priority />
            <span className="wordmark-title">/control</span>
          </Link>
          {session && (
            <div className="control-header-actions">
              <span className="hidden sm:inline">{session.user?.name}</span>
              <button type="button" onClick={() => signOut({ callbackUrl: "/admin" })} className="header-button">
                sign out
              </button>
            </div>
          )}
        </header>

        <main className="control-stage">
          {status === "loading" && <p className="pt-6 text-xs">loading…</p>}
          {status === "unauthenticated" && <SignIn error={typeof authError === "string" ? authError : undefined} />}
          {status === "authenticated" && <Dashboard />}
        </main>

        <Footer />
      </div>
    </>
  );
}

// The MonkeMerits footer, as a slim bar that stays on screen
const FOOTER_SOCIALS = [
  { href: "https://twitter.com/sagamonkes", title: "Follow on X" },
  { href: "https://discord.gg/sagamonkes", title: "Join Discord" },
  { href: "mailto:gm@sagamonkes.com", title: "Email" },
];

function Footer() {
  const link = "text-white transition-colors duration-200 hover:text-monke-green";
  const icons = [
    <svg key="icon-0" height="16" width="16" fill="currentColor" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
            <path d="M389.2 48h70.6L305.6 224.2 487 464H345L233.7 318.6 106.5 464H35.8L200.7 275.5 26.8 48H172.4L272.9 180.9 389.2 48zM364.4 421.8h39.1L151.1 88h-42L364.4 421.8z" />
          </svg>,
    <svg key="icon-1" height="16" width="16" fill="currentColor" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
            <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.074.074 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
          </svg>,
    <svg key="icon-2" height="16" width="16" fill="currentColor" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
            <path d="M20 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z" />
          </svg>,
  ];
  return (
    <footer className="control-footer">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-4 px-4 text-xs">
        <div className="flex items-center gap-4">
          {FOOTER_SOCIALS.map((s, i) => (
            <a key={s.href} href={s.href} target={s.href.startsWith("http") ? "_blank" : undefined} rel="noopener noreferrer" className={link} title={s.title}>
              {icons[i]}
              <span className="sr-only">{s.title}</span>
            </a>
          ))}
        </div>
        <div className="hidden items-center gap-2 sm:flex">
          <a href="https://ocac.xyz/" target="_blank" rel="noopener noreferrer" className={link}>ocac</a>
          <span className="text-gray-600">|</span>
          <a href="https://sagamonkes.com/privacy-policy/" target="_blank" rel="noopener noreferrer" className={link}>privacy policy</a>
          <span className="text-gray-600">|</span>
          <a href="https://sagamonkes.com/disclaimer/" target="_blank" rel="noopener noreferrer" className={link}>disclaimer</a>
        </div>
        <p className="text-gray-400">© monke control</p>
      </div>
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
  const [tab, setTabState] = useState<Tab>(queryTab ?? "overview");
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const loadOverview = useCallback(() => {
    api<OverviewData>("/api/admin/checks").then(setOverview).catch((e) => setOverviewError(e.message));
  }, []);
  useEffect(loadOverview, [loadOverview]);
  const problems = overview?.result?.checks.filter((c) => c.level === "bad").length ?? 0;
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
  const title = pageTitle(tab);
  const titledInside = tab === "health" || tab === "pings" || tab === "updates" || tab === "overview" || (tab.startsWith("signal-") && tab !== "signal-community");

  return (
    <div>
      <SideMenu tab={tab} setTab={setTab} problems={problems} />

      <div className="control-content">
      {!titledInside && (
        <PagePin
          title={title}
          lede={
            tab === "inbox"
              ? "Weekly hand-action queue — replies, approvals, spotlights. Scroll and page the list; nothing auto-posts."
              : tab === "audiences"
                ? "Bounce / Discord / advocate counts. Tables scroll in place; week deltas only when both weeks exist."
                : tab === "growth"
                  ? "Measured growth inputs already on hand. No fabricated week-over-week numbers."
                  : tab === "signal-community"
                    ? "Review queue for community asset submissions. Table scrolls; use date filters for older cases."
                    : undefined
          }
        />
      )}

      {botTab && error && <div className="mb-4"><Note tone="bad">{error}</Note></div>}
      {botTab && notice && <div className="mb-4"><Note tone="ok">{notice}</Note></div>}

      {tab === "overview" && <OverviewPanel title={title} data={overview} error={overviewError} setData={setOverview} reload={loadOverview} goTo={setTab} />}
      {tab === "health" && <HealthPanel title={title} settings={saved} />}
      {botTab && tab !== "health" && !settings && !error && <p className="text-xs">loading settings…</p>}
      {tab === "pings" && settings && <TraitPings title={title} settings={settings} setSettings={setSettings} catalog={catalog} roles={roles} />}
      {tab === "settings" && settings && <SettingsPanel settings={settings} setSettings={setSettings} />}
      {tab === "updates" && <MeritsUpdatesPanel title={title} />}
      {tab === "weekly" && <WeeklyPostPanel />}
      {tab === "keys" && <ApiKeysPanel />}
      {tab === "docs" && <ApiDocsPanel />}
      {tab.startsWith("signal-") && tab !== "signal-community" && <MonkeSignalAdminPanel view={tab as MonkeSignalView} title={title} />}
      {tab === "signal-community" && <CommunityApprovals />}
      {tab === "growth" && <StrategyGrowth />}
      {tab === "audiences" && <CrmAudiences />}
      {tab === "inbox" && <CrmInbox />}
      {tab === "alerts" &&
        (overview ? (
          <div className="max-w-2xl">
            <AlertSettingsCard data={overview} reload={loadOverview} />
          </div>
        ) : overviewError ? (
          <Note tone="bad">{overviewError}</Note>
        ) : (
          <p className="text-xs">loading…</p>
        ))}
      </div>

      {dirty && (
        <div className="fixed inset-x-0 bottom-12 z-50 border-t-2 border-white bg-monke-bg">
          <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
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

// ---- Side menu -------------------------------------------------------------
// Stays put on wide screens; on phones it folds into a bar with a menu button
function SideMenu({ tab, setTab, problems }: { tab: Tab; setTab: (t: Tab) => void; problems: number }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [openSection, setOpenSection] = useState<number | null>(() => {
    const index = SECTIONS.findIndex((section) => section.title && section.tabs.some((page) => page.id === tab));
    return index === -1 ? null : index;
  });
  useEffect(() => {
    const index = SECTIONS.findIndex((section) => section.title && section.tabs.some((page) => page.id === tab));
    if (index !== -1) setOpenSection(index);
  }, [tab]);
  const current = pageTitle(tab);
  const go = (next: Tab) => {
    setTab(next);
    setMenuOpen(false);
    window.scrollTo({ top: 0 });
  };
  const toggleSection = (index: number) => setOpenSection((currentIndex) => (currentIndex === index ? null : index));

  const links = (
    <div>
      {SECTIONS.map((section, index) => {
        const containsCurrent = section.tabs.some((page) => page.id === tab);
        if (!section.title) {
          return (
            <div key="overview" className="control-overview">
              {section.tabs.map((page) => (
                <button key={page.id} type="button" onClick={() => go(page.id)} className={`control-link${tab === page.id ? " is-active" : ""}`}>
                  {page.label}
                  {page.id === "overview" && problems > 0 && (
                    <span className="flex h-4 min-w-[1rem] items-center justify-center bg-red-400 px-1 text-xms text-black">{problems}</span>
                  )}
                </button>
              ))}
            </div>
          );
        }
        const expanded = openSection === index;
        return (
          <div key={section.title}>
            <button
              type="button"
              className={`control-folder${expanded ? " is-open" : ""}${containsCurrent ? " is-current" : ""}`}
              aria-expanded={expanded}
              onClick={() => toggleSection(index)}
            >
              {section.title}
              <span>{expanded ? "–" : "+"}</span>
            </button>
            {expanded && (
              <ul className="control-links">
                {section.tabs.map((page) => (
                  <li key={page.id}>
                    <button type="button" onClick={() => go(page.id)} className={`control-link${tab === page.id ? " is-active" : ""}`}>
                      {page.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      <aside className="control-side">{links}</aside>
      <div className="control-mobile">
        <button type="button" onClick={() => setMenuOpen(!menuOpen)} className="flex w-full items-center justify-between px-4 py-3 text-xxs lowercase">
          <span className="flex items-center gap-2">
            <b>{current}</b>
            {problems > 0 && <span className="flex h-4 min-w-[1rem] items-center justify-center bg-red-400 px-1 text-xms text-black">{problems}</span>}
          </span>
          <span className="text-gray-400">{menuOpen ? "close" : "menu"}</span>
        </button>
        {menuOpen && <div className="max-h-[calc(100vh-10rem)] overflow-y-auto border-t border-gray-800 px-2 py-3">{links}</div>}
      </div>
    </>
  );
}

// ---- Health ----------------------------------------------------------------
function HealthPanel({ title, settings }: { title: string; settings: Settings | null }) {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feed, setFeed] = useState<"sales" | "listings">("sales");

  const load = useCallback(() => {
    api<Health>("/api/admin/health").then(setHealth).catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  if (error) return <><PagePin title={title} /><div className="mt-4"><Note tone="bad">{error}</Note></div></>;
  if (!health) return <><PagePin title={title} /><p className="mt-4 text-xs">loading…</p></>;

  const lr = health.lastRun;
  const stale = lr && Date.now() - new Date(lr.at).getTime() > 30 * 60_000;
  const stuck = health.stuck.sales + health.stuck.listings;

  const rows = feed === "sales" ? health.recentSales : health.recentListings;

  return (
    <div>
      <PagePin title={title}>
        <div className="control-stats cols-4">
          <Stat label="last run" value={ago(lr?.at)} tone={!lr || stale ? "warn" : lr.ok ? "ok" : "bad"} detail={lr ? (lr.ok ? `scanned ${lr.scanned ?? 0}, posted ${lr.posted ?? 0}` : lr.error) : "No run recorded yet"} />
          <Stat label="running now" value={health.runningNow ? "yes" : "no"} />
          <Stat label="waiting on images" value={String(health.pendingImages.length)} tone={health.pendingImages.length ? "warn" : undefined} />
          <Stat label="stuck claims" value={String(stuck)} tone={stuck ? "bad" : "ok"} detail={stuck ? "Claimed but never posted" : undefined} />
        </div>
        {(settings?.salesPaused || settings?.listingsPaused) && (
          <div className="mt-3">
            <Note tone="warn">
              Paused: {[settings.salesPaused && "sales", settings.listingsPaused && "listings"].filter(Boolean).join(" and ")}. Activity during the pause is skipped.
            </Note>
          </div>
        )}
      </PagePin>

      <div className="control-tabs" aria-label="Recent activity">
        <button type="button" aria-pressed={feed === "sales"} onClick={() => setFeed("sales")}>recent sales</button>
        <button type="button" aria-pressed={feed === "listings"} onClick={() => setFeed("listings")}>recent listings</button>
        <button type="button" onClick={load}>refresh</button>
      </div>
      <PostTable
        rows={rows}
        name={feed === "sales" ? (row) => row.tokenMint?.slice(0, 6) + "…" : (row) => row.nft_details?.name ?? row.nft_id?.slice(0, 6) + "…"}
        link={(row) => `https://solscan.io/tx/${row.signature}`}
      />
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

function PostTable({ rows, name, link }: { rows: any[]; name: (r: any) => string; link: (r: any) => string }) {
  return (
    <section>
      {rows.length === 0 ? (
        <p className="text-xxs text-gray-500">none yet.</p>
      ) : (
        <div className="control-scroll">
          <table className="w-full border-collapse text-xxs">
            <thead>
              <tr className="text-left text-gray-400">
                <th className="px-3 py-2">item</th>
                <th className="px-3 py-2 text-right">price</th>
                <th className="px-3 py-2">market</th>
                <th className="px-3 py-2">status</th>
                <th className="px-3 py-2 text-right">when</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.signature} className="border-t border-white/10">
                  <td className="px-3 py-2">
                    <a href={link(r)} target="_blank" rel="noreferrer" className="hover:text-monke-green">{name(r)}</a>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{Number(r.price).toFixed(2)} ◎</td>
                  <td className="px-3 py-2 text-gray-300">{r.marketplace}</td>
                  <td className="px-3 py-2 text-gray-300">{r.status === "claimed" ? <span className="text-amber-300">claimed</span> : r.status ?? "posted"}</td>
                  <td className="px-3 py-2 text-right text-gray-400">{ago(r.createdAt)}</td>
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
  title,
  settings,
  setSettings,
  catalog,
  roles,
}: {
  title: string;
  settings: Settings;
  setSettings: (s: Settings) => void;
  catalog: Catalog[];
  roles: Role[];
}) {
  const [filter, setFilter] = useState("");
  const [onlyMapped, setOnlyMapped] = useState(false);
  const [openTrait, setOpenTrait] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<string | null>(null);

  const mapping = useMemo(
    () => new Map(settings.traitRoles.map((t) => [key(t.trait, listedTraitValue(t.value)), t.roleId])),
    [settings.traitRoles],
  );
  const roleById = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);

  const setRole = (trait: string, value: string, roleId: string) => {
    const rest = settings.traitRoles.filter((t) => key(t.trait, listedTraitValue(t.value)) !== key(trait, listedTraitValue(value)));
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
  const groups = catalog
    .map((group) => ({
      ...group,
      values: group.values.filter((value) => {
        const mapped = !!mapping.get(key(group.trait, value.value));
        if (onlyMapped && !mapped) return false;
        return !q || group.trait.toLowerCase().includes(q) || value.value.toLowerCase().includes(q);
      }),
    }))
    .filter((group) => group.values.length > 0);
  const open = groups.find((group) => group.trait === openTrait) ?? null;

  return (
    <div>
      <PagePin title={title}>
        <p className="mt-3 max-w-3xl text-xs leading-relaxed text-gray-300">
          When a listed Monke has one of these traits, the bot pings its role. New roles also need to be added to the MEE6 sign-up message.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input type="text" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="filter traits…" className="w-56" />
          <label className="flex items-center gap-2 text-xs lowercase">
            <input type="checkbox" checked={onlyMapped} onChange={(e) => setOnlyMapped(e.target.checked)} /> only traits with a ping
          </label>
          <button onClick={test} disabled={testing} className="monke-button ml-auto" title="Re-posts the latest listing as a marked test, using the SAVED settings, without pinging anyone">
            {testing ? "sending…" : "send test listing"}
          </button>
        </div>
        {testMsg && <p className="mt-3 text-xs">{testMsg}</p>}
        <div className="control-tabs" aria-label="Trait groups">
          {groups.map((group) => {
            const pings = group.values.filter((value) => mapping.get(key(group.trait, value.value))).length;
            const expanded = open?.trait === group.trait;
            return (
              <button
                key={group.trait}
                type="button"
                aria-pressed={expanded}
                onClick={() => setOpenTrait(expanded ? null : group.trait)}
              >
                {group.trait.toLowerCase()}
                {pings > 0 ? ` ${pings}` : ""}
              </button>
            );
          })}
        </div>
      </PagePin>

      {groups.length === 0 && <p className="mt-4 text-xs text-gray-400">No traits match.</p>}
      {open && (
        <div className="control-scroll control-scroll--tall mt-4">
          {open.values.map((value) => {
            const roleId = mapping.get(key(open.trait, value.value)) ?? "";
            const role = roleById.get(roleId);
            return (
              <div key={value.value} className="flex items-center gap-3 border-b border-white/10 px-3 py-2 text-xs last:border-0">
                <span className="w-44 truncate">{value.value}</span>
                <span className="w-28 tabular-nums text-gray-400">{value.count.toLocaleString()} monkes</span>
                <span className="h-2.5 w-2.5" style={{ background: role ? roleColor(role.color) : "transparent" }} />
                <select value={roleId} onChange={(e) => setRole(open.trait, value.value, e.target.value)} className="ml-auto w-64">
                  <option value="">no ping</option>
                  {roleId && !role && <option value={roleId}>unknown role ({roleId})</option>}
                  {roles.map((roleOption) => (
                    <option key={roleOption.id} value={roleOption.id}>@{roleOption.name}</option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      )}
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
    <div className="control-scroll">
      <table className="w-full border-collapse text-left text-xxs">
        <thead>
          <tr>
            {["name", "key", "can use", "limit", "last used", "made", ""].map((h) => (
              <th key={h} className="p-2 font-bold text-gray-400">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => (
            <tr key={k.prefix} className="border-t border-white/10">
              <td className="p-2">{k.name}</td>
              <td className="p-2"><code className="text-xs">{k.prefix}…</code></td>
              <td className="p-2">
                {k.scopes.map((s) => (
                  <span key={s} className={`mr-1 inline-block border px-1.5 py-0.5 ${s === "discord" ? "border-amber-300 text-amber-300" : "border-gray-400"}`}>{s}</span>
                ))}
              </td>
              <td className="p-2 tabular-nums">{k.perMinute}/min</td>
              <td className="p-2">{ago(k.lastUsedAt)}</td>
              <td className="p-2 text-gray-400">
                {ago(k.createdAt)}
                {k.createdBy ? ` by ${k.createdBy}` : ""}
                {k.revokedAt && <span className="block text-red-400">revoked {ago(k.revokedAt)}{k.revokedBy ? ` by ${k.revokedBy}` : ""}</span>}
              </td>
              <td className="p-2 text-right">{action(k)}</td>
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

// ---- Overview: health checks and alerts ------------------------------------
type Level = "ok" | "warn" | "bad";
interface Check {
  id: string;
  area: string;
  title: string;
  level: Level;
  summary: string;
  detail?: string;
  items?: { label: string; url?: string }[];
}
interface OverviewData {
  result: { checkedAt: string; checks: Check[] } | null;
  alerts: { enabled: boolean; channelId: string | null; updatedAt?: string; updatedBy?: string };
  channels: { id: string; name: string; category: string | null }[];
  scheduled: boolean;
}

const LEVEL_STYLE: Record<Level, { square: string; text: string; label: string }> = {
  ok: { square: "bg-monke-green", text: "text-monke-green", label: "ok" },
  warn: { square: "bg-amber-300", text: "text-amber-300", label: "check" },
  bad: { square: "bg-red-400", text: "text-red-400", label: "problem" },
};

function OverviewPanel({
  title,
  data,
  error,
  setData,
  reload,
  goTo,
}: {
  title: string;
  data: OverviewData | null;
  error: string | null;
  setData: (d: OverviewData) => void;
  reload: () => void;
  goTo: (t: Tab) => void;
}) {
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [areaTab, setAreaTab] = useState<string | null>(null);

  const runNow = async () => {
    if (!data) return;
    setRunning(true);
    setRunError(null);
    try {
      const r = await api<{ result: OverviewData["result"] }>("/api/admin/checks", { method: "POST", body: JSON.stringify({ action: "run" }) });
      setData({ ...data, result: r.result });
    } catch (e: any) {
      setRunError(e.message);
    } finally {
      setRunning(false);
    }
  };

  if (error) return <><PagePin title={title} /><Note tone="bad">{error}</Note></>;
  if (!data) return <><PagePin title={title} /><p className="text-xs">loading…</p></>;

  const checks = data.result?.checks ?? [];
  const bad = checks.filter((c) => c.level === "bad");
  const warn = checks.filter((c) => c.level === "warn");
  const stale = data.result && Date.now() - new Date(data.result.checkedAt).getTime() > 30 * 60_000;
  const areas = [...new Set(checks.map((c) => c.area))];
  const headline = !data.result
    ? { level: "warn" as Level, text: "not checked yet" }
    : bad.length
      ? { level: "bad" as Level, text: `${bad.length} problem${bad.length === 1 ? "" : "s"}` }
      : warn.length
        ? { level: "warn" as Level, text: `all running · ${warn.length} to look at` }
        : { level: "ok" as Level, text: "all systems ok" };

  const currentArea = areas.find((area) => area === areaTab) ?? areas[0];

  return (
    <div>
      <PagePin title={title}>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-2 border-white p-4">
          <div className="flex items-center gap-4">
            <span className={`h-5 w-5 ${LEVEL_STYLE[headline.level].square}`} />
            <div>
              <div className={`text-sm font-bold lowercase ${LEVEL_STYLE[headline.level].text}`}>{headline.text}</div>
              <div className="mt-1 text-xs text-gray-400">
                {data.result ? `checked ${ago(data.result.checkedAt)}` : "press check now"}
                {stale && data.scheduled && <span className="text-amber-300"> · automatic checks seem to have stopped (is MechaMonke running?)</span>}
              </div>
            </div>
          </div>
          <button type="button" onClick={runNow} disabled={running} className="monke-button">
            {running ? "checking…" : "check now"}
          </button>
        </div>
      </PagePin>

      {runError && <div className="mt-4"><Note tone="bad">{runError}</Note></div>}
      {!data.scheduled && (
        <div className="mt-4">
          <Note tone="warn">
            Automatic checks aren&apos;t set up yet, so nothing is checked unless you press <b>check now</b>. Add <b>WATCHDOG_SECRET</b> to the sales bot on Vercel, and
            the same value plus <b>WATCHDOG_URL</b> to MechaMonke on PebbleHost.
          </Note>
        </div>
      )}

      {currentArea && (
        <section>
          <div className="control-tabs" aria-label="Check areas">
            {areas.map((area) => (
              <button key={area} type="button" aria-pressed={area === currentArea} onClick={() => setAreaTab(area)}>
                {area}
              </button>
            ))}
            <button type="button" onClick={() => goTo(currentArea === "monkemerits" ? "updates" : "health")}>
              open {currentArea === "monkemerits" ? "updates" : "health"}
            </button>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {checks
              .filter((check) => check.area === currentArea)
              .map((check) => (
                <CheckCard key={check.id} c={check} />
              ))}
          </div>
        </section>
      )}

      <button onClick={() => goTo("alerts")} className="text-left text-xxs text-gray-400 hover:text-monke-green">
        discord alerts: {data.alerts.enabled ? "on" : "off"} · change in mechamonke → alerts
      </button>
    </div>
  );
}

function CheckCard({ c }: { c: Check }) {
  const st = LEVEL_STYLE[c.level];
  return (
    <div className={`border-2 p-4 ${c.level === "bad" ? "border-red-400" : c.level === "warn" ? "border-amber-300/70" : "border-gray-700"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className={`h-2.5 w-2.5 shrink-0 ${st.square}`} />
          <span className="text-xxs font-bold lowercase">{c.title}</span>
        </div>
        <span className={`text-xms lowercase ${st.text}`}>{st.label}</span>
      </div>
      <p className="mt-2.5 text-xxs leading-relaxed text-gray-200">{c.summary}</p>
      {c.level !== "ok" && c.detail && <p className="mt-2 text-xxs leading-relaxed text-gray-400">{c.detail}</p>}
      {c.level !== "ok" && !!c.items?.length && (
        <ul className="mt-2 space-y-1 text-xxs">
          {c.items.slice(0, 8).map((i) => (
            <li key={i.label}>
              {i.url ? (
                <a href={i.url} target="_blank" rel="noreferrer" className="text-gray-300 underline decoration-gray-600 underline-offset-2 hover:text-monke-green">
                  {i.label}
                </a>
              ) : (
                i.label
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AlertSettingsCard({ data, reload }: { data: OverviewData; reload: () => void }) {
  const [enabled, setEnabled] = useState(data.alerts.enabled);
  const [channelId, setChannelId] = useState(data.alerts.channelId ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const dirty = enabled !== data.alerts.enabled || channelId !== (data.alerts.channelId ?? "");

  const call = async (body: object, method: string, okText: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await api("/api/admin/checks", { method, body: JSON.stringify(body) });
      setMsg({ tone: "ok", text: okText });
      if (method === "PUT") reload();
    } catch (e: any) {
      setMsg({ tone: "bad", text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const byCategory = data.channels.reduce<Record<string, OverviewData["channels"]>>((acc, c) => {
    (acc[c.category ?? "no category"] ??= []).push(c);
    return acc;
  }, {});

  return (
    <Panel title="discord alerts">
      <p className="mb-4 text-xxs leading-relaxed text-gray-300">
        When a check turns into a problem, MechaMonke posts it to this channel, posts again when it&apos;s fixed, and reminds every 12 hours while it isn&apos;t. Amber
        &quot;check&quot; items aren&apos;t posted. Pick a private channel only admins can see.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="mb-1 block text-xxs text-gray-400">channel</span>
          <select value={channelId} onChange={(e) => setChannelId(e.target.value)} className="w-72">
            <option value="">pick a channel…</option>
            {Object.entries(byCategory).map(([cat, chans]) => (
              <optgroup key={cat} label={cat}>
                {chans.map((c) => (
                  <option key={c.id} value={c.id}>#{c.name}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <button onClick={() => call({ action: "test", channelId }, "POST", "Test alert sent: check the channel.")} disabled={busy || !channelId} className="monke-button">
          send test
        </button>
      </div>
      <div className="mt-4 max-w-xs">
        <Toggle label="post alerts" checked={enabled} onChange={setEnabled} />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button onClick={() => call({ enabled, channelId: channelId || null }, "PUT", "Saved.")} disabled={busy || !dirty} className="monke-button monke-button-active">
          save
        </button>
        {data.alerts.updatedAt && <span className="text-xxs text-gray-500">last saved {ago(data.alerts.updatedAt)}{data.alerts.updatedBy ? ` by ${data.alerts.updatedBy}` : ""}</span>}
      </div>
      {msg && <div className="mt-3"><Note tone={msg.tone}>{msg.text}</Note></div>}
    </Panel>
  );
}

// ---- MonkeMerits updates ---------------------------------------------------
interface MeritsStatus {
  running: { job: string; startedAt: string } | null;
  last: { job: string; startedAt: string; finishedAt: string; ok: boolean; failed: string[]; error: string | null } | null;
  scoresUpdatedAt: string | null;
  totals: { records: number; holders: number; discordLinked: number; discordVerified: number; topScore: number; topUser: string | null };
  canRun: boolean;
}

const JOB_NAMES: Record<string, string> = { all: "full update", leaderboard: "score recalculation" };
const minutes = (a: string, b: string) => `${Math.max(1, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60_000))} min`;

function MeritsUpdatesPanel({ title }: { title: string }) {
  const [status, setStatus] = useState<MeritsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const load = useCallback(() => {
    api<MeritsStatus>("/api/admin/merits").then(setStatus).catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  // Follow a running update
  useEffect(() => {
    if (!status?.running) return;
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [status?.running, load]);

  const run = async (job: "all" | "leaderboard") => {
    const what = job === "all" ? "a full update (about 30 minutes: every collection, then scores)" : "a score recalculation (a few minutes, from the data already collected)";
    if (!window.confirm(`Start ${what}?`)) return;
    setBusy(true);
    setMsg(null);
    try {
      await api("/api/admin/merits", { method: "POST", body: JSON.stringify({ job }) });
      setMsg({ tone: "ok", text: `${JOB_NAMES[job]} started.` });
      setTimeout(load, 2000);
    } catch (e: any) {
      setMsg({ tone: "bad", text: e.message });
    } finally {
      setBusy(false);
    }
  };

  if (error) return <><PagePin title={title} /><Note tone="bad">{error}</Note></>;
  if (!status) return <><PagePin title={title} /><p className="text-xs">loading…</p></>;

  const { running, last, totals } = status;
  const lastTone: "ok" | "warn" | "bad" = !last ? "warn" : last.ok ? "ok" : "bad";
  const fresh = !!status.scoresUpdatedAt && Date.now() - new Date(status.scoresUpdatedAt).getTime() < 26 * 3600_000;

  return (
    <div>
      <PagePin title={title}>
        <div className="control-stats cols-3">
          <Stat label="scores updated" value={ago(status.scoresUpdatedAt)} tone={fresh ? "ok" : "bad"} detail="the cron runs once a day" />
          <Stat
            label="now"
            value={running ? "updating" : "idle"}
            tone={running ? "warn" : undefined}
            detail={running ? `${JOB_NAMES[running.job] ?? running.job}, started ${ago(running.startedAt)}` : undefined}
          />
          <Stat
            label="last run"
            value={last ? (last.ok ? "worked" : "failed") : "none"}
            tone={lastTone}
            detail={last ? `${JOB_NAMES[last.job] ?? last.job}, ${ago(last.finishedAt)}, took ${minutes(last.startedAt, last.finishedAt)}` : undefined}
          />
        </div>
        <div className="control-stats cols-4 mt-3">
          <Stat label="holders" value={totals.holders.toLocaleString()} detail={`${totals.records.toLocaleString()} records in all`} />
          <Stat label="top score" value={totals.topScore.toLocaleString()} detail={totals.topUser ?? undefined} />
          <Stat label="discord linked" value={totals.discordLinked.toLocaleString()} detail="can use /merits" />
          <Stat label="links verified" value={totals.discordVerified.toLocaleString()} detail="linked since the login fix" />
        </div>
        {last && !last.ok && (
          <div className="mt-3">
            <Note tone="bad">
              The last {JOB_NAMES[last.job] ?? last.job} failed{last.failed.length ? `: ${last.failed.join(", ")} didn't update` : ""}
              {last.error ? ` (${last.error})` : ""}. The merits-back logs in Coolify have the details.
            </Note>
          </div>
        )}
      </PagePin>

      {status.canRun ? (
        <Panel title="run an update" className="mt-6">
          <p className="mb-4 text-xxs leading-relaxed text-gray-300">
            The Coolify cron does this on its own every 6 hours. Run one by hand after fixing a failed update, or to see a change straight away.
          </p>
          <div className="flex flex-wrap gap-3">
            <button onClick={() => run("all")} disabled={busy || !!running || !status.canRun} className="monke-button monke-button-active">
              full update
            </button>
            <button onClick={() => run("leaderboard")} disabled={busy || !!running || !status.canRun} className="monke-button">
              recalculate scores
            </button>
            <button onClick={load} className="monke-button">
              refresh
            </button>
          </div>
          {msg && <div className="mt-3"><Note tone={msg.tone}>{msg.text}</Note></div>}
        </Panel>
      ) : (
        <p className="mt-6 text-xs text-gray-500">Updates run on their own every 6 hours (Coolify cron).</p>
      )}
    </div>
  );
}

// ---- MonkeMerits weekly climbers post --------------------------------------
interface WeeklyPostData {
  settings: { enabled: boolean; channelId: string | null; weekday: number; hour: number; lastPostedAt: string | null; updatedAt: string | null; updatedBy: string | null };
  channels: { id: string; name: string; category: string | null }[];
  preview: { username: string | null; rank: number; rankChange7d: number; scoreChange7d: number; rankChangeSince: string }[];
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function WeeklyPostPanel() {
  const [data, setData] = useState<WeeklyPostData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ enabled: boolean; channelId: string; weekday: number; hour: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const load = useCallback(() => {
    api<WeeklyPostData>("/api/admin/weekly-post")
      .then((d) => {
        setData(d);
        setForm({ enabled: d.settings.enabled, channelId: d.settings.channelId ?? "", weekday: d.settings.weekday, hour: d.settings.hour });
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  if (error) return <Note tone="bad">{error}</Note>;
  if (!data || !form) return <p className="text-xs">loading…</p>;

  const s = data.settings;
  const dirty = form.enabled !== s.enabled || form.channelId !== (s.channelId ?? "") || form.weekday !== s.weekday || form.hour !== s.hour;

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api("/api/admin/weekly-post", { method: "PUT", body: JSON.stringify({ ...form, channelId: form.channelId || null }) });
      setMsg({ tone: "ok", text: form.enabled ? `Saved. It posts every ${WEEKDAYS[form.weekday]} at ${String(form.hour).padStart(2, "0")}:00 UK time.` : "Saved. The weekly post is off." });
      load();
    } catch (e: any) {
      setMsg({ tone: "bad", text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const byCategory = data.channels.reduce<Record<string, WeeklyPostData["channels"]>>((acc, c) => {
    (acc[c.category ?? "no category"] ??= []).push(c);
    return acc;
  }, {});
  const days = (since: string) => Math.max(1, Math.round((Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(since)) / 86400_000));

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Panel title="weekly climbers post">
        <p className="mb-4 text-xxs leading-relaxed text-gray-300">
          Once a week MechaMonke posts the 10 holders who climbed the most places on the MonkeMerits leaderboard. Only rank movement: no sales or volume. Nothing is
          posted in a week where nobody climbed.
        </p>
        <div className="space-y-4">
          <label className="block">
            <span className="mb-1 block text-xxs text-gray-400">channel</span>
            <select value={form.channelId} onChange={(e) => setForm({ ...form, channelId: e.target.value })} className="w-full">
              <option value="">pick a channel…</option>
              {Object.entries(byCategory).map(([cat, chans]) => (
                <optgroup key={cat} label={cat}>
                  {chans.map((c) => (
                    <option key={c.id} value={c.id}>#{c.name}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-3">
            <label className="block">
              <span className="mb-1 block text-xxs text-gray-400">day</span>
              <select value={form.weekday} onChange={(e) => setForm({ ...form, weekday: Number(e.target.value) })} className="w-40">
                {WEEKDAYS.map((d, i) => (
                  <option key={d} value={i}>{d}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xxs text-gray-400">time (uk)</span>
              <select value={form.hour} onChange={(e) => setForm({ ...form, hour: Number(e.target.value) })} className="w-28">
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
                ))}
              </select>
            </label>
          </div>
          <div className="max-w-xs">
            <Toggle label="post every week" checked={form.enabled} onChange={(v) => setForm({ ...form, enabled: v })} />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button onClick={save} disabled={busy || !dirty} className="monke-button monke-button-active">
              save
            </button>
            <span className="text-xxs text-gray-500">
              {s.lastPostedAt ? `last posted ${ago(s.lastPostedAt)}` : "not posted yet"}
              {s.updatedBy ? ` · saved by ${s.updatedBy}` : ""}
            </span>
          </div>
          {msg && <Note tone={msg.tone}>{msg.text}</Note>}
        </div>
      </Panel>

      <Panel title="preview (if it posted now)">
        {data.preview.length === 0 ? (
          <p className="text-xxs leading-relaxed text-gray-400">
            Nobody has climbed yet. Rank history started on 29 nov 2026, so climbers appear after the next update.
          </p>
        ) : (
          <div className="border-l-4 border-monke-green bg-monke-card p-4">
            <div className="mb-3 text-xs font-bold">This week&apos;s biggest MonkeMerits climbers</div>
            <ol className="space-y-1.5 text-xxs">
              {data.preview.map((u, i) => (
                <li key={i}>
                  {i + 1}. <b>{u.username ?? "no name"}</b> · <span className="text-monke-green">▲{u.rankChange7d}</span>
                  {days(u.rankChangeSince) >= 7 ? " this week" : ` in ${days(u.rankChangeSince)} days`} · now #{u.rank} (+{u.scoreChange7d} merits)
                </li>
              ))}
            </ol>
            <p className="mt-3 text-xxs text-gray-400">See where you stand with /merits.</p>
          </div>
        )}
      </Panel>
    </div>
  );
}
