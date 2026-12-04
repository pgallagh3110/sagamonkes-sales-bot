import { useCallback, useEffect, useState } from "react";
import type { Audience } from "../../../utils/crmAudiences";
import type { DiscordWeekTotal } from "../../../utils/crmSources";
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
  if (audience.count === null) return audience.availability === "waiting" ? "waiting for source" : "unknown";
  return String(audience.count);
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
          <p className="mt-2 text-xxs text-gray-500">unlinked: {audience.unknownLabel}</p>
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
  const [channels, setChannels] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(() => {
    adminApi<{ audiences: Audience[]; discordChannels: string[]; discordHistory: DiscordWeekTotal[] | null }>("/api/admin/crm/audiences")
      .then((body) => {
        setAudiences(body.audiences);
        setChannels(body.discordChannels.join(", "));
        setHistory(Array.isArray(body.discordHistory) ? body.discordHistory : null);
      })
      .catch((reason: Error) => setError(reason.message));
  }, []);
  useEffect(load, [load]);

  const saveChannels = async () => {
    setSaved(null);
    const channelIds = channels.split(/[\s,]+/).map((id) => id.trim()).filter(Boolean);
    try {
      await adminApi("/api/admin/crm/discord", {
        method: "PUT",
        body: JSON.stringify({ channelIds }),
      });
      setSaved(channelIds.length === 0 ? "Recording is off." : "Channels saved.");
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn't save channels.");
    }
  };

  return (
    <section aria-label="CRM audiences">
      <p className="max-w-2xl text-sm text-gray-400">
        Each audience shows its rule, its period, its count, and how much is unlinked.
        A missing source stays unknown. Bounce and Studio stay waiting until their own feeds exist.
      </p>
      {error && <p className="mt-3 text-xxs text-red-300">{error}</p>}
      <div className="mt-4 max-w-xl border border-white/15 p-3">
        <p className="text-xxs text-gray-400">Discord channels to count. Empty means nothing is recorded.</p>
        <p className="mt-2 text-xxs text-gray-500">Threads are not counted. Choose public channels only.</p>
        <input
          className="mt-2 w-full border border-white/20 bg-transparent px-2 py-1 text-xxs text-white"
          value={channels}
          onChange={(event) => setChannels(event.target.value)}
          placeholder="channel ids, separated by commas"
        />
        <button type="button" className="monke-button mt-2" onClick={saveChannels}>save channels</button>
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
