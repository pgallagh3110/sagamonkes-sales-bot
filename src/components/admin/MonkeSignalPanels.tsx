import { useCallback, useEffect, useState } from "react";
import { ControlPager, ControlScroll, ControlTip, formatWhen, useClientPage } from "./ControlChrome";
import { discoveryProblems, discoveryStreams, parseList, type DiscoveryTerms } from "./signalSearchTerms";

const JOBS_PAGE = 15;

export type MonkeSignalView =
  | "signal-overview"
  | "signal-activity"
  | "signal-settings"
  | "signal-campaigns"
  | "signal-costs";

const UNREACHABLE = "Can't reach MonkeSignal.";

async function signalApi<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/admin/monkesignal/${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
  } catch {
    throw new Error(UNREACHABLE);
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || typeof body !== "object") {
    const message = body && typeof body === "object" && "error" in body && typeof body.error === "string"
      ? body.error
      : UNREACHABLE;
    throw new Error(message);
  }
  return body as T;
}

function Box({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="control-panel">
      <h3 className="control-panel__title">{title}</h3>
      {children}
    </section>
  );
}

function Message({
  tone,
  children,
}: {
  tone: "ok" | "warn" | "bad";
  children: React.ReactNode;
}) {
  const colors = {
    ok: "border-monke-green text-monke-green",
    warn: "border-amber-300 text-amber-300",
    bad: "border-red-400 text-red-400",
  };
  return <div className={`border-2 p-3 text-xxs ${colors[tone]}`}>{children}</div>;
}

export function MonkeSignalAdminPanel({ view, title }: { view: MonkeSignalView; title: string }) {
  if (view === "signal-overview") return <SignalOverview title={title} />;
  return (
    <>
      <div className="control-pin"><h2>{title}</h2></div>
      {view === "signal-activity" && <SignalActivity />}
      {view === "signal-settings" && <SignalSettings />}
      {view === "signal-campaigns" && <SignalCampaigns />}
      {view === "signal-costs" && <SignalCostsJobs />}
    </>
  );
}

interface Status {
  enabled: boolean;
  emergencyPaused: boolean;
  budgetBlocked: boolean;
  lastSuccessfulRun: string | null;
  coveragePartial: boolean;
  queues: { pending: number; failed: number };
  eligibleEvents: number;
  usage: { todayMicroUsd: number; monthMicroUsd: number };
  asOf: string;
}

function SignalOverview({ title }: { title: string }) {
  const [data, setData] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("Manual Monke Control safety action");
  const load = useCallback(() => {
    setError(null);
    signalApi<Status>("status")
      .then((result) => {
        if (!result?.queues || !result.usage) throw new Error(UNREACHABLE);
        setData(result);
      })
      .catch((value) => setError(value.message));
  }, []);
  useEffect(load, [load]);

  const pause = async (paused: boolean) => {
    if (
      !window.confirm(
        paused
          ? "Emergency pause? This stops paid work immediately and turns system off."
          : "Clear the emergency pause? This does not turn paid work back on by itself.",
      )
    ) {
      return;
    }
    try {
      await signalApi(paused ? "pause" : "resume", {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      load();
    } catch (value: any) {
      setError(value.message);
    }
  };

  const setEnabled = async (enabled: boolean) => {
    if (
      !window.confirm(
        enabled
          ? "Enable MonkeSignal paid ingestion? SocialData and MonkeVision must already be on in Coolify."
          : "Disable MonkeSignal paid ingestion?",
      )
    ) {
      return;
    }
    try {
      await signalApi(enabled ? "enable" : "disable", {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      load();
    } catch (value: any) {
      setError(value.message);
    }
  };

  return (
    <div>
      <div className="control-pin">
        <h2>{title}</h2>
        {data && (
          <div className="control-stats cols-4">
            {[
              ["system", data.emergencyPaused ? "paused" : data.enabled ? "enabled" : "disabled"],
              ["pending jobs", data.queues.pending],
              ["failed jobs", data.queues.failed],
              ["eligible events", data.eligibleEvents],
              ["today", `$${(data.usage.todayMicroUsd / 1_000_000).toFixed(4)}`],
              ["month", `$${(data.usage.monthMicroUsd / 1_000_000).toFixed(4)}`],
              ["coverage", data.coveragePartial ? "partial" : "current"],
              ["last run", data.lastSuccessfulRun ? new Date(data.lastSuccessfulRun).toLocaleString() : "never"],
            ].map(([label, value]) => (
              <div key={label} className="p-3">
                <div className="text-xms text-gray-500">{label}</div>
                <div className="mt-2 break-words text-xs font-bold">{value}</div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="mt-4 space-y-4">
      <Message tone="warn">
        MonkeSignal is authoritative for its data and jobs. This dashboard never
        calls SocialData directly.
      </Message>
      {error && <Message tone="bad">{error}</Message>}
      {!data && !error ? (
        <p className="text-xs">loading MonkeSignal status…</p>
      ) : data ? (
        <>
          <Box title="paid ingestion">
            <label className="mb-2 block text-xxs text-gray-400" htmlFor="signal-pause-reason">
              audited reason
            </label>
            <input
              id="signal-pause-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className="mb-3 w-full"
              maxLength={500}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setEnabled(true)}
                className="monke-button"
                title="Turn paid discovery/classification on. Coolify SocialData and MonkeVision must already be enabled."
              >
                enable paid work
              </button>
              <button
                type="button"
                onClick={() => setEnabled(false)}
                className="monke-button"
                title="Turn paid discovery/classification off. Existing stored data stays; no new SocialData spend."
              >
                disable paid work
              </button>
              <button
                type="button"
                onClick={() => pause(true)}
                className="monke-button border-red-400 text-red-300"
                title="Immediate kill switch. Stops paid work and sets system to paused/disabled until you clear pause and enable again."
              >
                emergency pause
              </button>
              <button
                type="button"
                onClick={() => pause(false)}
                className="monke-button"
                title="Clear only the emergency pause flag. Does not enable paid work — use enable paid work after this if you want it on."
              >
                clear pause
              </button>
              <button
                type="button"
                onClick={load}
                className="monke-button"
                title="Reload status from MonkeSignal without changing anything."
              >
                refresh stored status
              </button>
            </div>
          </Box>
        </>
      ) : null}
      </div>
    </div>
  );
}

interface SignalEvent {
  _id: string;
  eventKey: string;
  actorId: string;
  category: string | null;
  eligibility: string;
  decisionReasons: string[];
  createdAt: string;
}

function SignalActivity() {
  const [events, setEvents] = useState<SignalEvent[]>([]);
  const [status, setStatus] = useState("pending_review");
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    signalApi<{ items: SignalEvent[] }>(`activity?status=${status}`)
      .then((result) => {
        if (!Array.isArray(result?.items)) throw new Error(UNREACHABLE);
        setEvents(result.items);
      })
      .catch((value) => setError(value.message));
  }, [status]);
  useEffect(load, [load]);
  const activityPage = useClientPage(events, 15);

  const review = async (event: SignalEvent, nextStatus: "eligible" | "ineligible") => {
    const reason = window.prompt(`Record the reason for marking this ${nextStatus}:`);
    if (!reason || reason.trim().length < 10) return;
    try {
      await signalApi(`activity/${event._id}/review`, {
        method: "POST",
        body: JSON.stringify({
          expectedStatus: event.eligibility,
          status: nextStatus,
          category: nextStatus === "eligible" ? event.category : null,
          reason,
        }),
      });
      load();
    } catch (value: any) {
      setError(value.message);
    }
  };

  return (
    <div className="space-y-4">
      <Box title="classification review">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <label htmlFor="signal-status" className="text-xxs text-gray-400">status</label>
          <select id="signal-status" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="pending_review">pending review</option>
            <option value="pending">pending</option>
            <option value="eligible">eligible</option>
            <option value="ineligible">ineligible</option>
          </select>
          <button onClick={load} className="monke-button">refresh</button>
        </div>
        {error && <Message tone="bad">{error}</Message>}
        {!error && events.length === 0 && <p className="text-xxs text-gray-400">No events in this stored queue.</p>}
        {events.length > 0 && (
          <>
            <ControlScroll>
              <table className="min-w-[760px]">
                <thead>
                  <tr>
                    <th>found</th>
                    <th>type</th>
                    <th>post</th>
                    <th>why</th>
                    <th>status</th>
                    <th className="text-right">review</th>
                  </tr>
                </thead>
                <tbody>
                  {activityPage.slice.map((event) => {
                    const postId = /(\d{6,})$/.exec(event.eventKey)?.[1];
                    const open = event.eligibility === "pending_review" || event.eligibility === "pending";
                    return (
                      <tr key={event._id}>
                        <td className="whitespace-nowrap text-gray-400">{formatWhen(event.createdAt)}</td>
                        <td className="whitespace-nowrap">{(event.category ?? "unclassified").replace(/_/g, " ")}</td>
                        <td className="whitespace-nowrap">
                          {postId ? (
                            <a href={`https://x.com/i/status/${postId}`} target="_blank" rel="noreferrer" className="underline">
                              …{postId.slice(-6)}
                            </a>
                          ) : (
                            <span className="text-gray-500">{event.eventKey}</span>
                          )}
                        </td>
                        <td className="text-gray-400">{event.decisionReasons?.join(" · ") || "none recorded"}</td>
                        <td className="whitespace-nowrap text-gray-400">{event.eligibility.replace(/_/g, " ")}</td>
                        <td className="whitespace-nowrap text-right">
                          {open && (
                            <span className="inline-flex gap-1">
                              {event.category && (
                                <button onClick={() => review(event, "eligible")} className="control-row-action">approve</button>
                              )}
                              <button onClick={() => review(event, "ineligible")} className="control-row-action control-row-action--danger">exclude</button>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ControlScroll>
            <ControlPager {...activityPage} onPage={activityPage.setPage} />
          </>
        )}
      </Box>
    </div>
  );
}

interface Settings {
  revision: number;
  enabled: boolean;
  emergencyPaused: boolean;
  pollMinutes: number;
  maxPagesPerStreamRun: number;
  maxProfilesPerDay: number;
  maxActiveSeeds: number;
  monthlyBudgetMicroUsd: number;
  dailyBudgetMicroUsd: number;
  runBudgetMicroUsd: number;
  features: {
    replies: boolean;
    quotes: boolean;
    reposts: boolean;
    providerMonitors: false;
    ai: false;
    meritAwards: false;
  };
  discovery: DiscoveryTerms;
}

function SignalSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  // The search terms as typed (comma separated), checked as you go
  const [terms, setTerms] = useState({ phrases: "", accounts: "" });
  const showTerms = (d: DiscoveryTerms) => setTerms({ phrases: d.phrases.join(", "), accounts: d.accounts.map((a) => `@${a}`).join(", ") });
  const discovery = { phrases: parseList(terms.phrases, "phrases"), accounts: parseList(terms.accounts, "accounts") };
  const termProblems = discoveryProblems(discovery);
  const [reason, setReason] = useState("Update bounded MonkeSignal pilot settings");
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    signalApi<{ settings: Settings }>("settings")
      .then((result) => {
        if (!result?.settings) throw new Error(UNREACHABLE);
        setSettings(result.settings);
        if (result.settings.discovery) showTerms(result.settings.discovery);
      })
      .catch((value) => setMessage(value.message));
  }, []);

  const save = async () => {
    if (!settings) return;
    if (settings.discovery && termProblems.length) {
      setMessage(`Not saved: ${termProblems.join("; ")}`);
      return;
    }
    try {
      const result = await signalApi<{ settings: Settings }>("settings", {
        method: "PUT",
        body: JSON.stringify({
          expectedRevision: settings.revision,
          pollMinutes: settings.pollMinutes,
          maxPagesPerStreamRun: settings.maxPagesPerStreamRun,
          maxProfilesPerDay: settings.maxProfilesPerDay,
          maxActiveSeeds: settings.maxActiveSeeds,
          monthlyBudgetMicroUsd: settings.monthlyBudgetMicroUsd,
          dailyBudgetMicroUsd: settings.dailyBudgetMicroUsd,
          runBudgetMicroUsd: settings.runBudgetMicroUsd,
          features: settings.features,
          // Only sent once MonkeSignal knows about search terms
          ...(settings.discovery ? { discovery } : {}),
          reason,
        }),
      });
      setSettings(result.settings);
      if (result.settings.discovery) showTerms(result.settings.discovery);
      setMessage(
        result.settings.enabled
          ? "Settings saved."
          : "Settings saved. Paid ingestion is still disabled until you enable it.",
      );
    } catch (value: any) {
      setMessage(value.message);
    }
  };

  if (!settings) {
    return message ? <Message tone="bad">{message}</Message> : <p className="text-xs">loading MonkeSignal settings…</p>;
  }
  const numberField = (
    key: keyof Pick<Settings, "pollMinutes" | "maxPagesPerStreamRun" | "maxProfilesPerDay" | "maxActiveSeeds">,
    label: string,
  ) => (
    <label className="block text-xxs">
      <span className="mb-2 block text-gray-400">{label}</span>
      <input
        type="number"
        min={0}
        value={settings[key]}
        onChange={(event) => setSettings({ ...settings, [key]: Number(event.target.value) })}
        className="w-full"
      />
    </label>
  );

  const dollarField = (
    key: keyof Pick<Settings, "monthlyBudgetMicroUsd" | "dailyBudgetMicroUsd" | "runBudgetMicroUsd">,
    label: string,
  ) => (
    <label className="block text-xxs">
      <span className="mb-2 block text-gray-400">{label}</span>
      <div className="flex items-center gap-2">
        <span className="text-gray-500">$</span>
        <input
          type="number"
          min={0}
          step={0.01}
          // Dollars and cents (budgets are stored in millionths of a dollar)
          value={Math.round(settings[key] / 10_000) / 100}
          onChange={(event) => {
            const dollars = Number(event.target.value);
            setSettings({
              ...settings,
              [key]: Number.isFinite(dollars) ? Math.max(0, Math.round(dollars * 100)) * 10_000 : 0,
            });
          }}
          className="w-full"
        />
      </div>
    </label>
  );

  return (
    <div className="space-y-4">
      <Message tone="warn">Provider monitors, AI, and MonkeMerits awards are locked off.</Message>
      {message && <Message tone={message.includes("saved") ? "ok" : "bad"}>{message}</Message>}
      <Box title="bounded settings">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {numberField("pollMinutes", "poll minutes")}
          {numberField("maxPagesPerStreamRun", "max pages / stream / run")}
          {numberField("maxProfilesPerDay", "max profiles / day")}
          {numberField("maxActiveSeeds", "max active seeds")}
          {dollarField("monthlyBudgetMicroUsd", "monthly budget (USD)")}
          {dollarField("dailyBudgetMicroUsd", "daily budget (USD)")}
          {dollarField("runBudgetMicroUsd", "per-run budget (USD)")}
          <label className="block text-xxs sm:col-span-2 lg:col-span-1">
            <span className="mb-2 block text-gray-400">audited reason</span>
            <input value={reason} onChange={(event) => setReason(event.target.value)} className="w-full" />
          </label>
        </div>
        <p className="mt-3 text-xxs text-gray-500">Budgets are dollars — type 5 for $5, 0.25 for 25¢. Pull history uses a one-run allowance and does not permanently raise these.</p>
        <button onClick={save} className="monke-button mt-4">save revision {settings.revision + 1}</button>
      </Box>
      {settings.discovery && (
        <Box title="search terms on x">
          <p className="mb-3 text-xxs text-gray-400">
            what monkesignal looks for. comma separated. a post is found if it says a phrase (any capitals; &quot;saga monkes&quot; also finds &quot;sagamonkes&quot;) or tags an account. the accounts&apos; own posts are left out. words that are too general on their own, like bounce or saga, are refused.
          </p>
          <div className="grid gap-4">
            <label className="block text-xxs">
              <span className="mb-2 block text-gray-400">phrases</span>
              <textarea rows={2} value={terms.phrases} onChange={(e) => setTerms({ ...terms, phrases: e.target.value })} className="w-full" />
            </label>
            <label className="block text-xxs">
              <span className="mb-2 block text-gray-400">accounts</span>
              <input value={terms.accounts} onChange={(e) => setTerms({ ...terms, accounts: e.target.value })} className="w-full" />
            </label>
          </div>
          {termProblems.length > 0 ? (
            <ul className="mt-3 list-disc pl-5 text-xxs text-red-400">
              {termProblems.map((p) => <li key={p}>{p}</li>)}
            </ul>
          ) : (
            <div className="mt-3 space-y-1 text-xxs text-gray-500">
              {discoveryStreams(discovery).map((st) => <p key={st.streamId} className="break-all"><span className="text-gray-400">search:</span> {st.query}</p>)}
            </div>
          )}
          <p className="mt-3 text-xxs text-gray-500">saved with the settings above (same audited reason). new terms apply to posts found from then on.</p>
          <button onClick={save} disabled={termProblems.length > 0} className="monke-button mt-4 disabled:opacity-40">save revision {settings.revision + 1}</button>
        </Box>
      )}
    </div>
  );
}

interface Campaign {
  _id: string;
  name: string;
  slug: string;
  objective: string;
  status: string;
  startsAt: string;
  endsAt: string;
  revision: number;
  description: string;
  officialPostIds: string[];
  approvedHashtags: string[];
  approvedKeywords: string[];
  approvedDomains: string[];
  eligibleCategories: string[];
  eligibleIdentityTypes: string[];
  budgetMicroUsd: number;
  public: boolean;
}

const CAMPAIGN_FIELD_LABELS = {
  name: "name",
  slug: "slug (url name)",
  startsAt: "starts",
  endsAt: "ends",
  hashtags: "hashtags",
  keywords: "keywords",
  domains: "web domains",
  officialPostIds: "official post ids",
  categories: "post types",
  identityTypes: "monke types",
  budgetUsd: "budget ($)",
  reason: "reason (for the log)",
} as const;

function SignalCampaigns() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Campaign | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({
    name: "",
    slug: "",
    description: "",
    objective: "saga",
    startsAt: "",
    endsAt: "",
    hashtags: "",
    keywords: "",
    domains: "",
    officialPostIds: "",
    categories: "",
    identityTypes: "original, playable, studio",
    budgetUsd: "0",
    reason: "",
  });
  const load = useCallback(() => {
    signalApi<{ campaigns: Campaign[] }>("campaigns")
      .then((result) => {
        if (!Array.isArray(result?.campaigns)) throw new Error(UNREACHABLE);
        setCampaigns(result.campaigns);
      })
      .catch((value) => setError(value.message));
  }, []);
  useEffect(load, [load]);

  const create = async () => {
    setError(null);
    const defaultCategory = ({
      saga: "original_advocacy",
      bounce: "bounce_advocacy",
      studio: "studio_advocacy",
    } as Record<string, string>)[form.objective];
    try {
      const request = {
        name: form.name,
        slug: form.slug,
        description: form.description,
        objective: form.objective,
        startsAt: form.startsAt,
        endsAt: form.endsAt,
        officialPostIds: form.officialPostIds.split(",").map((value) => value.trim()).filter(Boolean),
        approvedHashtags: form.hashtags.split(",").map((value) => value.trim()).filter(Boolean),
        approvedKeywords: form.keywords.split(",").map((value) => value.trim()).filter(Boolean),
        approvedDomains: form.domains.split(",").map((value) => value.trim()).filter(Boolean),
        eligibleCategories: form.categories.split(",").map((value) => value.trim()).filter(Boolean).concat(form.categories.trim() ? [] : [defaultCategory]),
        eligibleIdentityTypes: form.identityTypes.split(",").map((value) => value.trim()).filter(Boolean),
        budgetMicroUsd: Math.round(Number(form.budgetUsd) * 1_000_000),
        public: editing?.public ?? false,
        reason: form.reason,
        ...(editing ? { expectedRevision: editing.revision } : {}),
      };
      await signalApi(editing ? `campaigns/${editing._id}` : "campaigns", {
        method: editing ? "PUT" : "POST",
        body: JSON.stringify(request),
      });
      setEditing(null);
      setFormOpen(false);
      setForm({ name: "", slug: "", description: "", objective: "saga", startsAt: "", endsAt: "", hashtags: "", keywords: "", domains: "", officialPostIds: "", categories: "", identityTypes: "original, playable, studio", budgetUsd: "0", reason: "" });
      load();
    } catch (value: any) {
      setError(value.message);
    }
  };

  const edit = (campaign: Campaign) => {
    const localDate = (value: string) => new Date(value).toISOString().slice(0, 16);
    setEditing(campaign);
    setFormOpen(true);
    setForm({
      name: campaign.name,
      slug: campaign.slug,
      description: campaign.description,
      objective: campaign.objective,
      startsAt: localDate(campaign.startsAt),
      endsAt: localDate(campaign.endsAt),
      hashtags: campaign.approvedHashtags.join(", "),
      keywords: campaign.approvedKeywords.join(", "),
      domains: campaign.approvedDomains.join(", "),
      officialPostIds: campaign.officialPostIds.join(", "),
      categories: campaign.eligibleCategories.join(", "),
      identityTypes: campaign.eligibleIdentityTypes.join(", "),
      budgetUsd: String(campaign.budgetMicroUsd / 1_000_000),
      reason: "",
    });
  };

  const transition = async (campaign: Campaign, action: string) => {
    const reason = window.prompt(`Why should this campaign be ${action}d?`);
    if (!reason || reason.trim().length < 5) return;
    try {
      await signalApi(`campaigns/${campaign._id}/action`, {
        method: "POST",
        body: JSON.stringify({ action, expectedRevision: campaign.revision, reason }),
      });
      load();
    } catch (value: any) {
      setError(value.message);
    }
  };

  const actionsFor = (status: string) => ({
    draft: ["schedule", "activate", "cancel"],
    scheduled: ["activate", "pause", "cancel"],
    active: ["pause", "complete", "cancel"],
    paused: ["activate", "complete", "cancel"],
  }[status] ?? []);

  return (
    <div className="space-y-4">
      <Message tone="warn">
        Campaigns are recognition-only. Objective-specific rules keep Bounce and
        Studio reporting separate from Saga advocacy.
      </Message>
      {(formOpen || editing) && (
      <Box title={editing ? `edit campaign · revision ${editing.revision}` : "new campaign"}>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(["name", "slug", "startsAt", "endsAt", "hashtags", "keywords", "domains", "officialPostIds", "categories", "identityTypes", "budgetUsd", "reason"] as const).map((field) => (
            <label key={field} className="text-xxs text-gray-300">
              <span className="mb-1 block">{CAMPAIGN_FIELD_LABELS[field]}</span>
              <input
                type={field === "startsAt" || field === "endsAt" ? "datetime-local" : field === "budgetUsd" ? "number" : "text"}
                value={form[field]}
                onChange={(event) => setForm((current) => ({ ...current, [field]: event.target.value }))}
                className="w-full border border-gray-600 bg-black p-2 text-white"
              />
            </label>
          ))}
          <label className="text-xxs text-gray-300">
            <span className="mb-1 block">objective</span>
            <select value={form.objective} onChange={(event) => setForm((current) => ({ ...current, objective: event.target.value }))} className="w-full border border-gray-600 bg-black p-2 text-white">
              <option value="saga">Saga Monkes promotion</option>
              <option value="bounce">Bounce promotion</option>
              <option value="studio">Studio awareness</option>
            </select>
          </label>
          <label className="text-xxs text-gray-300 md:col-span-2 xl:col-span-3">
            <span className="mb-1 block">description</span>
            <textarea value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} className="min-h-16 w-full border border-gray-600 bg-black p-2 text-white" />
          </label>
        </div>
        <p className="mt-3 text-xxs text-gray-500">Lists are comma-separated. Campaign limits remain subordinate to global spending caps.</p>
        <div className="mt-3 flex gap-2">
          <button onClick={create} className="monke-button">{editing ? "save campaign" : "create draft"}</button>
          <button onClick={() => { setEditing(null); setFormOpen(false); }} className="monke-button">cancel</button>
        </div>
      </Box>
      )}
      <Box title="campaigns">
        {!formOpen && !editing && (
          <button type="button" onClick={() => setFormOpen(true)} className="monke-button mb-3">new campaign</button>
        )}
        {error && <Message tone="bad">{error}</Message>}
        {!error && campaigns.length === 0 && <p className="text-xxs text-gray-400">No campaigns created.</p>}
        <div className="space-y-2">
          {campaigns.map((campaign) => (
            <article key={campaign._id} className="border border-gray-700 bg-monke-card p-3 text-xxs">
              <div className="flex flex-wrap justify-between gap-2">
                <strong>{campaign.name}</strong>
                <span className="text-monke-green">{campaign.status}</span>
              </div>
              <p className="mt-2 text-gray-400">{campaign.objective} · revision {campaign.revision}</p>
              <p className="mt-2 text-gray-500">{new Date(campaign.startsAt).toLocaleDateString()} → {new Date(campaign.endsAt).toLocaleDateString()}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {["draft", "scheduled", "paused"].includes(campaign.status) && (
                  <button onClick={() => edit(campaign)} className="monke-button">edit</button>
                )}
                {actionsFor(campaign.status).map((action) => (
                  <button key={action} onClick={() => transition(campaign, action)} className="monke-button">{action}</button>
                ))}
              </div>
            </article>
          ))}
        </div>
        <button onClick={load} className="monke-button mt-4">refresh</button>
      </Box>
    </div>
  );
}

function SignalCostsJobs() {
  const [usage, setUsage] = useState<any[]>([]);
  const [notices, setNotices] = useState<string[]>([]);
  const [socialBalanceUsd, setSocialBalanceUsd] = useState<number | null>(null);
  const [socialBalanceThresholdUsd, setSocialBalanceThresholdUsd] = useState<number | null>(null);
  const [testAlert, setTestAlert] = useState<string | null>(null);
  const [jobs, setJobs] = useState<any[]>([]);
  const [preview, setPreview] = useState<any | null>(null);
  const [catchupNote, setCatchupNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    Promise.all([
      signalApi<{
        usage: any[];
        notices?: string[];
        socialDataBalanceUsd?: number | null;
        socialDataLowBalanceThresholdUsd?: number | null;
      }>("usage?period=month"),
      signalApi<{ jobs: any[] }>("jobs"),
    ])
      .then(([usageResult, jobResult]) => {
        if (!Array.isArray(usageResult?.usage) || !Array.isArray(jobResult?.jobs)) {
          throw new Error(UNREACHABLE);
        }
        setUsage(usageResult.usage);
        setNotices(
          Array.isArray(usageResult.notices)
            ? usageResult.notices.filter((notice) => typeof notice === "string")
            : [],
        );
        setSocialBalanceUsd(
          typeof usageResult.socialDataBalanceUsd === "number"
            ? usageResult.socialDataBalanceUsd
            : null,
        );
        setSocialBalanceThresholdUsd(
          typeof usageResult.socialDataLowBalanceThresholdUsd === "number"
            ? usageResult.socialDataLowBalanceThresholdUsd
            : null,
        );
        setJobs(jobResult.jobs);
      })
      .catch((value) => setError(value.message));
  }, []);
  useEffect(load, [load]);

  const sendTestAlert = async () => {
    setTestAlert(null);
    try {
      const result = await signalApi<{ state?: string }>("alerts/test", { method: "POST", body: "{}" });
      const copy: Record<string, string> = {
        sent: "Test alert sent.",
        not_configured: "Spend alerts are not configured.",
        failed: "The test alert failed.",
        limited: "A test alert was already sent this minute.",
      };
      setTestAlert(copy[result.state ?? ""] ?? "The test alert failed.");
    } catch {
      setTestAlert("The test alert failed.");
    }
  };

  const createPreview = async () => {
    try {
      setPreview(
        await signalApi("jobs/preview", {
          method: "POST",
          body: JSON.stringify({
            type: "run",
            streamCount: 2,
            maxPagesPerStream: 1,
            maxProfiles: 50,
            backfillDays: 0,
          }),
        }),
      );
    } catch (value: any) {
      setError(value.message);
    }
  };

  const runCatchup = async () => {
    const daysRaw = window.prompt(
      "How many days back should SocialData search? (1–365, real tweet times are stored)",
      "90",
    );
    if (daysRaw == null) return;
    const backfillDays = Number.parseInt(daysRaw.trim(), 10);
    if (!Number.isSafeInteger(backfillDays) || backfillDays < 1 || backfillDays > 365) {
      setError("Catch-up days must be a whole number from 1 to 365.");
      return;
    }
    const pages = Math.min(50, Math.max(10, Math.ceil(backfillDays / 7)));
    if (
      !window.confirm(
        `Run a ${backfillDays}-day SocialData catch-up (${pages} pages/stream) on the two approved saga streams? This spends real money and needs paid work enabled plus Coolify SocialData/MonkeVision flags.`,
      )
    ) {
      return;
    }
    setCatchupNote(null);
    setError(null);
    try {
      const current = await signalApi<{ settings: Settings }>("settings");
      if (!current?.settings) throw new Error(UNREACHABLE);
      if (!current.settings.enabled) {
        await signalApi("enable", {
          method: "POST",
          body: JSON.stringify({
            reason: `Enable paid work for the ${backfillDays}-day MonkeSignal catch-up`,
          }),
        });
      }
      // One-run allowance only — does not rewrite the saved daily/monthly settings.
      const dayMicroUsd = Math.max(current.settings.dailyBudgetMicroUsd, 20_000_000);
      const monthMicroUsd = Math.max(current.settings.monthlyBudgetMicroUsd, 50_000_000);
      const runMicroUsd = Math.min(
        50_000_000,
        Math.max(current.settings.runBudgetMicroUsd, 20_000_000),
      );
      const started = await signalApi<{ jobId: string; state: string }>("jobs/catchup", {
        method: "POST",
        body: JSON.stringify({
          reason: `Owner-approved ${backfillDays}-day accurate catch-up from Monke Control`,
          backfillDays,
          maxPagesPerStream: pages,
          budgetLimits: { dayMicroUsd, monthMicroUsd, runMicroUsd },
        }),
      });
      setCatchupNote(
        `Pull ${started.state} (${backfillDays}d · ${pages} pages/stream · one-run up to $${(runMicroUsd / 1_000_000).toFixed(0)}). Job ${started.jobId}. Saved daily settings unchanged.`,
      );
      load();
    } catch (value: any) {
      setError(value.message);
    }
  };

  const retry = async (jobId: string) => {
    const reason = window.prompt("Why should this failed job be retried?");
    if (!reason || reason.trim().length < 10) return;
    try {
      await signalApi(`jobs/${jobId}/retry`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      load();
    } catch (value: any) {
      setError(value.message);
    }
  };

  const drainClassify = async () => {
    const reason = window.prompt(
      "Drain pending recognition jobs? (why — min 10 chars)",
    );
    if (!reason || reason.trim().length < 10) return;
    try {
      const started = await signalApi<{ state: string }>("jobs/classify-drain", {
        method: "POST",
        body: JSON.stringify({ reason: reason.trim() }),
      });
      setCatchupNote(
        `Recognition drain ${started.state}. Refresh jobs shortly; paced to avoid MonkeVision rate limits.`,
      );
      load();
    } catch (value: any) {
      setError(value.message);
    }
  };

  return (
    <div className="space-y-4">
      {error && <Message tone="bad">{error}</Message>}
      {notices.map((notice) => (
        <Message key={notice} tone="warn">{notice}</Message>
      ))}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={sendTestAlert}
          className="monke-button"
          title="Send a test Discord spend-alert embed to the configured webhook. Does not start discovery."
        >
          Send test alert
        </button>
        {testAlert && <p className="text-xxs text-gray-300">{testAlert}</p>}
      </div>
      <Message tone="warn">
        Local usage excludes direct provider clients, MCP, and provider-side
        monitors. A local cap is not the total account spend.
      </Message>
      <div className="grid gap-4 lg:grid-cols-2">
        <Box title="usage this month">
          {usage.length === 0 ? (
            <p className="text-xxs text-gray-400">No stored usage.</p>
          ) : (
            <ControlScroll className="control-scroll--bare">
              {usage.map((row, index) => (
                <div key={index} className="border-b border-gray-700 px-1 py-2 text-xxs">
                  {row._id?.endpoint} · {row._id?.state} · ${((row.observedMicroUsd || row.reservedMicroUsd) / 1_000_000).toFixed(4)}
                </div>
              ))}
            </ControlScroll>
          )}
        </Box>
        <Box title="pull history & recognise">
          <p className="mb-3 max-w-xl text-xxs leading-relaxed text-gray-400">
            Estimate first if you want a cost check. Pull history spends SocialData (one-run allowance; saved daily budget stays as you set it). Finish recognition only clears MonkeVision classify jobs already queued.
          </p>
          {socialBalanceUsd !== null && (
            <p className={`mb-3 text-xxs ${socialBalanceThresholdUsd != null && socialBalanceUsd <= socialBalanceThresholdUsd ? "text-amber-300" : "text-gray-300"}`}>
              SocialData credit: ${socialBalanceUsd.toFixed(2)}
              {socialBalanceThresholdUsd != null ? ` · warn under $${socialBalanceThresholdUsd.toFixed(2)}` : ""}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <ControlTip tip="Dry run only. Estimates cost for 2 streams × 1 page. No SocialData calls, no job.">
              <button type="button" onClick={createPreview} className="monke-button">
                estimate cost
              </button>
            </ControlTip>
            <ControlTip tip="Paid. Asks how many days back (1–365), pulls saga streams into the DB with real tweet times, then queues recognition. Needs paid work on.">
              <button type="button" onClick={runCatchup} className="monke-button">
                pull history…
              </button>
            </ControlTip>
            <ControlTip tip="No new search. Works through queued/retrying classify jobs (MonkeVision) for posts already saved. Use after a pull stalls on rate limits.">
              <button type="button" onClick={drainClassify} className="monke-button">
                finish recognition
              </button>
            </ControlTip>
          </div>
          {preview && (
            <div className="mt-3 text-xxs leading-relaxed text-gray-300">
              estimate ${(preview.estimatedMaxCostMicroUsd / 1_000_000).toFixed(4)} ·
              {preview.budgetAllowed ? " within run cap" : " blocked by cap/pause"}
              <p className="mt-2 text-amber-300">Estimate only — use pull history to spend.</p>
            </div>
          )}
          {catchupNote && <p className="mt-3 text-xxs text-emerald-300">{catchupNote}</p>}
        </Box>
      </div>
      <RecentJobsList jobs={jobs} onRetry={retry} />
    </div>
  );
}

function RecentJobsList({
  jobs,
  onRetry,
}: {
  jobs: any[];
  onRetry: (jobId: string) => void;
}) {
  const pager = useClientPage(jobs, JOBS_PAGE);
  if (jobs.length === 0) {
    return (
      <Box title="recent jobs">
        <p className="text-xxs text-gray-400">No jobs recorded.</p>
      </Box>
    );
  }

  return (
    <Box title="recent jobs">
      <ControlScroll tall className="control-scroll--bare">
        {pager.slice.map((job) => {
          const summary = job.counters?.summary;
          const streamBits = Array.isArray(summary?.streams)
            ? summary.streams.map((stream: any) => {
                const detail = stream.error
                  ? `${stream.streamId}: ${stream.error}`
                  : `${stream.streamId}: ${stream.state} · ${stream.pages ?? 0}p · ${stream.observed ?? 0} posts`;
                return detail;
              })
            : [];
          return (
            <div key={job._id} className="border-b border-gray-700 px-1 py-2 text-xxs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{job.type}</span>
                <div className="flex items-center gap-2">
                  <span>{job.state}</span>
                  {job.state === "failed" && (
                    <button
                      type="button"
                      onClick={() => onRetry(job._id)}
                      className="monke-button"
                      title="Re-queue this failed job. Asks for an audited reason first."
                    >
                      retry
                    </button>
                  )}
                </div>
              </div>
              <p className="mt-1 text-gray-500">
                created {formatWhen(job.createdAt)}
                {job.updatedAt ? ` · updated ${formatWhen(job.updatedAt)}` : ""}
                {job.nextAttemptAt && (job.state === "retry" || job.state === "queued")
                  ? ` · next ${formatWhen(job.nextAttemptAt)}`
                  : ""}
                {job.errorCode ? ` · ${job.errorCode}` : ""}
              </p>
              {job.errorMessage && (
                <p className="mt-1 text-red-300">{job.errorMessage}</p>
              )}
              {streamBits.length > 0 && (
                <ul className="mt-1 space-y-1 text-gray-400">
                  {streamBits.map((bit: string) => (
                    <li key={bit}>{bit}</li>
                  ))}
                </ul>
              )}
              {typeof summary?.classified === "number" && (
                <p className="mt-1 text-gray-500">
                  classified {summary.classified}
                  {summary.sinceDay ? ` · since ${summary.sinceDay}` : ""}
                </p>
              )}
            </div>
          );
        })}
      </ControlScroll>
      <ControlPager
        page={pager.page}
        pageCount={pager.pageCount}
        total={pager.total}
        pageSize={pager.pageSize}
        onPage={pager.setPage}
      />
    </Box>
  );
}
