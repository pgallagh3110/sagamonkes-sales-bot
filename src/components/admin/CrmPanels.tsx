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
  if (audience.count === null && (audience.unknownLabel === "not yet" || audience.unknownLabel.startsWith("unavailable"))) {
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

function audienceMeta(audience: Audience): string {
  return `Definition: ${audience.rule}\nPeriod: ${audience.period}\nVersion: ${audience.ruleVersion}\nSource: ${audience.coverage}`;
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

function StatTile({ label, value, delta }: { label: string; value: string; delta: string }) {
  return (
    <article className="border border-white/15 p-2">
      <p className="text-xxs text-gray-400">{label}</p>
      <p className="mt-0.5 text-base font-semibold text-white">{value}</p>
      <p className="text-xms text-gray-500">vs last week {delta}</p>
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
    <section className="border border-white/15 p-2.5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-semibold lowercase">bounce weekly</h3>
        <button type="button" className="text-xxs text-gray-300 underline" onClick={() => setShowAll((value) => !value)}>
          {showAll ? "show 8 weeks" : "show 26 weeks"}
        </button>
      </div>
      <div className="mt-1.5 overflow-x-auto">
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
      <details className="mt-2">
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

export function AudienceBoard({
  audiences,
  deltas,
}: {
  audiences: Audience[];
  deltas?: Record<string, string>;
}) {
  return (
    <div className="overflow-x-auto border border-white/15">
      <table className="w-full min-w-[560px] text-xxs">
        <thead className="bg-white/5 text-gray-400">
          <tr>
            <th className="px-2 py-1 text-left">audience</th>
            <th className="px-2 py-1 text-right">count</th>
            <th className="px-2 py-1 text-right">change vs last period</th>
            <th className="px-2 py-1 text-right">unlinked</th>
          </tr>
        </thead>
        <tbody>
          {audiences.map((audience) => {
            const waiting = audience.availability === "waiting" || (audience.count === null && audience.unknownLabel === "unknown");
            const count = waiting
              ? <span className="text-gray-500" title="waiting for source">-</span>
              : countLabel(audience);
            const unlinked = waiting
              ? <span className="text-gray-500" title="waiting for source">-</span>
              : audience.unknownLabel;
            return (
              <tr key={audience.id} className="border-t border-white/10">
                <td className="px-2 py-1.5 text-gray-200">
                  <span className="cursor-help underline decoration-dotted underline-offset-2" title={audienceMeta(audience)}>{audience.name}</span>
                </td>
                <td className={`px-2 py-1.5 text-right ${typeof count === "string" ? "text-white" : ""}`}>{count}</td>
                <td className="px-2 py-1.5 text-right text-gray-300">{deltas?.[audience.id] ?? "-"}</td>
                <td className="px-2 py-1.5 text-right text-gray-400">{unlinked}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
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
    <div className="space-y-1.5">
      {items.map((item) => (
        <article key={item.key} className="grid gap-2 border border-white/15 p-1.5 text-xxs lg:grid-cols-[0.7fr_1fr_1fr_auto] lg:items-center">
          <p className="truncate text-gray-400" title={item.type}>{item.type}</p>
          <p className="truncate text-gray-300" title={item.who}>{item.who}</p>
          <p className="truncate text-gray-200" title={item.action}>{item.action}</p>
          <div className="flex items-center gap-1.5 lg:justify-end">
            {item.link ? <a className="underline" href={item.link} target="_blank" rel="noreferrer">open</a> : <span className="text-gray-500">no link</span>}
            <input
              className="w-24 border border-white/20 bg-transparent px-1.5 py-0.5 text-white"
              defaultValue={item.assignee}
              onBlur={(event) => onChange?.(item.key, { assignee: event.target.value })}
              placeholder="assignee"
            />
            {onChange && (
              <>
                <button type="button" className="monke-button" onClick={() => onChange(item.key, { status: "done" })}>done</button>
                <button type="button" className="monke-button" onClick={() => onChange(item.key, { status: "skipped" })}>skip</button>
                <button type="button" className="monke-button" onClick={() => onChange(item.key, { snoozeDays: 7 })}>snooze</button>
              </>
            )}
          </div>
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
      label: "discord holder contributors",
      value: byId.get("discord_contributors")?.count ?? null,
      delta: "-",
    },
    {
      label: "x advocates",
      value: byId.get("advocates")?.count ?? null,
      delta: "-",
    },
    {
      label: "first-time Saga buyers",
      value: nowWeek?.firstTimeBuyers ?? null,
      delta: statDelta(nowWeek?.firstTimeBuyers ?? null, previousWeek?.firstTimeBuyers ?? null),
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

  const tableRows = audiences ?? [];
  const audienceDeltas: Record<string, string> = {};
  if (history && history.length > 1) {
    audienceDeltas.discord_contributors = statDelta(history[0]?.contributors ?? null, history[1]?.contributors ?? null);
    audienceDeltas.returning_contributors = statDelta(history[0]?.returning ?? null, history[1]?.returning ?? null);
  }

  return (
    <section aria-label="CRM audiences">
      <p className="max-w-2xl text-sm text-gray-400">audiences</p>
      {error && <p className="mt-2 text-xxs text-red-300">{error}</p>}

      <div className="mt-2 grid gap-2 md:grid-cols-3 xl:grid-cols-6">
        {tiles.map((tile) => (
          <StatTile key={tile.label} label={tile.label} value={tile.value === null ? "-" : String(tile.value)} delta={tile.delta} />
        ))}
      </div>
      <p className="mt-2 text-xxs text-gray-400">
        Weekly tiles: active/returning/buyers/first-time come from the latest Bounce week; Discord holder contributors are unique holders counted by Mechamonke this week; X advocates are unique eligible MonkeSignal posters this week.
      </p>

      <div className="mt-3 grid gap-3 xl:grid-cols-2 xl:items-start">
        <div>
          <BounceBoard state={bounce.state} coverage={bounce.coverage} sessionsSince={bounce.sessionsSince ?? null} funnel={bounce.funnel} />
        </div>
        <div>
          {tableRows.length > 0 ? <AudienceBoard audiences={tableRows} deltas={audienceDeltas} /> : <p className="text-xxs text-gray-400">loading audiences…</p>}
        </div>
      </div>

      <details className="mt-3 border border-white/15 p-2.5" open={false}>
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
