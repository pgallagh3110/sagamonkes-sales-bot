import Head from "next/head";
import Image from "next/image";
import Link from "next/link";
import { Sora } from "next/font/google";
import { useRouter } from "next/router";
import { signIn, signOut, useSession } from "next-auth/react";
import { Fragment, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { API_BASE, COMMON_ERRORS, ENDPOINTS, Endpoint, MONKE_SHAPE, RATE_HEADERS, USER_SHAPE } from "../../utils/apiDocs";
import {
  MonkeSignalAdminPanel,
  MonkeSignalView,
} from "../components/admin/MonkeSignalPanels";
import { CommunityApprovals } from "../components/admin/CommunityApprovals";
import { StrategyGrowth } from "../components/admin/StrategyGrowth";
import { CrmAudiences, CrmInbox } from "../components/admin/CrmPanels";
import { listedTraitValue } from "../../utils/traits";
import { seasonState, todayLocal, type SeasonState } from "../../utils/danceSeason";
import { ControlScroll } from "../components/admin/ControlChrome";
import MeritsStatsPanel from "../components/admin/MeritsStatsPanel";
import { JobPill, JobProgress, JOB_NAMES, startError, type RunningJob } from "../components/admin/MeritsJob";
import { CATEGORIES, ICON_NAMES, PixelIcon, categoryOf, categoryTitle, iconOf } from "../components/admin/meritCategories";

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

type Tab = "overview" | "dance" | "health" | "pings" | "settings" | "updates" | "points" | "community" | "keys" | "docs" | "weekly" | "alerts" | MonkeSignalView | "signal-community" | "growth" | "audiences" | "inbox";

// The side menu: one section per app. A new page is one more line here.
const SECTIONS: { title: string | null; tabs: { id: Tab; label: string }[] }[] = [
  { title: null, tabs: [{ id: "overview", label: "overview" }] },
  { title: "sales bot", tabs: [{ id: "health", label: "health" }, { id: "pings", label: "trait pings" }, { id: "settings", label: "settings" }] },
  { title: "monkemerits", tabs: [{ id: "updates", label: "updates" }, { id: "points", label: "points" }, { id: "community", label: "community" }, { id: "keys", label: "api keys" }, { id: "docs", label: "api docs" }] },
  { title: "monkedance", tabs: [{ id: "dance", label: "dance" }] },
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
    <section className={`control-panel ${className}`}>
      {title && <h3 className="control-panel__title">{title}</h3>}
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
              <JobPill />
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
  const titledInside = tab === "health" || tab === "pings" || tab === "updates" || tab === "points" || tab === "community" || tab === "dance" || tab === "overview" || (tab.startsWith("signal-") && tab !== "signal-community");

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
      {tab === "points" && <MeritsPointsPanel title={title} />}
      {tab === "community" && <MeritsStatsPanel pin={(children) => <PagePin title={title} lede="the holder community on merits, from the summary saved after every update: the same numbers as the website's /stats and mecha monke.">{children}</PagePin>} />}
      {tab === "dance" && <DancePanel title={title} />}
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
        <div className="fixed inset-x-0 bottom-10 z-50 border-t border-monke-green/40 bg-monke-bg">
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
              <span className="control-folder__meta">
                {!expanded && <span>{section.tabs.length}</span>}
                <span className="control-folder__chevron" aria-hidden>›</span>
              </span>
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
    <div className="control-stat">
      <div className="control-stat__label">{label}</div>
      <div className={`control-stat__value ${color}`}>{value}</div>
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
    <div className="grid max-w-5xl items-start gap-4 lg:grid-cols-2">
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

// pending: on, but not in effect yet (amber instead of green)
function Toggle({ label, checked, onChange, pending = false, status }: { label: string; checked: boolean; onChange: (v: boolean) => void; pending?: boolean; status?: string }) {
  const onLook = pending ? "border-amber-300 bg-amber-300" : "border-monke-green bg-monke-green";
  return (
    <label className="flex cursor-pointer items-center gap-3 py-2">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-10 shrink-0 border transition ${checked ? onLook : "border-gray-500 bg-transparent"}`}
      >
        <span className={`absolute top-[3px] h-3 w-3 transition-all ${checked ? "left-[23px] bg-black" : "left-[3px] bg-gray-300"}`} />
      </button>
      <span className="text-xs">{label}</span>
      <span className={`text-xxs ${checked ? (pending ? "text-amber-300" : "text-monke-green") : "text-gray-500"}`}>{status ?? (checked ? "on" : "off")}</span>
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
    <ControlScroll>
      <table className="w-full border-collapse text-left text-xxs">
        <thead>
          <tr>
            {["name", "key", "can use", "limit", "last used", "made", ""].map((h) => (
              <th key={h} className="p-2">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => (
            <tr key={k.prefix}>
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
    </ControlScroll>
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
          <li>Scores update every 6 hours, so cache responses and check <code className="text-xs">/status</code> to know when to refresh.</li>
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
    <ControlScroll>
      <table className="w-full border-collapse text-left text-xxs">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} className="p-2">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className={`p-2 ${j === 0 ? "whitespace-nowrap" : ""}`}>
                  {j === 0 ? <code className="text-xs">{c}</code> : c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </ControlScroll>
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

      <button onClick={() => goTo("alerts")} className="mt-4 text-left text-xxs text-gray-400 hover:text-monke-green">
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
  running: RunningJob | null;
  last: { job: string; startedAt: string; finishedAt: string; ok: boolean; failed: string[]; error: string | null } | null;
  scoresUpdatedAt: string | null;
  totals: { records: number; holders: number; discordLinked: number; discordVerified: number; topScore: number; topUser: string | null; seekers: number; seekersLinked: number };
  lastFullCheck: { startedAt: string; finishedAt: string } | null;
  syncs: { waiting: number; lastWeek: number };
  canRun: boolean;
}

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const minutes = (a: string, b: string) => `${Math.max(1, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60_000))} min`;

function MeritsUpdatesPanel({ title }: { title: string }) {
  const [status, setStatus] = useState<MeritsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [reachable, setReachable] = useState(true);
  const seen = useRef(false);

  // Once the page has shown a status, a failed reload only marks it
  // unreachable (the server may be down) rather than replacing the page
  const load = useCallback(() => {
    api<MeritsStatus>("/api/admin/merits")
      .then((s) => {
        seen.current = true;
        setReachable(true);
        setStatus(s);
      })
      .catch((e) => (seen.current ? setReachable(false) : setError(e.message)));
  }, []);
  useEffect(load, [load]);
  // Follow a running update
  const isRunning = !!status?.running;
  useEffect(() => {
    if (!isRunning) return;
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [isRunning, load]);

  const run = async (job: "all" | "leaderboard" | "full-check" | "seeker-snapshot") => {
    const what = {
      all: "a full update (10–30 minutes: every collection, then scores)",
      leaderboard: "a score recalculation (a few minutes, from the data already collected)",
      "full-check": "a full check: a full update that asks Matrica about every Seeker wallet, so everything is up to date as of now (1–2 hours; do it before an airdrop)",
      "seeker-snapshot": "a seeker snapshot: rebuilds the Seeker list from the blockchain, every activated Seeker and its wallet, then rescores (30–60 minutes; rarely needed)",
    }[job];
    if (!window.confirm(`Start ${what}?`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/admin/merits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job }) });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(startError(r.status, body.error ?? `Request failed (${r.status})`));
      setMsg({ tone: "ok", text: `${JOB_NAMES[job]} started.` });
      setTimeout(load, 2000);
    } catch (e: any) {
      setMsg({ tone: "bad", text: e.message === "Failed to fetch" ? startError(504, e.message) : e.message });
      load();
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
        <div className="control-stats cols-4">
          <Stat label="scores updated" value={ago(status.scoresUpdatedAt)} tone={fresh ? "ok" : "bad"} detail="updates run every 6 hours" />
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
          <Stat
            label="full check"
            value={status.lastFullCheck ? `as of ${when(status.lastFullCheck.startedAt)}` : "not run yet"}
            detail={`${totals.seekersLinked.toLocaleString()} of ${totals.seekers.toLocaleString()} seekers on matrica`}
          />
        </div>
        <div className="control-stats cols-4 mt-3">
          <Stat label="holders" value={totals.holders.toLocaleString()} detail={`${totals.records.toLocaleString()} records · ${status.syncs.lastWeek} synced this week, ${status.syncs.waiting} waiting`} />
          <Stat label="top score" value={totals.topScore.toLocaleString()} detail={totals.topUser ?? undefined} />
          <Stat label="discord linked" value={totals.discordLinked.toLocaleString()} detail="can use /merits" />
          <Stat label="links verified" value={totals.discordVerified.toLocaleString()} detail="linked since the login fix" />
        </div>
        {running && <JobProgress running={running} reachable={reachable} />}
        {!running && !reachable && (
          <div className="mt-3">
            <Note tone="warn">Can&apos;t reach the status right now: the server or its database may be down. Check Coolify.</Note>
          </div>
        )}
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
            Before an airdrop, run a <b>full check</b>: it also asks Matrica about every Seeker wallet, so the lists are complete as of when it starts.
          </p>
          <div className="flex flex-wrap gap-3">
            <button onClick={() => run("all")} disabled={busy || !!running || !status.canRun} className="monke-button monke-button-active">
              full update
            </button>
            <button onClick={() => run("leaderboard")} disabled={busy || !!running || !status.canRun} className="monke-button">
              recalculate scores
            </button>
            <button onClick={() => run("full-check")} disabled={busy || !!running || !status.canRun} className="monke-button" title="Asks Matrica about every Seeker wallet: before an airdrop">
              full check
            </button>
            <button onClick={() => run("seeker-snapshot")} disabled={busy || !!running || !status.canRun} className="monke-button" title="Rebuilds the Seeker list from the blockchain: every activated Seeker">
              seeker snapshot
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

// ---- MonkeMerits points table ----------------------------------------------
interface MeritRule {
  id: string;
  kind: string;
  // A category (collector, saga_family, bounce, signal, community), or one of
  // the groups used before them (holder, trifecta, general)
  group: string;
  icon?: string;
  label: string;
  description: string;
  points: number;
  enabled: boolean;
  order: number;
  trait?: string;
  needs?: number;
  collection?: string;
  metric?: string;
}
interface RulesVersion { version: number; rules: MeritRule[]; updatedAt: string | null; updatedBy: string | null; note: string; replacedAt: string | null; replacedBy: string | null }
interface PointsData { table: RulesVersion | null; history: RulesVersion[]; canPublish: boolean }
interface PreviewMove { name: string | null; from: number; to: number; rankFrom: number; rankTo: number }
interface RuleChange { id: string; label: string; added?: boolean; removed?: boolean; fields?: { field: string; from: unknown; to: unknown }[] }
interface PointsPreview {
  baseVersion: number;
  holders: number;
  changes: RuleChange[];
  scores: { up: number; down: number; same: number };
  total: { before: number; after: number };
  biggest: PreviewMove[];
  top: PreviewMove[];
  byRule: { id: string; label: string; before: { holders: number; points: number }; after: { holders: number; points: number } }[];
}

// Kept in step with monkemerits-back update/rules.js (it refuses anything else)
const RULE_TRAITS = ["Head", "Fur", "Clothing", "Mouth", "Eyes", "Wave", "Background"];
// Signal merits: what MonkeSignal counts for a linked X account, and the most "needs" can be
const SIGNAL_METRICS: Record<string, { text: string; max: number }> = {
  posts30d: { text: "eligible x posts in 30 days", max: 100 },
  originals30d: { text: "original x posts in 30 days", max: 100 },
  activeWeeks: { text: "of the last 4 weeks with an x post", max: 4 },
};
// Bounce gameplay merits: what the Bounce API counts per member (games of 30s or more)
const PLAY_METRICS: Record<string, { text: string; max: number }> = {
  games30d: { text: "bounce games in 30 days", max: 100 },
  activeWeeks: { text: "of the last 4 weeks with a bounce game", max: 4 },
};
type AddKind = "trait_set" | "holds" | "signal" | "bounce_play";
const METRICS_FOR: Record<string, Record<string, { text: string; max: number }>> = { signal: SIGNAL_METRICS, bounce_play: PLAY_METRICS };
const RULE_COLLECTIONS: Record<string, string> = {
  genesis: "saga genesis (activated saga)",
  squatchs: "solsquatch",
  datcats: "datcat",
  seeker_phones: "seeker genesis (activated seeker)",
  bounce_merit_1: "bounce merit i nft",
  bounce_merit_2: "bounce merit ii nft",
  bounce_merit_3: "bounce merit iii nft",
  // Bounce characters and worlds owned now (Studio's custom Monkes are separate)
  bounce_characters: "bounce character",
  bounce_worlds: "bounce world",
  // Custom Monkes made in Bounce Studio ("Sprite Type: Custom")
  bounce_studio: "bounce studio monke",
};

function ruleCounts(r: MeritRule): string {
  switch (r.kind) {
    case "per_unlisted_monke": return "each unlisted monke";
    case "all_unlisted": return "every monke unlisted";
    case "trait_set": return `every ${String(r.trait).toLowerCase()} value among unlisted monkes`;
    case "holds": return `holds a ${RULE_COLLECTIONS[r.collection ?? ""] ?? r.collection}`;
    case "trifecta": return "unlisted monke + solsquatch + datcat";
    case "discord_role": return "discord holder role";
    case "signal": return SIGNAL_METRICS[r.metric ?? ""]?.text ?? `signal: ${r.metric}`;
    case "bounce_play": return PLAY_METRICS[r.metric ?? ""]?.text ?? `bounce: ${r.metric}`;
    default: return r.kind;
  }
}

// What changed between two tables, in words ("all furs: points 125 → 150")
function describeChanges(from: MeritRule[], to: MeritRule[]): string[] {
  const before = new Map(from.map((r) => [r.id, r]));
  const out: string[] = [];
  for (const r of to) {
    const old = before.get(r.id);
    if (!old) { out.push(`${r.label}: added (${r.points} merits)`); continue; }
    const bits: string[] = [];
    if (old.points !== r.points) bits.push(`points ${old.points} → ${r.points}`);
    if (old.enabled !== r.enabled) bits.push(r.enabled ? "turned on" : "turned off");
    if ((old.needs ?? null) !== (r.needs ?? null)) bits.push(`needs ${old.needs} → ${r.needs}`);
    if (old.label !== r.label) bits.push(`renamed from "${old.label}"`);
    if (old.description !== r.description) bits.push("description changed");
    if (categoryOf(old) !== categoryOf(r)) bits.push(`moved to ${categoryTitle(categoryOf(r))}`);
    if ((old.icon ?? null) !== (r.icon ?? null)) bits.push("icon changed");
    if (old.order !== r.order) bits.push("reordered");
    if (bits.length) out.push(`${r.label}: ${bits.join(", ")}`);
  }
  const ids = new Set(to.map((r) => r.id));
  for (const r of from) if (!ids.has(r.id)) out.push(`${r.label}: removed`);
  return out;
}

const copyRules = (rules: MeritRule[]) => [...rules].sort((a, b) => a.order - b.order).map((r) => ({ ...r }));
const n = (x: number) => x.toLocaleString();

function MeritsPointsPanel({ title }: { title: string }) {
  const [data, setData] = useState<PointsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<MeritRule[]>([]);
  const [wording, setWording] = useState<string | null>(null); // rule id whose wording is open
  const [preview, setPreview] = useState<{ key: string; result: PointsPreview } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"preview" | "publish" | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad" | "warn"; text: string } | null>(null);
  const [adding, setAdding] = useState<{ kind: AddKind; metric: string; trait: string; needs: number; collection: string; label: string; description: string; points: number; group: string }>({
    kind: "trait_set", metric: "posts30d", trait: "Background", needs: 1, collection: "seeker_phones", label: "", description: "", points: 50, group: "collector",
  });

  const load = useCallback(() => {
    api<PointsData>("/api/admin/merits-points")
      .then((d) => {
        setData(d);
        setDraft(d.table ? copyRules(d.table.rules) : []);
        setPreview(null);
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  if (error) return <><PagePin title={title} /><Note tone="bad">{error}</Note></>;
  if (!data) return <><PagePin title={title} /><p className="text-xs">loading…</p></>;
  const table = data.table;
  if (!table) {
    return (
      <>
        <PagePin title={title} />
        <Note tone="warn">The points table doesn&apos;t exist yet: the next merits update creates it with the points in use now. Check back after that.</Note>
      </>
    );
  }

  const live = copyRules(table.rules);
  const draftKey = JSON.stringify(draft);
  const edits = describeChanges(live, draft);
  const previewed = preview?.key === draftKey ? preview.result : null;
  const set = (id: string, change: Partial<MeritRule>) => setDraft((rules) => rules.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const num = (v: string) => (v.trim() === "" ? NaN : Number(v));

  const runPreview = async () => {
    setBusy("preview");
    setMsg(null);
    try {
      const result = await api<PointsPreview>("/api/admin/merits-points", { method: "POST", body: JSON.stringify({ action: "preview", rules: draft }) });
      setPreview({ key: draftKey, result });
    } catch (e: any) {
      setMsg({ tone: "bad", text: e.message });
    } finally {
      setBusy(null);
    }
  };

  const publish = async () => {
    if (!previewed) return;
    if (!window.confirm(`Publish these points as version ${table.version + 1}? ${n(previewed.scores.up)} holders go up and ${n(previewed.scores.down)} go down, straight away.`)) return;
    setBusy("publish");
    setMsg(null);
    try {
      const r = await api<{ version: number; unchanged?: boolean; rescore?: string }>("/api/admin/merits-points", {
        method: "POST",
        body: JSON.stringify({ action: "publish", rules: draft, baseVersion: table.version, note }),
      });
      setMsg(
        r.unchanged
          ? { tone: "warn", text: "Nothing to publish: that's the table already in force." }
          : r.rescore === "started"
            ? { tone: "ok", text: `Version ${r.version} published. Scores are being recalculated now (a few minutes; see updates).` }
            : { tone: "ok", text: `Version ${r.version} published. An update is running, so the new points apply when it finishes or at the next update.` },
      );
      setNote("");
      load();
    } catch (e: any) {
      setMsg({ tone: "bad", text: e.message });
    } finally {
      setBusy(null);
    }
  };

  const addRule = () => {
    const a = adding;
    const base = a.kind === "trait_set" ? `${a.trait.toLowerCase()}_set` : a.kind === "signal" ? `signal_${a.metric.toLowerCase()}` : a.kind === "bounce_play" ? `bounce_${a.metric.toLowerCase()}` : `holds_${a.collection}`;
    let id = base;
    for (let i = 2; draft.some((r) => r.id === id); i++) id = `${base}_${i}`;
    const rule: MeritRule = {
      id, kind: a.kind, group: a.group, label: a.label.trim(), description: a.description.trim(), points: a.points, enabled: true,
      order: Math.max(0, ...draft.map((r) => r.order)) + 1,
      ...(a.kind === "trait_set" ? { trait: a.trait, needs: a.needs } : a.kind === "signal" || a.kind === "bounce_play" ? { metric: a.metric, needs: a.needs } : { collection: a.collection }),
    };
    setDraft((rules) => [...rules, rule]);
    setAdding({ ...a, label: "", description: "" });
  };

  const versions = [table, ...data.history.filter((h) => h.version !== table.version)];

  return (
    <div>
      <PagePin title={title}>
        <div className="control-stats cols-3">
          <Stat label="points table" value={`version ${table.version}`} detail={`${live.filter((r) => r.enabled).length} of ${live.length} merits on`} />
          <Stat label="last changed" value={ago(table.updatedAt)} detail={table.updatedBy ? `by ${table.updatedBy}` : undefined} />
          <Stat label="your edits" value={edits.length ? `${edits.length} change${edits.length > 1 ? "s" : ""}` : "none"} tone={edits.length ? "warn" : undefined} detail={edits.length ? (previewed ? "previewed" : "preview to publish") : "edit below"} />
        </div>
      </PagePin>

      <Panel title="merits" className="mt-6">
        <ControlScroll tall>
        <table className="w-full min-w-[820px] border-collapse text-left text-xxs">
          <thead>
            <tr className="text-gray-400">
              <th className="py-1 pr-2 font-normal">merit</th>
              <th className="py-1 pr-2 font-normal">counts for</th>
              <th className="w-24 py-1 pr-2 font-normal">points</th>
              <th className="w-10 py-1 pr-2 font-normal">on</th>
              <th className="w-24 py-1 font-normal"></th>
            </tr>
          </thead>
          <tbody>
            {CATEGORIES.map((cat) => {
              const rows = draft.filter((r) => categoryOf(r) === cat.key);
              if (!rows.length) return null;
              return (
                <Fragment key={cat.key}>
                  <tr>
                    <td colSpan={5} className="pb-1 pt-3" style={{ color: cat.colour }}>
                      <span className="inline-flex items-center gap-2"><PixelIcon name={cat.icon} size={16} /> {cat.title}</span>
                      <span className="ml-2 text-gray-500">{rows.filter((r) => r.enabled).length} on</span>
                    </td>
                  </tr>
            {rows.map((r) => {
              const old = live.find((x) => x.id === r.id);
              const changed = !old || JSON.stringify(old) !== JSON.stringify(r);
              return (
                <Fragment key={r.id}>
                  <tr className={`border-t border-gray-700 ${changed ? "text-amber-300" : ""} ${r.enabled ? "" : "opacity-60"}`}>
                    <td className="py-1 pr-2">
                      <span className="flex items-center gap-2">
                        <span style={{ color: cat.colour }}><PixelIcon name={iconOf(r)} /></span>
                        <input type="text" value={r.label} onChange={(e) => set(r.id, { label: e.target.value })} className="w-full" maxLength={60} />
                      </span>
                    </td>
                    <td className="py-1 pr-2">
                      {ruleCounts(r)}
                      {(r.kind === "trait_set" || r.kind === "signal" || r.kind === "bounce_play") && (
                        <span className="ml-2 inline-flex items-center gap-2 whitespace-nowrap text-gray-400">needs <input type="number" min={1} max={METRICS_FOR[r.kind]?.[r.metric ?? ""]?.max ?? 100} value={Number.isNaN(r.needs) ? "" : r.needs} onChange={(e) => set(r.id, { needs: num(e.target.value) })} className="w-16" aria-label={`${r.label} needs`} /></span>
                      )}
                      {r.kind === "per_unlisted_monke" && " (points each)"}
                    </td>
                    <td className="py-1 pr-2">
                      <input type="number" min={0} max={100000} value={Number.isNaN(r.points) ? "" : r.points} onChange={(e) => set(r.id, { points: num(e.target.value) })} className="w-20" />
                    </td>
                    <td className="py-1 pr-2">
                      <input type="checkbox" checked={r.enabled} onChange={(e) => set(r.id, { enabled: e.target.checked })} aria-label={`${r.label} on`} />
                    </td>
                    <td className="whitespace-nowrap py-1 text-right">
                      <button type="button" onClick={() => setWording(wording === r.id ? null : r.id)} className="control-row-action" aria-expanded={wording === r.id}>wording</button>
                      <button
                        type="button"
                        onClick={() => {
                          // A published merit: removed from the table (earlier versions keep it in the history)
                          if (old && !window.confirm(`Remove "${r.label}"? Holders lose its points when you publish. It stays in the history.`)) return;
                          setDraft((rules) => rules.filter((x) => x.id !== r.id));
                        }}
                        className="control-row-action control-row-action--danger ml-2"
                      >
                        remove
                      </button>
                    </td>
                  </tr>
                  {wording === r.id && (
                    <tr>
                      <td colSpan={5} className="pb-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <input type="text" value={r.description} onChange={(e) => set(r.id, { description: e.target.value })} className="min-w-[20rem] flex-1" maxLength={300} placeholder="shown on the website's help" />
                          <select value={categoryOf(r)} onChange={(e) => set(r.id, { group: e.target.value })} title="category on the website">
                            {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.title}</option>)}
                          </select>
                          <select value={iconOf(r)} onChange={(e) => set(r.id, { icon: e.target.value })} title="icon on the website">
                            {ICON_NAMES.map((i) => <option key={i} value={i}>{i}</option>)}
                          </select>
                          <input type="number" value={r.order} onChange={(e) => set(r.id, { order: num(e.target.value) })} className="w-16" title="order on the website" />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        </ControlScroll>

        <details className="mt-3 text-xxs">
          <summary className="cursor-pointer text-gray-400">add a merit (trait set, holding a collection, signal activity or bounce games)</summary>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select value={adding.kind} onChange={(e) => {
              const kind = e.target.value as AddKind;
              const metrics = METRICS_FOR[kind];
              setAdding({ ...adding, kind, ...(kind === "signal" ? { group: "signal" } : kind === "bounce_play" ? { group: "bounce" } : {}), ...(metrics && !(adding.metric in metrics) ? { metric: Object.keys(metrics)[0] } : {}) });
            }}>
              <option value="trait_set">every value of a trait</option>
              <option value="holds">holds a collection</option>
              <option value="signal">signal activity on x</option>
              <option value="bounce_play">playing bounce</option>
            </select>
            {adding.kind === "signal" || adding.kind === "bounce_play" ? (
              <>
                <span>needs</span>
                <input type="number" min={1} max={METRICS_FOR[adding.kind][adding.metric]?.max ?? 100} value={adding.needs} onChange={(e) => setAdding({ ...adding, needs: num(e.target.value) })} className="w-14" />
                <select value={adding.metric} onChange={(e) => setAdding({ ...adding, metric: e.target.value })}>
                  {Object.entries(METRICS_FOR[adding.kind]).map(([k, v]) => <option key={k} value={k}>{v.text}</option>)}
                </select>
              </>
            ) : adding.kind === "trait_set" ? (
              <>
                <select value={adding.trait} onChange={(e) => setAdding({ ...adding, trait: e.target.value })}>
                  {RULE_TRAITS.map((t) => <option key={t} value={t}>{t.toLowerCase()}</option>)}
                </select>
                <span>needs</span>
                <input type="number" min={1} value={adding.needs} onChange={(e) => setAdding({ ...adding, needs: num(e.target.value) })} className="w-14" />
              </>
            ) : (
              <select value={adding.collection} onChange={(e) => setAdding({ ...adding, collection: e.target.value })}>
                {Object.entries(RULE_COLLECTIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            )}
            <input type="text" value={adding.label} onChange={(e) => setAdding({ ...adding, label: e.target.value })} placeholder="label, e.g. all backgrounds" maxLength={60} />
            <input type="text" value={adding.description} onChange={(e) => setAdding({ ...adding, description: e.target.value })} placeholder="description for the website" className="min-w-[16rem] flex-1" maxLength={300} />
            <input type="number" min={0} value={adding.points} onChange={(e) => setAdding({ ...adding, points: num(e.target.value) })} className="w-20" />
            <select value={adding.group} onChange={(e) => setAdding({ ...adding, group: e.target.value })} title="category">
              {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.title}</option>)}
            </select>
            <button type="button" onClick={addRule} disabled={!adding.label.trim() || !adding.description.trim()} className="monke-button">add</button>
          </div>
        </details>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button onClick={runPreview} disabled={!!busy || !edits.length || !data.canPublish} className="monke-button monke-button-active">
            {busy === "preview" ? "previewing…" : "preview"}
          </button>
          <button onClick={() => { setDraft(live); setPreview(null); setMsg(null); }} disabled={!!busy || !edits.length} className="monke-button">
            undo edits
          </button>
          {!data.canPublish && <span className="text-xxs text-gray-500">Set MERITS_BACK_URL and MERITS_UPDATE_SECRET to preview and publish.</span>}
        </div>
        {msg && <div className="mt-3"><Note tone={msg.tone}>{msg.text}</Note></div>}
      </Panel>

      {previewed && (
        <Panel title={`preview: version ${table.version} → ${table.version + 1}`} className="mt-6">
          <Note tone="info">{previewed.changes.length ? describeChanges(live, draft).join(" · ") : "No changes."}</Note>
          <div className="control-stats cols-4 mt-3">
            <Stat label="go up" value={n(previewed.scores.up)} tone={previewed.scores.up ? "ok" : undefined} />
            <Stat label="go down" value={n(previewed.scores.down)} tone={previewed.scores.down ? "bad" : undefined} />
            <Stat label="unchanged" value={n(previewed.scores.same)} detail={`of ${n(previewed.holders)} holders`} />
            <Stat label="all merits" value={n(previewed.total.after)} detail={`was ${n(previewed.total.before)}`} />
          </div>
          {previewed.byRule.some((r) => r.before.points !== r.after.points || r.before.holders !== r.after.holders) && (
            <p className="mt-3 text-xxs leading-relaxed text-gray-300">
              {previewed.byRule
                .filter((r) => r.before.points !== r.after.points || r.before.holders !== r.after.holders)
                .map((r) => `${r.label}: ${n(r.after.holders)} holders, ${n(r.before.points)} → ${n(r.after.points)} merits`)
                .join(" · ")}
            </p>
          )}
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            {[
              { heading: "biggest moves", rows: previewed.biggest },
              { heading: "top 10 after", rows: previewed.top },
            ].map(({ heading, rows }) => (
              <div key={heading}>
                <div className="mb-1 text-xxs lowercase text-gray-400">{heading}</div>
                {rows.length === 0 ? (
                  <p className="text-xxs text-gray-500">nobody moves</p>
                ) : (
                  <table className="w-full table-fixed border-collapse text-left text-xxs">
                    <tbody>
                      {rows.map((m, i) => (
                        <tr key={i} className="border-t border-gray-700">
                          <td className="truncate py-1 pr-2" title={m.name ?? undefined}>{m.name ?? "unknown"}</td>
                          <td className="w-28 whitespace-nowrap py-1 pr-2 text-right">{n(m.from)} → {n(m.to)}</td>
                          <td className={`w-24 whitespace-nowrap py-1 text-right ${m.rankTo < m.rankFrom ? "text-monke-green" : m.rankTo > m.rankFrom ? "text-red-400" : "text-gray-500"}`}>
                            #{n(m.rankFrom)} → #{n(m.rankTo)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="why (kept in the history)" maxLength={300} className="min-w-[16rem] flex-1" />
            <button onClick={publish} disabled={!!busy || !previewed.changes.length} className="monke-button monke-button-active">
              {busy === "publish" ? "publishing…" : `publish version ${table.version + 1}`}
            </button>
          </div>
        </Panel>
      )}

      <details className="mt-6 text-xxs">
        <summary className="cursor-pointer text-gray-400">history ({versions.length} version{versions.length > 1 ? "s" : ""})</summary>
        <ControlScroll className="mt-2">
        <table className="w-full border-collapse text-left">
          <tbody>
            {versions.map((v) => {
              const prev = versions.find((x) => x.version === v.version - 1);
              const changes = prev ? describeChanges(copyRules(prev.rules), copyRules(v.rules)) : [];
              return (
                <tr key={v.version} className="border-t border-gray-700 align-top">
                  <td className="w-12 py-1 pr-2 font-bold">v{v.version}</td>
                  <td className="w-40 py-1 pr-2 text-gray-400">{v.updatedAt ? when(v.updatedAt) : ""}{v.updatedBy ? ` · ${v.updatedBy}` : ""}</td>
                  <td className="py-1 pr-2">
                    {changes.length ? changes.join(" · ") : v.version === 1 ? "the points in use before the table" : prev ? "no changes" : ""}
                    {v.note ? <span className="text-gray-400"> · “{v.note}”</span> : null}
                  </td>
                  <td className="w-32 whitespace-nowrap py-1 text-right">
                    {v.version !== table.version && (
                      <button type="button" onClick={() => { setDraft(copyRules(v.rules).map((r) => ({ ...r }))); setPreview(null); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="text-gray-400 underline">
                        load into editor
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </ControlScroll>
      </details>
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

// ---- MonkeDance ------------------------------------------------------------
type DanceKind = "moves" | "eyes" | "mouths" | "wear" | "backgrounds" | "phrases";
const DANCE_KINDS: DanceKind[] = ["moves", "eyes", "mouths", "wear", "backgrounds", "phrases"];
type DanceSeason = { on: boolean; from: string; to: string };
interface DanceForm {
  seasons: Record<string, DanceSeason>;
  hidden: Record<DanceKind, string[]>;
  ticker: string;
}
interface DanceItem {
  id: string;
  name: string;
  season: string | null;
}
interface DanceData {
  settings: {
    seasons: Record<string, { on: boolean; from: string | null; to: string | null }>;
    hidden: Partial<Record<DanceKind, string[]>>;
    ticker: string[];
    updatedAt?: string;
    updatedBy?: string;
    isDefault?: boolean;
  };
  catalog: ({ seasons: { id: string; name: string }[] } & Record<DanceKind, DanceItem[]>) | null;
  catalogError: string | null;
  site: string;
}
const toDanceForm = (s: DanceData["settings"], seasonIds: string[]): DanceForm => ({
  seasons: Object.fromEntries(
    [...new Set([...seasonIds, ...Object.keys(s.seasons)])].map((id) => {
      const c = s.seasons[id];
      return [id, { on: !!c?.on, from: c?.from ?? "", to: c?.to ?? "" }];
    }),
  ),
  hidden: Object.fromEntries(DANCE_KINDS.map((k) => [k, [...(s.hidden[k] ?? [])]])) as Record<DanceKind, string[]>,
  ticker: s.ticker.join("\n"),
});
const shortDate = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" }).toLowerCase();
const SEASON_LOOK: Record<SeasonState, string> = {
  live: "border-monke-green text-monke-green",
  scheduled: "border-amber-300 text-amber-300",
  ended: "border-gray-600 text-gray-500",
  off: "border-gray-700 text-gray-500",
};
function seasonWords(c: DanceSeason, state: SeasonState) {
  if (state === "live") return c.to ? `live until ${shortDate(c.to)}` : "live";
  if (state === "scheduled") return `starts ${shortDate(c.from)}`;
  if (state === "ended") return `ended ${shortDate(c.to)}`;
  return "off";
}

// one tick box per option. A seasonal option only appears while its season is
// on; while the season is still to start it shows amber, not green.
function ShowList({ items, hidden, states, seasonName, onToggle }: {
  items: DanceItem[];
  hidden: string[];
  states: Record<string, SeasonState>;
  seasonName: (id: string) => string;
  onToggle: (id: string, shown: boolean) => void;
}) {
  const visible = items.filter((it) => !it.season || states[it.season] === "live" || states[it.season] === "scheduled");
  if (!visible.length) return <p className="text-xxs text-gray-500">nothing here yet</p>;
  return (
    <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-3">
      {visible.map((it) => {
        const on = !hidden.includes(it.id), pending = !!it.season && states[it.season] === "scheduled";
        return (
          <label key={it.id} className="flex cursor-pointer items-center gap-2 py-1 text-xxs">
            <input type="checkbox" checked={on} onChange={(e) => onToggle(it.id, e.target.checked)} className={pending ? "checked:!border-amber-300 checked:!bg-amber-300" : ""} />
            <span className={pending ? "text-amber-300" : ""}>{it.name}</span>
            {it.season && <span className={pending ? "text-amber-300/70" : "text-gray-500"}>{seasonName(it.season).toLowerCase()}{pending ? " · not live yet" : ""}</span>}
          </label>
        );
      })}
    </div>
  );
}

function DancePanel({ title }: { title: string }) {
  const [data, setData] = useState<DanceData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<DanceForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const load = useCallback(() => {
    api<DanceData>("/api/admin/dance")
      .then((d) => {
        setData(d);
        setForm(toDanceForm(d.settings, d.catalog?.seasons.map((x) => x.id) ?? []));
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  if (error) return <Note tone="bad">{error}</Note>;
  if (!data || !form) return <p className="text-xs">loading…</p>;

  const s = data.settings, c = data.catalog;
  const seasonIds = c?.seasons.map((x) => x.id) ?? [];
  const dirty = JSON.stringify(form) !== JSON.stringify(toDanceForm(s, seasonIds));
  const tickerLines = form.ticker.split("\n").map((l) => l.trim()).filter(Boolean);
  const today = todayLocal();
  const states = Object.fromEntries(Object.entries(form.seasons).map(([id, v]) => [id, seasonState({ on: v.on, from: v.from || null, to: v.to || null }, today)]));
  const seasonName = (id: string) => c?.seasons.find((x) => x.id === id)?.name ?? id;
  const setSeason = (id: string, patch: Partial<DanceSeason>) => setForm({ ...form, seasons: { ...form.seasons, [id]: { ...form.seasons[id], ...patch } } });

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const seasons = Object.fromEntries(Object.entries(form.seasons).map(([id, v]) => [id, { on: v.on, from: v.from || null, to: v.to || null }]));
      await api("/api/admin/dance", { method: "PUT", body: JSON.stringify({ seasons, hidden: form.hidden, ticker: tickerLines }) });
      setMsg({ tone: "ok", text: "Saved. The site picks it up within a minute; scheduled seasons go live on their start date by themselves." });
      load();
    } catch (e: any) {
      setMsg({ tone: "bad", text: e.message });
    } finally {
      setBusy(false);
    }
  };
  const toggle = (kind: DanceKind, id: string, shown: boolean) => {
    const set = new Set(form.hidden[kind]);
    if (shown) set.delete(id);
    else set.add(id);
    setForm({ ...form, hidden: { ...form.hidden, [kind]: [...set] } });
  };

  return (
    <PagePin title={title} lede="what the monkedance site shows. saved here, it reaches the site within a minute; if the site can't reach this, it shows everything except seasonal items.">
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title="seasonal">
          <p className="mb-3 text-xxs leading-relaxed text-gray-300">
            Each season adds its own options while it&apos;s on and between its dates. Switch one on with future dates and it goes live by itself on the day. Leave a date
            empty for no limit.
          </p>
          {!c ? (
            <Note tone="warn">Couldn&apos;t read the seasons from {data.site} ({data.catalogError}).</Note>
          ) : (
            <div className="divide-y divide-gray-800">
              {c.seasons.map(({ id, name }) => {
                const v = form.seasons[id], state = states[id];
                const extras = DANCE_KINDS.map((k) => [k, c[k].filter((it) => it.season === id).length] as const).filter(([, n]) => n);
                return (
                  <div key={id} className="py-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-xs font-bold">{name}</span>
                      <span className={`border px-2 py-0.5 text-xxs ${SEASON_LOOK[state]}`}>{seasonWords(v, state)}</span>
                    </div>
                    <p className="mt-1 text-xxs text-gray-500">{extras.map(([k, n]) => `${n} ${n === 1 ? k.replace(/s$/, "") : k}`).join(" · ")}</p>
                    <div className="mt-2 flex flex-wrap items-end gap-3">
                      <div className="w-28">
                        <Toggle label="" checked={v.on} pending={state === "scheduled"} status={state === "scheduled" ? "pending" : state === "ended" ? "ended" : undefined} onChange={(on) => setSeason(id, { on })} />
                      </div>
                      {(["from", "to"] as const).map((k) => (
                        <label key={k} className="block">
                          <span className="mb-1 block text-xxs text-gray-400">{k}</span>
                          <input type="date" value={v[k]} onChange={(e) => setSeason(id, { [k]: e.target.value })} className="border border-gray-700 bg-monke-bg px-2 py-1" />
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        <Panel title="ticker">
          <p className="mb-3 text-xxs leading-relaxed text-gray-300">
            One line per item, plain text, at most 10 lines of 80 characters. Leave it empty for the site&apos;s own ticker (counts, gif or mp4, share on x).
          </p>
          <textarea value={form.ticker} onChange={(e) => setForm({ ...form, ticker: e.target.value })} rows={6} className="w-full border border-gray-700 bg-monke-bg p-2 text-xs" placeholder="the site's own ticker" />
          <p className="mt-1 text-xxs text-gray-500">{tickerLines.length ? `${tickerLines.length} line${tickerLines.length === 1 ? "" : "s"}` : "using the site's own ticker"}</p>
        </Panel>

        <Panel title="shown on the site" className="lg:col-span-2">
          {!c ? (
            <Note tone="warn">Couldn&apos;t read the options from {data.site} ({data.catalogError}). Seasons and the ticker can still be saved.</Note>
          ) : (
            <div className="space-y-4">
              <p className="text-xxs leading-relaxed text-gray-300">
                Untick anything the site shouldn&apos;t offer. Seasonal options appear here while their season is on: <span className="text-monke-green">green</span> when live,{" "}
                <span className="text-amber-300">amber</span> while the season is still to start.
              </p>
              {DANCE_KINDS.map((k) => (
                <div key={k}>
                  <h4 className="mb-1 text-xxs text-gray-400">{k}</h4>
                  <ShowList items={c[k]} hidden={form.hidden[k]} states={states} seasonName={seasonName} onToggle={(id, shown) => toggle(k, id, shown)} />
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button onClick={save} disabled={busy || !dirty} className="monke-button monke-button-active">save</button>
        <a href={data.site} target="_blank" rel="noopener noreferrer" className="text-xxs text-monke-green">open the site ↗</a>
        <span className="text-xxs text-gray-500">{s.isDefault ? "using defaults (nothing saved yet)" : `saved ${ago(s.updatedAt)}${s.updatedBy ? ` by ${s.updatedBy}` : ""}`}</span>
      </div>
      {msg && <div className="mt-3"><Note tone={msg.tone}>{msg.text}</Note></div>}
    </PagePin>
  );
}
