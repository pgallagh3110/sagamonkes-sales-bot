import { useCallback, useEffect, useState } from "react";
import type { Audience, BounceFunnelRow } from "../../../utils/crmAudiences";
import { HOLDER_ROLE_ID_DEFAULT, type DiscordChannelChoice, type DiscordCountMode, type DiscordWeekTotal } from "../../../utils/crmSources";
import type { InboxItem } from "../../../utils/crmInbox";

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

function funnelCell(value: number | null): string {
  return value === null ? "not yet" : String(value);
}

export function BounceBoard({
  state,
  coverage,
  funnel,
}: {
  state: "waiting" | "unavailable" | "live";
  coverage: string[];
  funnel: BounceFunnelRow[];
}) {
  return (
    <div className="mt-4 max-w-3xl border border-white/15 p-3">
      <p className="text-xxs text-gray-400">new wallet players, then who came back, then buyers</p>
      {coverage.map((sentence) => (
        <p key={sentence} className="mt-2 text-xxs text-gray-300">{sentence}</p>
      ))}
      {state === "waiting" && <p className="mt-2 text-xxs text-amber-300">waiting for source</p>}
      {state === "unavailable" && <p className="mt-2 text-xxs text-amber-300">unavailable</p>}
      {funnel.map((row) => (
        <p key={row.weekStart} className="mt-2 text-xxs text-gray-200">
          {row.weekStart}{row.partial ? " partial" : ""}: {funnelCell(row.newWalletPlayers)} new wallet players, {funnelCell(row.returnedNextWeek)} returned next week, {funnelCell(row.buyers)} buyers
        </p>
      ))}
    </div>
  );
}

export function AudienceBoard({ audiences }: { audiences: Audience[] }) {
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {audiences.map((audience) => (
        <article key={audience.id} className="border border-white/15 p-3">
          <div className="text-xxs lowercase text-gray-400">{audience.name}</div>
          <div className={`mt-2 text-base font-bold ${audience.count === null ? "text-amber-300" : "text-white"}`}>
            {countLabel(audience)}
          </div>
          <p className="mt-2 text-xxs leading-relaxed text-gray-300">{audience.rule}</p>
          <p className="mt-2 text-xxs text-gray-500">{audience.period}</p>
          {audience.unknownLabel !== "not yet" && audience.unknownLabel !== "unavailable" && (
            <p className="mt-2 text-xxs text-gray-500">unlinked: {audience.unknownLabel}</p>
          )}
          <p className="mt-2 text-xxs text-gray-600">{audience.ruleVersion} · {audience.coverage}</p>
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
        <p key={note} className="border border-amber-300/40 p-3 text-xxs text-amber-300">{note}</p>
      ))}
      {items.length === 0 ? <p className="text-xxs text-gray-400">Nothing to do.</p> : null}
      {items.map((item) => (
        <article key={item.key} className="border border-white/15 p-3 text-xxs">
          <div className="font-bold text-white">{item.what}</div>
          <p className="mt-2 text-gray-300">who: {item.who}</p>
          <p className="mt-1 text-gray-400">why: {item.why}</p>
          <p className="mt-1 text-gray-400">do: {item.action}</p>
          {item.link ? (
            <a className="mt-2 inline-block text-white underline" href={item.link} target="_blank" rel="noreferrer">
              open
            </a>
          ) : (
            <p className="mt-2 text-gray-500">no link until the source exists</p>
          )}
          <label className="mt-3 block text-gray-500">
            assignee
            <input
              className="mt-1 block w-full border border-white/20 bg-transparent px-2 py-1 text-white"
              defaultValue={item.assignee}
              onBlur={(event) => onChange?.(item.key, { assignee: event.target.value })}
            />
          </label>
          {onChange ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="monke-button" onClick={() => onChange(item.key, { status: "done" })}>done</button>
              <button type="button" className="monke-button" onClick={() => onChange(item.key, { status: "skipped" })}>skip</button>
              <button type="button" className="monke-button" onClick={() => onChange(item.key, { snoozeDays: 7 })}>snooze 7 days</button>
            </div>
          ) : null}
        </article>
      ))}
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
  const [bounce, setBounce] = useState<{ state: "waiting" | "unavailable" | "live"; coverage: string[]; funnel: BounceFunnelRow[] }>({
    state: "waiting",
    coverage: [],
    funnel: [],
  });

  const load = useCallback(() => {
    adminApi<{
      audiences: Audience[];
      discordMode: DiscordCountMode | null;
      holderRoleId: string;
      discordChannels: string[];
      discordChannelChoices: DiscordChannelChoice[] | null;
      discordHistory: DiscordWeekTotal[] | null;
      bounce?: { state: "waiting" | "unavailable" | "live"; coverage: string[]; funnel: BounceFunnelRow[] };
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

  return (
    <section aria-label="CRM audiences">
      <p className="max-w-2xl text-sm text-gray-400">
        Each audience shows its rule, its period, its count, and how much is unlinked.
        A missing source stays unknown. Bounce and Studio stay waiting until their own feeds exist.
      </p>
      {error && <p className="mt-3 text-xxs text-red-300">{error}</p>}
      <div className="mt-4 max-w-xl border border-white/15 p-3">
        <p className="text-xxs text-gray-400">
          {savedMode ? "Discord counting is on." : "Recording is off until you save a mode."}
        </p>
        <p className="mt-2 text-xxs text-gray-500">
          Threads are not counted. A message counts only for holders. A channel only staff can see is never counted.
        </p>
        <label className="mt-3 block text-xxs text-gray-300">
          Holder role
          <input
            className="mt-1 w-full border border-white/20 bg-transparent px-2 py-1 text-xxs text-white"
            value={holderRoleId}
            onChange={(event) => setHolderRoleId(event.target.value.trim())}
            placeholder={HOLDER_ROLE_ID_DEFAULT}
          />
        </label>
        <label className="mt-3 flex items-center gap-2 text-xxs text-gray-200">
          <input type="radio" name="discord-count-mode" checked={mode === "except"} onChange={() => setMode("except")} />
          All public channels except…
        </label>
        <label className="mt-2 flex items-center gap-2 text-xxs text-gray-200">
          <input type="radio" name="discord-count-mode" checked={mode === "only"} onChange={() => setMode("only")} />
          Only these channels
        </label>
        <p className="mt-3 text-xxs text-gray-400">
          {mode === "except" ? "Leave these out." : "Count these."} Names come from Mechamonke.
        </p>
        {choices === null && <p className="mt-2 text-xxs text-gray-500">Channel names are unavailable.</p>}
        {choices && choices.length === 0 && <p className="mt-2 text-xxs text-gray-500">Channel names are waiting for Mechamonke.</p>}
        {choices && choices.length > 0 && (
          <div className="mt-2 max-h-52 overflow-auto border border-white/10 p-2">
            {choices.map((choice) => (
              <label key={choice.id} className="flex items-center gap-2 py-1 text-xxs text-gray-200">
                <input
                  type="checkbox"
                  checked={picked.includes(choice.id)}
                  onChange={() => toggleChannel(choice.id)}
                />
                <span>{choice.name}{choice.kind === "voice" ? " (voice)" : ""}</span>
              </label>
            ))}
          </div>
        )}
        <button type="button" className="monke-button mt-2" onClick={saveChannels}>save mode</button>
        {saved && <p className="mt-2 text-xxs text-gray-300">{saved}</p>}
        {history && history.length > 0 && (
          <div className="mt-3 border-t border-white/10 pt-3">
            <p className="text-xxs text-gray-400">older weeks</p>
            {history.map((week) => (
              <p key={week.week} className="mt-1 text-xxs text-gray-300">
                {week.week}: {week.contributors} contributors, {week.returning} returning, {week.messages} messages
              </p>
            ))}
          </div>
        )}
      </div>
      <BounceBoard state={bounce.state} coverage={bounce.coverage} funnel={bounce.funnel} />
      <div className="mt-4">
        {audiences ? <AudienceBoard audiences={audiences} /> : <p className="text-xxs text-gray-400">loading audiences…</p>}
      </div>
    </section>
  );
}

export function CrmInbox() {
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [waiting, setWaiting] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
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

  return (
    <section aria-label="Weekly action inbox">
      <p className="max-w-2xl text-sm text-gray-400">
        Generated once a day from stored records. Nothing here posts, spends, or sends a message.
        Skip stays quiet for 30 days. Closed items leave after 90 days.
      </p>
      {error && <p className="mt-3 text-xxs text-red-300">{error}</p>}
      <div className="mt-4">
        {items ? <InboxBoard items={items} waiting={waiting} onChange={onChange} /> : <p className="text-xxs text-gray-400">loading the inbox…</p>}
      </div>
    </section>
  );
}
