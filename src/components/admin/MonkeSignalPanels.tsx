import { useCallback, useEffect, useState } from "react";

export type MonkeSignalView =
  | "signal-overview"
  | "signal-activity"
  | "signal-settings"
  | "signal-campaigns"
  | "signal-costs";

async function signalApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/admin/monkesignal/${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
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
    <section className="border-2 border-white bg-monke-bg p-4">
      <h3 className="mb-4 text-xs font-bold lowercase">{title}</h3>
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

export function MonkeSignalAdminPanel({ view }: { view: MonkeSignalView }) {
  if (view === "signal-overview") return <SignalOverview />;
  if (view === "signal-activity") return <SignalActivity />;
  if (view === "signal-settings") return <SignalSettings />;
  if (view === "signal-campaigns") return <SignalCampaigns />;
  return <SignalCostsJobs />;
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

function SignalOverview() {
  const [data, setData] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("Manual Monke Control safety action");
  const load = useCallback(() => {
    setError(null);
    signalApi<Status>("status").then(setData).catch((value) => setError(value.message));
  }, []);
  useEffect(load, [load]);

  const pause = async (paused: boolean) => {
    if (!window.confirm(paused ? "Pause all new MonkeSignal paid work?" : "Clear the emergency pause? Paid ingestion will remain disabled.")) return;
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

  return (
    <div className="space-y-4">
      <Message tone="warn">
        MonkeSignal is authoritative for its data and jobs. This dashboard never
        calls SocialData directly.
      </Message>
      {error && <Message tone="bad">{error}</Message>}
      {!data ? (
        <p className="text-xs">loading MonkeSignal status…</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
              <div key={label} className="border border-gray-700 bg-monke-card p-3">
                <div className="text-xms text-gray-500">{label}</div>
                <div className="mt-2 break-words text-xs font-bold">{value}</div>
              </div>
            ))}
          </div>
          <Box title="emergency control">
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
              <button onClick={() => pause(true)} className="monke-button border-red-400 text-red-300">
                emergency pause
              </button>
              <button onClick={() => pause(false)} className="monke-button">
                clear pause
              </button>
              <button onClick={load} className="monke-button">
                refresh stored status
              </button>
            </div>
          </Box>
        </>
      )}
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
      .then((result) => setEvents(result.items))
      .catch((value) => setError(value.message));
  }, [status]);
  useEffect(load, [load]);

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
        <div className="space-y-2">
          {events.map((event) => (
            <article key={event._id} className="border border-gray-700 bg-monke-card p-3 text-xxs">
              <div className="flex flex-wrap justify-between gap-2">
                <strong>{event.category ?? "unclassified"}</strong>
                <span className="text-gray-400">{event.eligibility}</span>
              </div>
              <p className="mt-2 break-all text-gray-300">{event.eventKey}</p>
              <p className="mt-2 text-gray-500">{event.decisionReasons?.join(" · ") || "no reasons recorded"}</p>
            </article>
          ))}
        </div>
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
}

function SignalSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [reason, setReason] = useState("Update bounded MonkeSignal pilot settings");
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    signalApi<{ settings: Settings }>("settings")
      .then((result) => setSettings(result.settings))
      .catch((value) => setMessage(value.message));
  }, []);

  const save = async () => {
    if (!settings) return;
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
          reason,
        }),
      });
      setSettings(result.settings);
      setMessage("Settings saved. Paid ingestion remains disabled.");
    } catch (value: any) {
      setMessage(value.message);
    }
  };

  if (!settings) return <p className="text-xs">{message ?? "loading MonkeSignal settings…"}</p>;
  const numberField = (
    key: keyof Pick<Settings, "pollMinutes" | "maxPagesPerStreamRun" | "maxProfilesPerDay" | "maxActiveSeeds" | "monthlyBudgetMicroUsd" | "dailyBudgetMicroUsd" | "runBudgetMicroUsd">,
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

  return (
    <div className="space-y-4">
      <Message tone="warn">Provider monitors, AI, and MonkeMerits awards are locked off.</Message>
      {message && <Message tone={message.includes("saved") ? "ok" : "bad"}>{message}</Message>}
      <Box title="bounded settings">
        <div className="grid gap-4 sm:grid-cols-2">
          {numberField("pollMinutes", "poll minutes")}
          {numberField("maxPagesPerStreamRun", "max pages / stream / run")}
          {numberField("maxProfilesPerDay", "max profiles / day")}
          {numberField("maxActiveSeeds", "max active seeds")}
          {numberField("monthlyBudgetMicroUsd", "monthly budget · micro USD")}
          {numberField("dailyBudgetMicroUsd", "daily budget · micro USD")}
          {numberField("runBudgetMicroUsd", "run budget · micro USD")}
          <label className="block text-xxs">
            <span className="mb-2 block text-gray-400">audited reason</span>
            <input value={reason} onChange={(event) => setReason(event.target.value)} className="w-full" />
          </label>
        </div>
        <button onClick={save} className="monke-button mt-4">save revision {settings.revision + 1}</button>
      </Box>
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
}

function SignalCampaigns() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    signalApi<{ campaigns: Campaign[] }>("campaigns")
      .then((result) => setCampaigns(result.campaigns))
      .catch((value) => setError(value.message));
  }, []);
  useEffect(load, [load]);

  return (
    <div className="space-y-4">
      <Message tone="warn">
        Campaigns are recognition-only. Objective-specific rules keep Bounce and
        Studio reporting separate from Saga advocacy.
      </Message>
      <Box title="campaigns">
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
  const [jobs, setJobs] = useState<any[]>([]);
  const [preview, setPreview] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    Promise.all([
      signalApi<{ usage: any[] }>("usage?period=month"),
      signalApi<{ jobs: any[] }>("jobs"),
    ])
      .then(([usageResult, jobResult]) => {
        setUsage(usageResult.usage);
        setJobs(jobResult.jobs);
      })
      .catch((value) => setError(value.message));
  }, []);
  useEffect(load, [load]);

  const createPreview = async () => {
    try {
      setPreview(
        await signalApi("jobs/preview", {
          method: "POST",
          body: JSON.stringify({
            type: "run",
            streamCount: 6,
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

  return (
    <div className="space-y-4">
      {error && <Message tone="bad">{error}</Message>}
      <Message tone="warn">
        Local usage excludes direct provider clients, MCP, and provider-side
        monitors. A local cap is not the total account spend.
      </Message>
      <div className="grid gap-4 lg:grid-cols-2">
        <Box title="usage this month">
          {usage.length === 0 ? <p className="text-xxs text-gray-400">No stored usage.</p> : usage.map((row, index) => (
            <div key={index} className="border-b border-gray-700 py-2 text-xxs">
              {row._id?.endpoint} · {row._id?.state} · ${((row.observedMicroUsd || row.reservedMicroUsd) / 1_000_000).toFixed(4)}
            </div>
          ))}
        </Box>
        <Box title="bounded run preview">
          <button onClick={createPreview} className="monke-button">preview 6 streams · 1 page</button>
          {preview && (
            <div className="mt-3 text-xxs leading-relaxed text-gray-300">
              maximum ${(preview.estimatedMaxCostMicroUsd / 1_000_000).toFixed(4)} ·
              {preview.budgetAllowed ? " within run cap" : " blocked by cap/pause"}
              <p className="mt-2 text-amber-300">Preview only. Starting paid work remains disabled.</p>
            </div>
          )}
        </Box>
      </div>
      <Box title="recent jobs">
        {jobs.length === 0 ? <p className="text-xxs text-gray-400">No jobs recorded.</p> : jobs.slice(0, 20).map((job) => (
          <div key={job._id} className="flex justify-between border-b border-gray-700 py-2 text-xxs">
            <span>{job.type}</span><span>{job.state}</span>
          </div>
        ))}
      </Box>
    </div>
  );
}
