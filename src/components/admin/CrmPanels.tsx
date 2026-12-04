import { useCallback, useEffect, useMemo, useState } from "react";
import type { Audience, BounceFunnelRow } from "../../../utils/crmAudiences";
import { HOLDER_ROLE_ID_DEFAULT, type DiscordChannelChoice, type DiscordCountMode, type DiscordWeekTotal } from "../../../utils/crmSources";
import { visibleItems, type InboxItem } from "../../../utils/crmInbox";

async function adminApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || typeof body !== "object") {
    const message = body && typeof body === "object" && "error" in body && typeof body.error === "string"
      ? body.error
      : "Couldn't load the CRM.";
    throw new Error(message);
  }
  return body as T;
}

function countLabel(audience: Audience): string {
  if (audience.count === null && (audience.unknownLabel === "not yet" || audience.unknownLabel === "unavailable")) {
    return audience.unknownLabel;
  }
  if (audience.count === null) return audience.availability === "waiting" ? "waiting for source" : "unknown";
  return String(audience.count);
}

function statDelta(current: number | null, previous: number | null): string {
  if (current === null || previous === null) return "-";
  const delta = current - previous;
  if (delta === 0) return "0";
  return `${delta > 0 ? "+" : ""}${delta}`;
}

function weekLabel(weekStart: string, partial: boolean): string {
  return partial ? `${weekStart} (partial)` : weekStart;
}

function bounceCell(value: number | null, reason: "no data" | "not yet"): JSX.Element {
  if (value === null) {
    return <span title={reason} className="text-gray-400">-</span>;
  }
  return <span>{value}</span>;
}

function miniLine(rows: BounceFunnelRow[]): JSX.Element {
  const points = [...rows].reverse();
  const values = points.flatMap((row) => [row.activeWalletPlayers, row.returningWalletPlayers]).filter((value): value is number => value !== null);
  const max = Math.max(1, ...values);
  const width = 280;
  const height = 64;
  const step = points.length > 1 ? width / (points.length - 1) : width;
  const line = (pick: (row: BounceFunnelRow) => number | null) => points
    .map((row, index) => {
      const value = pick(row);
      if (value === null) return null;
      const x = index * step;
      const y = height - (value / max) * (height - 8) - 4;
      return `${x},${y}`;
    })
    .filter((point): point is string => point !== null)
    .join(" ");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-16 w-full border border-white/10 bg-black/20" role="img" aria-label="active versus returning players">
      <polyline fill="none" stroke="#22c55e" strokeWidth="2" points={line((row) => row.activeWalletPlayers)} />
      <polyline fill="none" stroke="#60a5fa" strokeWidth="2" points={line((row) => row.returningWalletPlayers)} />
    </svg>
  );
}

function StatTile({ label, value, delta }: { label: string; value: string; delta: string }) {
  return (
    <article className="border border-white/15 p-3">
      <p className="text-xxs text-gray-400">{label}</p>
      <p className="mt-1 text-lg font-semibold text-white">{value}</p>
      <p className="text-xxs text-gray-500">vs last week {delta}</p>
    </article>
  );
}

export function BounceBoard({
  state,
  coverage,
  funnel,
  sessionsSince,
}: {
  state: "waiting" | "unavailable" | "live";
  coverage: string[];
  funnel: BounceFunnelRow[];
  sessionsSince: string | null;
}) {
  const [showAll, setShowAll] = useState(false);
  const rows = showAll ? funnel.slice(0, 26) : funnel.slice(0, 8);
  return (
    <section className="border border-white/15 p-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-semibold lowercase">bounce weekly</h3>
        <button type="button" className="text-xxs text-gray-300 underline" onClick={() => setShowAll((value) => !value)}>
          {showAll ? "show 8 weeks" : "show 26 weeks"}
        </button>
      </div>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[760px] text-xxs">
          <thead className="text-gray-400">
            <tr>
              <th className="px-2 py-1 text-left">week</th>
              <th className="px-2 py-1 text-right">new devices</th>
              <th className="px-2 py-1 text-right">new wallet</th>
              <th className="px-2 py-1 text-right">came back</th>
              <th className="px-2 py-1 text-right">active</th>
              <th className="px-2 py-1 text-right">returning</th>
              <th className="px-2 py-1 text-right">buyers</th>
              <th className="px-2 py-1 text-right">first-time</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const beforeSessions = sessionsSince ? row.weekStart < sessionsSince : false;
              return (
                <tr key={row.weekStart} className={beforeSessions ? "bg-white/5" : ""}>
                  <td className="px-2 py-1 text-gray-200">
                    {weekLabel(row.weekStart, row.partial)}
                    {beforeSessions && sessionsSince && <span className="ml-2 text-gray-500">game logging started {sessionsSince}</span>}
                  </td>
                  <td className="px-2 py-1 text-right">{bounceCell(row.newDevices, "no data")}</td>
                  <td className="px-2 py-1 text-right">{bounceCell(row.newWalletPlayers, "no data")}</td>
                  <td className="px-2 py-1 text-right">{bounceCell(row.returnedNextWeek, "not yet")}</td>
                  <td className="px-2 py-1 text-right">{bounceCell(row.activeWalletPlayers, "no data")}</td>
                  <td className="px-2 py-1 text-right">{bounceCell(row.returningWalletPlayers, "no data")}</td>
                  <td className="px-2 py-1 text-right">{bounceCell(row.buyers, "no data")}</td>
                  <td className="px-2 py-1 text-right">{bounceCell(row.firstTimeBuyers, "no data")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-3">
        <p className="mb-1 text-xxs text-gray-400">active vs returning</p>
        {miniLine(rows)}
        <p className="mt-1 text-xxs text-gray-500">green = active, blue = returning</p>
      </div>
      <details className="mt-3">
        <summary className="cursor-pointer text-xxs text-gray-300">ⓘ about these numbers</summary>
        <div className="mt-2 space-y-1 text-xxs text-gray-400">
          {state === "waiting" && <p>waiting for source</p>}
          {state === "unavailable" && <p>unavailable</p>}
          {coverage.map((sentence) => <p key={sentence}>{sentence}</p>)}
        </div>
      </details>
    </section>
  );
}

function AudienceCard({ audience }: { audience: Audience }) {
  return (
    <article className="border border-white/15 p-3">
      <p className="text-xxs text-gray-400">{audience.name}</p>
      <p className={`mt-1 text-lg font-semibold ${audience.count === null ? "text-amber-300" : "text-white"}`}>{countLabel(audience)}</p>
      <p className="mt-1 text-xxs text-gray-300">{audience.rule}</p>
      <p className="mt-1 text-xxs text-gray-500">{audience.period}</p>
      {audience.unknownLabel !== "not yet" && audience.unknownLabel !== "unavailable" && <p className="mt-1 text-xxs text-gray-500">unlinked: {audience.unknownLabel}</p>}
      <p className="mt-1 text-xxs text-gray-600">{audience.ruleVersion} · {audience.coverage}</p>
    </article>
  );
}

export function AudienceBoard({ audiences }: { audiences: Audience[] }) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {audiences.map((audience) => (
        <AudienceCard key={audience.id} audience={audience} />
      ))}
    </div>
  );
}

function CompactInboxRows({
  items,
  onChange,
}: {
  items: InboxItem[];
  onChange?: (key: string, patch: { status?: string; assignee?: string; snoozeDays?: number }) => void;
}) {
  return (
    <div className="space-y-2">
      {items.map((item) => (
        <article key={item.key} className="grid gap-2 border border-white/15 p-2 text-xxs lg:grid-cols-[1.5fr_1fr_1fr_auto] lg:items-center">
          <div>
            <p className="font-semibold text-white">{item.what}</p>
            <p className="text-gray-300">{item.who}</p>
            <p className="text-gray-500">{item.why}</p>
          </div>
          <p className="text-gray-300">{item.action}</p>
          <div className="flex items-center gap-2">
            {item.link ? <a className="underline" href={item.link} target="_blank" rel="noreferrer">open</a> : <span className="text-gray-500">no link</span>}
            <input
              className="w-full border border-white/20 bg-transparent px-2 py-1 text-white"
              defaultValue={item.assignee}
              onBlur={(event) => onChange?.(item.key, { assignee: event.target.value })}
              placeholder="assignee"
            />
          </div>
          {onChange && (
            <div className="flex flex-wrap gap-1 lg:justify-end">
              <button type="button" className="monke-button" onClick={() => onChange(item.key, { status: "done" })}>done</button>
              <button type="button" className="monke-button" onClick={() => onChange(item.key, { status: "skipped" })}>skip</button>
              <button type="button" className="monke-button" onClick={() => onChange(item.key, { snoozeDays: 7 })}>snooze</button>
            </div>
          )}
        </article>
      ))}
    </div>
  );
}

export function InboxBoard({
  items,
  waiting,
  onChange,
}: {
  items: InboxItem[];
  waiting: string[];
  onChange?: (key: string, patch: { status?: string; assignee?: string; snoozeDays?: number }) => void;
}) {
  return (
    <div className="space-y-3">
      {waiting.map((note) => (
        <p key={note} className="border border-amber-300/40 p-2 text-xxs text-amber-300">{note}</p>
      ))}
      {items.length === 0 ? <p className="text-xxs text-gray-400">Nothing to do.</p> : <CompactInboxRows items={items} onChange={onChange} />}
    </div>
  );
}

export function CrmAudiences() {
  const [audiences, setAudiences] = useState<Audience[] | null>(null);
  const [history, setHistory] = useState<DiscordWeekTotal[] | null>(null);
  const [mode, setMode] = useState<DiscordCountMode>("except");
  const [savedMode, setSavedMode] = useState<DiscordCountMode | null>(null);
  const [holderRoleId, setHolderRoleId] = useState(HOLDER_ROLE_ID_DEFAULT);
  const [picked, setPicked] = useState<string[]>([]);
  const [choices, setChoices] = useState<DiscordChannelChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [bounce, setBounce] = useState<{
    state: "waiting" | "unavailable" | "live";
    coverage: string[];
    sessionsSince?: string | null;
    funnel: BounceFunnelRow[];
  }>({ state: "waiting", coverage: [], sessionsSince: null, funnel: [] });

  const load = useCallback(() => {
    adminApi<{
      audiences: Audience[];
      discordMode: DiscordCountMode | null;
      holderRoleId: string;
      discordChannels: string[];
      discordChannelChoices: DiscordChannelChoice[] | null;
      discordHistory: DiscordWeekTotal[] | null;
      bounce?: { state: "waiting" | "unavailable" | "live"; coverage: string[]; sessionsSince?: string | null; funnel: BounceFunnelRow[] };
    }>("/api/admin/crm/audiences")
      .then((body) => {
        setAudiences(body.audiences);
        setSavedMode(body.discordMode);
        setMode(body.discordMode ?? "except");
        setHolderRoleId(body.holderRoleId || HOLDER_ROLE_ID_DEFAULT);
        setPicked(body.discordChannels);
        setChoices(body.discordChannelChoices);
        setHistory(Array.isArray(body.discordHistory) ? body.discordHistory : null);
        if (body.bounce) setBounce(body.bounce);
      })
      .catch((reason: Error) => setError(reason.message));
  }, []);

  useEffect(load, [load]);

  const byId = useMemo(() => new Map((audiences ?? []).map((audience) => [audience.id, audience])), [audiences]);
  const nowWeek = bounce.funnel[0] ?? null;
  const previousWeek = bounce.funnel[1] ?? null;
  const tiles = [
    {
      label: "active players",
      value: nowWeek?.activeWalletPlayers ?? null,
      delta: statDelta(nowWeek?.activeWalletPlayers ?? null, previousWeek?.activeWalletPlayers ?? null),
    },
    {
      label: "returning players",
      value: nowWeek?.returningWalletPlayers ?? null,
      delta: statDelta(nowWeek?.returningWalletPlayers ?? null, previousWeek?.returningWalletPlayers ?? null),
    },
    {
      label: "buyers",
      value: nowWeek?.buyers ?? null,
      delta: statDelta(nowWeek?.buyers ?? null, previousWeek?.buyers ?? null),
    },
    {
      label: "first-time buyers",
      value: nowWeek?.firstTimeBuyers ?? null,
      delta: statDelta(nowWeek?.firstTimeBuyers ?? null, previousWeek?.firstTimeBuyers ?? null),
    },
    {
      label: "discord holder contributors",
      value: byId.get("discord_contributors")?.count ?? null,
      delta: "-",
    },
    {
      label: "x advocates",
      value: byId.get("advocates")?.count ?? null,
      delta: "-",
    },
  ];

  const saveChannels = async () => {
    setSaved(null);
    const known = new Set((choices ?? []).map((choice) => choice.id));
    const channelIds = choices && choices.length > 0
      ? picked.filter((id) => known.has(id))
      : picked.filter((id) => /^\d{17,20}$/.test(id));
    try {
      await adminApi("/api/admin/crm/discord", {
        method: "PUT",
        body: JSON.stringify({ mode, holderRoleId, channelIds }),
      });
      setSaved(mode === "except"
        ? "All public channels are counted, except the ones left out."
        : channelIds.length === 0
          ? "Only these channels is saved, and none are ticked yet."
          : "Only the ticked channels are counted.");
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn't save channels.");
    }
  };

  const toggleChannel = (id: string) => {
    setPicked((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  };

  const rightSide = (audiences ?? []).filter((audience) => ["advocates", "returning_advocates", "approved_community", "holder_and_advocate"].includes(audience.id));
  const leftSide = (audiences ?? []).filter((audience) => !rightSide.find((item) => item.id === audience.id));

  return (
    <section aria-label="CRM audiences">
      <p className="max-w-2xl text-sm text-gray-400">audiences</p>
      {error && <p className="mt-2 text-xxs text-red-300">{error}</p>}

      <div className="mt-3 grid gap-3 md:grid-cols-3 xl:grid-cols-6">
        {tiles.map((tile) => (
          <StatTile key={tile.label} label={tile.label} value={tile.value === null ? "-" : String(tile.value)} delta={tile.delta} />
        ))}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <div className="space-y-4">
          <BounceBoard state={bounce.state} coverage={bounce.coverage} sessionsSince={bounce.sessionsSince ?? null} funnel={bounce.funnel} />

          <details className="border border-white/15 p-3" open={false}>
            <summary className="cursor-pointer text-xs lowercase">settings</summary>
            <p className="mt-2 text-xxs text-gray-500">
              {savedMode ? "discord counting is on" : "recording is off until you save a mode"}. threads, bots and webhooks are ignored.
            </p>
            <label className="mt-2 block text-xxs text-gray-300">
              holder role
              <input
                className="mt-1 w-full border border-white/20 bg-transparent px-2 py-1 text-xxs text-white"
                value={holderRoleId}
                onChange={(event) => setHolderRoleId(event.target.value.trim())}
                placeholder={HOLDER_ROLE_ID_DEFAULT}
              />
            </label>
            <label className="mt-2 flex items-center gap-2 text-xxs text-gray-200">
              <input type="radio" name="discord-count-mode" checked={mode === "except"} onChange={() => setMode("except")} />
              all public channels except…
            </label>
            <label className="mt-1 flex items-center gap-2 text-xxs text-gray-200">
              <input type="radio" name="discord-count-mode" checked={mode === "only"} onChange={() => setMode("only")} />
              only these channels
            </label>
            {choices && choices.length > 0 && (
              <div className="mt-2 max-h-40 overflow-auto border border-white/10 p-2">
                {choices.map((choice) => (
                  <label key={choice.id} className="flex items-center gap-2 py-0.5 text-xxs text-gray-200">
                    <input
                      type="checkbox"
                      checked={picked.includes(choice.id)}
                      onChange={() => toggleChannel(choice.id)}
                    />
                    <span>{choice.name}</span>
                  </label>
                ))}
              </div>
            )}
            {!choices && <p className="mt-2 text-xxs text-gray-500">channel names are unavailable</p>}
            {choices && choices.length === 0 && <p className="mt-2 text-xxs text-gray-500">channel names are waiting for Mechamonke</p>}
            <button type="button" className="monke-button mt-2" onClick={saveChannels}>save mode</button>
            {saved && <p className="mt-2 text-xxs text-gray-300">{saved}</p>}
            {history && history.length > 0 && (
              <div className="mt-2 border-t border-white/10 pt-2 text-xxs text-gray-300">
                {history.slice(0, 6).map((week) => (
                  <p key={week.week}>{week.week}: {week.contributors} contributors, {week.returning} returning, {week.messages} messages</p>
                ))}
              </div>
            )}
          </details>

          {leftSide.length > 0 && <AudienceBoard audiences={leftSide} />}
        </div>

        <div>
          {rightSide.length > 0 ? <AudienceBoard audiences={rightSide} /> : <p className="text-xxs text-gray-400">loading audiences…</p>}
        </div>
      </div>
    </section>
  );
}

export function CrmInbox() {
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [waiting, setWaiting] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"todo" | "snoozed" | "done">("todo");

  const load = useCallback(() => {
    adminApi<{ items: InboxItem[]; waiting: string[] }>("/api/admin/crm/inbox")
      .then((body) => {
        setItems(body.items);
        setWaiting(body.waiting);
      })
      .catch((reason: Error) => setError(reason.message));
  }, []);

  useEffect(load, [load]);

  const onChange = async (key: string, patch: { status?: string; assignee?: string; snoozeDays?: number }) => {
    try {
      await adminApi("/api/admin/crm/inbox", { method: "PATCH", body: JSON.stringify({ key, ...patch }) });
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn't update the item.");
    }
  };

  const listed = useMemo(() => {
    const now = new Date();
    const source = items ?? [];
    const toDo = visibleItems(source, now).slice(0, 12);
    const snoozed = source.filter((item) => item.status === "todo" && item.snoozeUntil && new Date(item.snoozeUntil).getTime() > now.getTime()).slice(0, 12);
    const done = source.filter((item) => item.status !== "todo").slice(0, 12);
    return { toDo, snoozed, done };
  }, [items]);

  const rows = tab === "todo" ? listed.toDo : tab === "snoozed" ? listed.snoozed : listed.done;
  const tiles = [
    { label: "to do", value: listed.toDo.length },
    { label: "snoozed", value: listed.snoozed.length },
    { label: "done", value: listed.done.length },
    { label: "visible cap", value: 12 },
  ];

  return (
    <section aria-label="Weekly action inbox">
      <p className="max-w-2xl text-sm text-gray-400">inbox</p>
      {error && <p className="mt-2 text-xxs text-red-300">{error}</p>}

      <div className="mt-3 grid gap-3 md:grid-cols-4">
        {tiles.map((tile) => <StatTile key={tile.label} label={tile.label} value={String(tile.value)} delta="-" />)}
      </div>

      <div className="mt-4 flex gap-2 text-xxs">
        <button type="button" className={`monke-button ${tab === "todo" ? "monke-button-active" : ""}`} onClick={() => setTab("todo")}>to do</button>
        <button type="button" className={`monke-button ${tab === "snoozed" ? "monke-button-active" : ""}`} onClick={() => setTab("snoozed")}>snoozed</button>
        <button type="button" className={`monke-button ${tab === "done" ? "monke-button-active" : ""}`} onClick={() => setTab("done")}>done</button>
      </div>

      <div className="mt-3">
        <InboxBoard items={rows} waiting={waiting} onChange={onChange} />
      </div>
    </section>
  );
}
