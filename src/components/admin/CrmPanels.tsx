import { useCallback, useEffect, useMemo, useState } from "react";
import type { Audience, BounceFunnelRow } from "../../../utils/crmAudiences";
import { HOLDER_ROLE_ID_DEFAULT, type DiscordChannelChoice, type DiscordCountMode, type DiscordWeekTotal } from "../../../utils/crmSources";
import { visibleItems, type InboxItem, type InboxType } from "../../../utils/crmInbox";
import { ControlPager, ControlScroll, formatWhen, useClientPage } from "./ControlChrome";
import { CrmPanel, Hint, SourceIcon, StripStat, SOURCE_NAMES, type Source } from "./CrmSource";

const INBOX_PAGE = 10;
const INBOX_TYPE_LABEL: Record<InboxType, string> = {
  reply_on_x: "Reply on X",
  community_approval: "Community approval",
  spotlight_creator: "Spotlight creator",
};

function inboxWho(item: InboxItem): string {
  if (item.type === "reply_on_x") return `actor ${item.who}`;
  if (item.type === "community_approval") return `case ${item.who}`;
  if (item.who.length > 12) return `${item.who.slice(0, 4)}…${item.who.slice(-4)}`;
  return item.who;
}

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

function statDelta(current: number | null, previous: number | null): string {
  if (current === null || previous === null) return "-";
  const delta = current - previous;
  if (delta === 0) return "0";
  return `${delta > 0 ? "+" : ""}${delta}`;
}

function audienceMeta(audience: Audience): string {
  return `Definition: ${audience.rule}\nPeriod: ${audience.period}\nVersion: ${audience.ruleVersion}\nSource: ${audience.coverage}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11-30" -> "30 Nov". */
function shortDate(isoDay: string): string {
  const [, month, day] = isoDay.split("-");
  const m = MONTHS[Number(month) - 1];
  return m && day ? `${Number(day)} ${m}` : isoDay;
}

function bounceCell(value: number | null, reason: string): JSX.Element {
  if (value === null) return <span title={reason} className="text-gray-600">–</span>;
  return <span>{value}</span>;
}

function deltaClass(delta: string): string {
  if (delta.startsWith("+")) return "text-monke-green";
  if (delta.startsWith("-") && delta.length > 1) return "text-red-300";
  return "text-gray-500";
}

const BOUNCE_COLUMNS: { key: keyof BounceFunnelRow; label: string; hint: string; none: string }[] = [
  { key: "newDevices", label: "installs", hint: "App installs seen for the first time, with or without a wallet.", none: "no data" },
  { key: "newWalletPlayers", label: "new", hint: "Wallets whose first wallet-connected game was this week.", none: "no data" },
  { key: "returnedNextWeek", label: "back next wk", hint: "Of this week's new wallet players, how many played again the following week.", none: "not yet, or no data" },
  { key: "activeWalletPlayers", label: "active", hint: "Wallets that played at least one game this week.", none: "no data before game logging started" },
  { key: "returningWalletPlayers", label: "returning", hint: "Active wallets that also played the week before.", none: "no data before game logging started" },
  { key: "buyers", label: "buyers", hint: "Wallets with a shop, loot box or season pass purchase.", none: "no data" },
  { key: "firstTimeBuyers", label: "1st buy", hint: "Buyers with no earlier purchase of any kind.", none: "no data" },
];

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
    <CrmPanel
      title="bounce weekly"
      icon="bounce"
      right={
        <div className="flex items-center gap-3 text-xxs">
          <details className="relative">
            <summary className="cursor-pointer list-none text-gray-400 hover:text-white">ⓘ about</summary>
            <div className="absolute right-0 z-10 mt-1 w-80 space-y-1 border border-white/20 bg-monke-bg p-2 text-gray-300">
              {state === "waiting" && <p>waiting for source</p>}
              {state === "unavailable" && <p>unavailable</p>}
              {coverage.map((sentence) => <p key={sentence}>{sentence}</p>)}
            </div>
          </details>
          {funnel.length > 8 && (
            <button type="button" className="text-gray-300 underline" onClick={() => setShowAll((value) => !value)}>
              {showAll ? "8 weeks" : "26 weeks"}
            </button>
          )}
        </div>
      }
    >
      {state !== "live" ? (
        <p className="mt-2 text-xxs text-gray-400">{state === "waiting" ? "waiting for source" : "unavailable"}</p>
      ) : (
        <ControlScroll className={showAll ? "max-h-[22rem]" : ""}>
          <table className="w-full min-w-[640px] table-fixed text-xxs">
            <thead className="sticky top-0 bg-monke-bg text-gray-400">
              <tr>
                <th className="w-[4.5rem] py-1 pr-1 text-left font-normal">week</th>
                {BOUNCE_COLUMNS.map((column) => (
                  <th key={column.key} className="px-1 py-1 text-right font-normal"><Hint text={column.hint} align="right">{column.label}</Hint></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const before = sessionsSince ? row.weekStart < sessionsSince : false;
                return (
                  <tr key={row.weekStart} className={`border-t border-white/10 ${before ? "text-gray-500" : "text-gray-100"}`}>
                    <td className="py-[3px] pr-1 text-left whitespace-nowrap" title={row.partial ? "this week, still in progress" : `week starting ${row.weekStart}`}>
                      {shortDate(row.weekStart)}{row.partial ? "*" : ""}
                    </td>
                    {BOUNCE_COLUMNS.map((column) => (
                      <td key={column.key} className="px-1 py-[3px] text-right tabular-nums">{bounceCell(row[column.key] as number | null, column.none)}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-1 text-[0.55rem] text-gray-500">
            * this week so far · – no data{sessionsSince ? ` (game logging began ${shortDate(sessionsSince)})` : ""} or not yet · hover a heading for its meaning
          </p>
        </ControlScroll>
      )}
    </CrmPanel>
  );
}

const AUDIENCE_GROUPS: { title: string; ids: string[] }[] = [
  { title: "x & discord", ids: ["advocates", "returning_advocates", "holder_and_advocate", "approved_community", "discord_contributors", "returning_contributors"] },
  { title: "saga monkes", ids: ["first_time_buyers", "collectors_1", "collectors_2_4", "collectors_5_plus"] },
  { title: "bounce", ids: ["new_players", "returning_players", "shop_buyers", "lapsed_players", "creators"] },
];

/** Plain names, sources and explanations for each audience, shown in the table. */
const AUDIENCE_DISPLAY: Record<string, { name: string; source: Source; hint: string }> = {
  advocates: { name: "X advocates", source: "signal", hint: "People who made at least one eligible post about Saga Monkes on X in the last 7 days, as found by MonkeSignal." },
  returning_advocates: { name: "X advocates, posted again", source: "signal", hint: "X advocates from the 7 days before who posted again in the last 7 days." },
  holder_and_advocate: { name: "X advocates who hold", source: "signal", hint: "X advocates whose X account is linked (via Matrica) to a wallet holding a Saga Monke." },
  approved_community: { name: "Community art approved", source: "signal", hint: "People whose own Monke-style art is currently approved in the community review (MonkeSignal / MonkeVision). A running total, not just this week." },
  discord_contributors: { name: "Holders chatting on Discord", source: "discord", hint: "Holders (monke role) who posted at least once in a counted Discord channel this week. Message text is never stored." },
  returning_contributors: { name: "Discord holders, chatted again", source: "discord", hint: "Holders who posted last week and again this week." },
  first_time_buyers: { name: "New Saga Monke buyers", source: "saga", hint: "Wallets that bought a Saga Monke on a marketplace in the last 7 days, whose first sale in the sales bot's records falls in that window. Not Bounce shop purchases." },
  collectors_1: { name: "Holders of 1 Saga Monke", source: "merits", hint: "Wallets holding exactly 1 Saga Monke, from MonkeMerits holder records. Linked % = how many are tied to an X account via Matrica." },
  collectors_2_4: { name: "Holders of 2–4", source: "merits", hint: "Wallets holding 2 to 4 Saga Monkes, from MonkeMerits holder records." },
  collectors_5_plus: { name: "Holders of 5+", source: "merits", hint: "Wallets holding 5 or more Saga Monkes, from MonkeMerits holder records." },
  new_players: { name: "New Bounce players", source: "bounce", hint: "Wallets that played their first wallet-connected Bounce game this week. Not the same as first-time buyers." },
  returning_players: { name: "Bounce players back from last week", source: "bounce", hint: "Wallets that played Bounce this week and also last week." },
  shop_buyers: { name: "Bounce shop buyers", source: "bounce", hint: "Wallets that bought anything in the Bounce shop this week: characters, loot boxes or a season pass." },
  lapsed_players: { name: "Lapsed Bounce players", source: "bounce", hint: "Played 3 or more times, but not in the last 30 days. Waiting for a source: not counted yet." },
  creators: { name: "Studio creators", source: "bounce", hint: "People who completed a creation in Bounce Studio in the last 7 days. Waiting for a source: not counted yet." },
};

/** People in the audience we can link to their other accounts (Matrica, wallet). */
function linkedLabel(audience: Audience): { text: string; title: string } {
  if (audience.count === null || audience.unknownCount === null) return { text: "–", title: "unknown" };
  if (audience.count === 0) return { text: "–", title: "nobody in this audience" };
  const linked = audience.count - audience.unknownCount;
  const pct = Math.round((linked / audience.count) * 100);
  return { text: `${pct}%`, title: `${linked} of ${audience.count} linked to their other accounts (Matrica or wallet)` };
}

export function AudienceBoard({
  audiences,
  deltas,
}: {
  audiences: Audience[];
  deltas?: Record<string, string>;
}) {
  const byId = new Map(audiences.map((audience) => [audience.id, audience]));
  const grouped = AUDIENCE_GROUPS.map((group) => ({
    title: group.title,
    rows: group.ids.map((id) => byId.get(id)).filter((a): a is Audience => Boolean(a)),
  }));
  const placed = new Set(AUDIENCE_GROUPS.flatMap((group) => group.ids));
  const other = audiences.filter((audience) => !placed.has(audience.id));
  if (other.length) grouped.push({ title: "other", rows: other });

  return (
    <CrmPanel title="audiences">
      <ControlScroll>
        <table className="w-full min-w-[420px] table-fixed text-xxs">
          <thead className="text-gray-400">
            <tr>
              <th className="py-1 text-left font-normal">group</th>
              <th className="w-16 py-1 text-right font-normal"><Hint align="right" text="How many people are in the group now. Hover a name for exactly what it counts.">count</Hint></th>
              <th className="w-16 py-1 text-right font-normal"><Hint align="right" text="Change from the previous period.">vs last</Hint></th>
              <th className="w-16 py-1 text-right font-normal"><Hint align="right" text="Share of the group we can tie to their other accounts (X ↔ wallet, via Matrica). Only linked people can be followed across Bounce, X and holdings.">linked</Hint></th>
            </tr>
          </thead>
          {grouped.filter((group) => group.rows.length > 0).map((group) => (
            <tbody key={group.title}>
              <tr><td colSpan={4} className="pt-1.5 pb-0 text-xms lowercase text-monke-green/70">{group.title}</td></tr>
              {group.rows.map((audience) => {
                const waiting = audience.availability === "waiting" || (audience.count === null && audience.unknownLabel === "unknown");
                const linked = linkedLabel(audience);
                const delta = deltas?.[audience.id] ?? "-";
                const shown = AUDIENCE_DISPLAY[audience.id] ?? { name: audience.name, source: "bounce" as Source, hint: audienceMeta(audience) };
                return (
                  <tr key={audience.id} className="border-t border-white/10">
                    <td className="py-[2px] text-gray-200">
                      <Hint text={<><span className="block text-gray-400">{SOURCE_NAMES[shown.source]} · {audience.period}</span>{shown.hint}</>}>
                        <span className="flex min-w-0 items-center gap-1.5"><SourceIcon source={shown.source} /><span className="truncate">{shown.name}</span></span>
                      </Hint>
                    </td>
                    <td className="py-[2px] text-right tabular-nums text-white">
                      {waiting ? <span className="text-gray-600" title="waiting for source">–</span> : <span title={audience.count === null ? audience.unknownLabel : undefined}>{audience.count === null ? "–" : audience.count}</span>}
                    </td>
                    <td className={`py-[2px] text-right ${deltaClass(delta)}`}>{delta === "-" ? "" : delta}</td>
                    <td className="py-[2px] text-right text-gray-400" title={linked.title}>{waiting ? "" : linked.text}</td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </ControlScroll>
    </CrmPanel>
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
    <ControlScroll>
      <table className="min-w-[860px]">
        <thead>
          <tr>
            <th>to do</th>
            <th>who</th>
            <th>action</th>
            <th>opened</th>
            <th>assignee</th>
            <th className="text-right">mark</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.key}>
              <td className="max-w-[16rem]">
                <p className="font-medium text-gray-200">{INBOX_TYPE_LABEL[item.type]}</p>
                <p className="truncate text-gray-500" title={item.what}>{item.what}</p>
              </td>
              <td className="max-w-[11rem] truncate text-gray-300" title={item.who}>{inboxWho(item)}</td>
              <td className="whitespace-nowrap">
                {item.link ? (
                  <a className="underline" href={item.link} target="_blank" rel="noreferrer">{item.action}</a>
                ) : (
                  <span>{item.action}</span>
                )}
              </td>
              <td className="whitespace-nowrap text-gray-500">
                <span title={item.openedAt}>{formatWhen(item.openedAt)}</span>
                {item.snoozeUntil && <span className="block" title={item.snoozeUntil}>snoozed → {formatWhen(item.snoozeUntil)}</span>}
                {item.closedAt && <span className="block" title={item.closedAt}>closed {formatWhen(item.closedAt)}</span>}
              </td>
              <td>
                <input
                  className="w-24"
                  defaultValue={item.assignee}
                  onBlur={(event) => onChange?.(item.key, { assignee: event.target.value })}
                  placeholder="nobody"
                  aria-label="assignee"
                />
              </td>
              <td className="whitespace-nowrap text-right">
                {onChange && (
                  <span className="inline-flex gap-1">
                    <button type="button" className="control-row-action" onClick={() => onChange(item.key, { status: "done" })}>done</button>
                    <button type="button" className="control-row-action" onClick={() => onChange(item.key, { status: "skipped" })}>skip</button>
                    <button type="button" className="control-row-action" onClick={() => onChange(item.key, { snoozeDays: 7 })}>snooze 7d</button>
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </ControlScroll>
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
  const pager = useClientPage(items, INBOX_PAGE);
  return (
    <div className="space-y-3">
      {waiting.map((note) => (
        <p key={note} className="border border-amber-300/40 p-2 text-xxs text-amber-300">{note}</p>
      ))}
      {items.length === 0 ? (
        <p className="text-xxs text-gray-400">Nothing in this tab.</p>
      ) : (
        <>
          <CompactInboxRows items={pager.slice} onChange={onChange} />
          <ControlPager
            page={pager.page}
            pageCount={pager.pageCount}
            total={pager.total}
            pageSize={pager.pageSize}
            onPage={pager.setPage}
          />
        </>
      )}
    </div>
  );
}

export function CrmAudiences() {
  const [audiences, setAudiences] = useState<Audience[] | null>(null);
  const [history, setHistory] = useState<DiscordWeekTotal[] | null>(null);
  const [mode, setMode] = useState<DiscordCountMode>("except");
  const [savedMode, setSavedMode] = useState<DiscordCountMode | null>(null);
  const [discordMessages, setDiscordMessages] = useState<number | null>(null);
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
      discordMessagesThisWeek?: number | null;
      holderRoleId: string;
      discordChannels: string[];
      discordChannelChoices: DiscordChannelChoice[] | null;
      discordHistory: DiscordWeekTotal[] | null;
      bounce?: { state: "waiting" | "unavailable" | "live"; coverage: string[]; sessionsSince?: string | null; funnel: BounceFunnelRow[] };
    }>("/api/admin/crm/audiences")
      .then((body) => {
        setAudiences(body.audiences);
        setSavedMode(body.discordMode);
        setDiscordMessages(typeof body.discordMessagesThisWeek === "number" ? body.discordMessagesThisWeek : null);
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
  const latest = nowWeek ? `Week starting ${nowWeek.weekStart} (Monday, UTC)${nowWeek.partial ? ", so far" : ""}. ` : "";
  const tiles: { label: string; source: Source; hint: string; value: number | null; delta: string; note?: string }[] = [
    {
      label: "players this week",
      source: "bounce",
      hint: `${latest}Wallets that played at least one Bounce game. Games played without a wallet connected aren't counted.`,
      value: nowWeek?.activeWalletPlayers ?? null,
      delta: statDelta(nowWeek?.activeWalletPlayers ?? null, previousWeek?.activeWalletPlayers ?? null),
    },
    {
      label: "back from last week",
      source: "bounce",
      hint: `${latest}Players this week who also played the week before.`,
      value: nowWeek?.returningWalletPlayers ?? null,
      delta: statDelta(nowWeek?.returningWalletPlayers ?? null, previousWeek?.returningWalletPlayers ?? null),
    },
    {
      label: "shop buyers",
      source: "bounce",
      hint: `${latest}Wallets that bought anything in the Bounce shop: characters, loot boxes or a season pass.`,
      value: nowWeek?.buyers ?? null,
      delta: statDelta(nowWeek?.buyers ?? null, previousWeek?.buyers ?? null),
    },
    {
      label: "first-time shop buyers",
      source: "bounce",
      hint: `${latest}Shop buyers who had never bought anything in the Bounce shop before. Not Saga Monke marketplace sales.`,
      value: nowWeek?.firstTimeBuyers ?? null,
      delta: statDelta(nowWeek?.firstTimeBuyers ?? null, previousWeek?.firstTimeBuyers ?? null),
    },
    {
      label: "holders chatting",
      source: "discord",
      hint: "Big number: holders (monke role) who posted at least once in a counted Discord channel this week. Underneath: all their counted messages this week, so each new message moves it by one. Message text is never stored.",
      value: byId.get("discord_contributors")?.count ?? null,
      delta: "-",
      note: savedMode && discordMessages !== null ? `${discordMessages} message${discordMessages === 1 ? "" : "s"} this week` : undefined,
    },
    {
      label: "X advocates",
      source: "signal",
      hint: "People who made an eligible post about Saga Monkes on X in the last 7 days, as found by MonkeSignal.",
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

  const tableRows = audiences ?? [];
  const audienceDeltas: Record<string, string> = {};
  if (history && history.length > 1) {
    audienceDeltas.discord_contributors = statDelta(history[0]?.contributors ?? null, history[1]?.contributors ?? null);
    audienceDeltas.returning_contributors = statDelta(history[0]?.returning ?? null, history[1]?.returning ?? null);
  }

  return (
    <section aria-label="CRM audiences">
      <p className="control-pin__lede mt-1">
        Weekly audience counts from Bounce, Discord holders, and MonkeSignal advocates. Scroll the tables; week deltas only show when both weeks have data.
      </p>
      {error && <p className="mt-2 border-2 border-red-400 px-3 py-2 text-xxs text-red-400">{error}</p>}

      <div className="control-pin mt-2">
        <div className="control-stats cols-6">
          {tiles.map((tile) => (
            <StripStat
              key={tile.label}
              label={tile.label}
              hint={tile.hint}
              source={tile.source}
              value={tile.value === null ? "–" : String(tile.value)}
              detail={tile.note ?? (tile.delta === "-" ? "" : `${tile.delta} vs last week`)}
              detailClass={tile.note ? "text-gray-300" : deltaClass(tile.delta)}
            />
          ))}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-2 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start">
        <div className="space-y-2">
          <BounceBoard state={bounce.state} coverage={bounce.coverage} sessionsSince={bounce.sessionsSince ?? null} funnel={bounce.funnel} />

          <details className="min-w-0 border-2 border-white bg-monke-bg p-3">
            <summary className="flex cursor-pointer items-center justify-between text-xxs">
              <span className="flex items-center gap-1.5 text-xs font-bold lowercase"><SourceIcon source="discord" />discord counting</span>
              <span className={savedMode ? "text-monke-green" : "text-amber-300"}>{savedMode ? "on" : "off"} · settings</span>
            </summary>
            <div className="mt-2 grid gap-3 text-xxs md:grid-cols-2">
              <div>
                <label className="block text-gray-300">
                  holder role id
                  <input
                    className="mt-1 w-full border border-white/20 bg-transparent px-2 py-1 text-white"
                    value={holderRoleId}
                    onChange={(event) => setHolderRoleId(event.target.value.trim())}
                    placeholder={HOLDER_ROLE_ID_DEFAULT}
                  />
                </label>
                <label className="mt-2 flex items-center gap-2 text-gray-200">
                  <input type="radio" name="discord-count-mode" checked={mode === "except"} onChange={() => setMode("except")} />
                  all public channels except…
                </label>
                <label className="mt-1 flex items-center gap-2 text-gray-200">
                  <input type="radio" name="discord-count-mode" checked={mode === "only"} onChange={() => setMode("only")} />
                  only these channels
                </label>
                <button type="button" className="monke-button mt-2" onClick={saveChannels}>save</button>
                {saved && <p className="mt-1 text-gray-300">{saved}</p>}
                <p className="mt-1 text-gray-500">Only holders are counted. Threads, bots and webhooks are ignored. Message text is never stored.</p>
              </div>
              <div>
                <p className="text-gray-400">{mode === "except" ? "tick channels to leave out" : "tick channels to count"}</p>
                {choices && choices.length > 0 && (
                  <ControlScroll className="mt-1 max-h-32">
                    <div className="border border-white/10 p-1.5">
                      {choices.map((choice) => (
                        <label key={choice.id} className="flex items-center gap-2 py-0.5 text-gray-200">
                          <input type="checkbox" checked={picked.includes(choice.id)} onChange={() => toggleChannel(choice.id)} />
                          <span className="truncate">{choice.name}</span>
                        </label>
                      ))}
                    </div>
                  </ControlScroll>
                )}
                {!choices && <p className="mt-1 text-gray-500">channel names are unavailable</p>}
                {choices && choices.length === 0 && <p className="mt-1 text-gray-500">channel names are waiting for Mechamonke</p>}
                {history && history.length > 0 && (
                  <table className="mt-2 w-full text-gray-300">
                    <thead className="text-gray-500"><tr><th className="text-left font-normal">week</th><th className="text-right font-normal">holders</th><th className="text-right font-normal">returning</th><th className="text-right font-normal">messages</th></tr></thead>
                    <tbody>
                      {history.slice(0, 6).map((week) => (
                        <tr key={week.week}><td>{shortDate(week.week)}</td><td className="text-right">{week.contributors}</td><td className="text-right">{week.returning}</td><td className="text-right">{week.messages}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </details>
        </div>

        {tableRows.length > 0 ? <AudienceBoard audiences={tableRows} deltas={audienceDeltas} /> : <p className="text-xxs text-gray-400">loading audiences…</p>}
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
    const toDo = visibleItems(source, now);
    const snoozed = source.filter(
      (item) => item.status === "todo" && item.snoozeUntil && new Date(item.snoozeUntil).getTime() > now.getTime(),
    );
    const done = source.filter((item) => item.status !== "todo");
    return { toDo, snoozed, done };
  }, [items]);

  const rows = tab === "todo" ? listed.toDo : tab === "snoozed" ? listed.snoozed : listed.done;
  const tiles = [
    { label: "to do", value: listed.toDo.length, hint: "ready to work", source: "signal" as Source },
    { label: "snoozed", value: listed.snoozed.length, hint: "hidden until date", source: "signal" as Source },
    { label: "done / skipped", value: listed.done.length, hint: "closed this period", source: "signal" as Source },
  ];

  return (
    <section aria-label="Weekly action inbox">
      <p className="control-pin__lede mt-1">
        Hand-action queue for the week: thank eligible X posts, decide community applications, and pick Studio creators to spotlight.
        Nothing here posts automatically — open the link, do the work, then mark done / skip / snooze.
      </p>
      {error && <p className="mt-2 border-2 border-red-400 px-3 py-2 text-xxs text-red-400">{error}</p>}

      <div className="control-pin mt-3">
        <div className="control-stats cols-3">
          {tiles.map((tile) => (
            <StripStat
              key={tile.label}
              label={tile.label}
              source={tile.source}
              hint={tile.hint}
              value={String(tile.value)}
            />
          ))}
        </div>
      </div>

      <div className="control-tabs mt-4 items-center" aria-label="Inbox views">
        <button type="button" aria-pressed={tab === "todo"} onClick={() => setTab("todo")}>to do ({listed.toDo.length})</button>
        <button type="button" aria-pressed={tab === "snoozed"} onClick={() => setTab("snoozed")}>snoozed ({listed.snoozed.length})</button>
        <button type="button" aria-pressed={tab === "done"} onClick={() => setTab("done")}>done ({listed.done.length})</button>
        <span className="ml-auto text-xxs text-gray-500">rebuilt daily from stored data · paginated in place</span>
      </div>

      <CrmPanel className="mt-3">
        <InboxBoard items={rows} waiting={tab === "todo" ? waiting : []} onChange={onChange} />
      </CrmPanel>
    </section>
  );
}
