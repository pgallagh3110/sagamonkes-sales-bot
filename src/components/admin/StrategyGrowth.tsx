import { useEffect, useState } from "react";
import {
  projectGrowthCards,
  type MeritsReading,
  type ReadingState,
  type SignalCountReading,
  type StoredSales,
} from "../../../utils/growthReadings";
import { StripStat, type Source } from "./CrmSource";

const PENDING_PLAIN: Record<string, { what: string; waiting: string }> = {
  unique_active_advocates: { what: "different people posting about Saga Monkes on X in a period", waiting: "MonkeSignal history over longer periods (this week's figure is on audiences → X advocates)" },
  new_advocates: { what: "people posting about Saga Monkes on X for the first time", waiting: "MonkeSignal history over longer periods" },
  consistent_advocates: { what: "people posting on at least 3 different days", waiting: "MonkeSignal daily history" },
  retained_advocates: { what: "advocates who keep posting from one period to the next", waiting: "MonkeSignal history (this week vs last is on audiences → X advocates, posted again)" },
  website_referrals: { what: "visits to our websites that came from a campaign link", waiting: "tracking links on the websites" },
  bounce_plays: { what: "Bounce games played because of a campaign", waiting: "campaign tracking in Bounce (weekly players are already on audiences → bounce weekly)" },
  bounce_purchases: { what: "Bounce shop purchases because of a campaign", waiting: "campaign tracking in Bounce (weekly buyers are already on audiences → bounce weekly)" },
  campaign_conversions: { what: "sign-ups or purchases we can credit to a specific campaign", waiting: "tracking links and an agreed way to credit campaigns" },
};

const SHOWN: Record<string, { label: string; source: Source; hint: string }> = {
  saga_sales: { label: "Saga Monke sales recorded", source: "saga", hint: "Every Saga Monke marketplace sale recorded by the sales bot, all time (dates below). Not Bounce shop purchases." },
  monkemerits_holders: { label: "holders in MonkeMerits", source: "merits", hint: "Wallets holding at least one Saga Monke, according to MonkeMerits' latest holder scores." },
  eligible_stored_events: { label: "X posts found by MonkeSignal", source: "signal", hint: "Eligible X posts about Saga Monkes that MonkeSignal has stored, all time. One person can make many posts, so this isn't a count of people. People are under audiences → X advocates." },
};

const PENDING: ReadingState<never> = { state: "pending" };

function readyNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function StrategyGrowth() {
  const [sales, setSales] = useState<ReadingState<StoredSales>>(PENDING);
  const [merits, setMerits] = useState<ReadingState<MeritsReading>>(PENDING);
  const [signal, setSignal] = useState<ReadingState<SignalCountReading>>(PENDING);

  useEffect(() => {
    let cancelled = false;
    const load = async <T,>(path: string, accept: (body: unknown) => T | null): Promise<ReadingState<T>> => {
      try {
        const response = await fetch(path);
        const body: unknown = await response.json().catch(() => null);
        const value = response.ok ? accept(body) : null;
        return value ? { state: "ready", value } : { state: "unavailable" };
      } catch {
        return { state: "unavailable" };
      }
    };

    void load<StoredSales>("/api/admin/growth", (body) => {
      if (!body || typeof body !== "object") return null;
      const record = body as { count?: unknown; oldest?: unknown; newest?: unknown };
      const count = readyNumber(record.count);
      if (count === null) return null;
      return {
        count,
        oldest: typeof record.oldest === "string" ? record.oldest : null,
        newest: typeof record.newest === "string" ? record.newest : null,
      };
    }).then((next) => {
      if (!cancelled) setSales(next);
    });

    void load<MeritsReading>("/api/admin/merits", (body) => {
      if (!body || typeof body !== "object") return null;
      const record = body as { totals?: { holders?: unknown }; scoresUpdatedAt?: unknown };
      const holders = readyNumber(record.totals?.holders);
      if (holders === null) return null;
      return {
        holders,
        scoresUpdatedAt: typeof record.scoresUpdatedAt === "string" ? record.scoresUpdatedAt : null,
      };
    }).then((next) => {
      if (!cancelled) setMerits(next);
    });

    void load<SignalCountReading>("/api/admin/monkesignal/status", (body) => {
      if (!body || typeof body !== "object") return null;
      const record = body as { eligibleEvents?: unknown; lastSuccessfulRun?: unknown };
      const eligibleEvents = readyNumber(record.eligibleEvents);
      if (eligibleEvents === null) return null;
      return {
        eligibleEvents,
        lastSuccessfulRun: typeof record.lastSuccessfulRun === "string" ? record.lastSuccessfulRun : null,
      };
    }).then((next) => {
      if (!cancelled) setSignal(next);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const cards = projectGrowthCards({ sales, merits, signal });
  const measured = cards.filter((card) => SHOWN[card.key]);
  const notYet = cards.filter((card) => !SHOWN[card.key]);

  return (
    <section aria-label="Strategy growth">
      <p className="control-pin__lede mt-1">
        Snapshot of measured growth inputs Monke Control already holds. Cards without a live source stay in pending — this page does not invent week-over-week deltas.
      </p>
      <div className="control-pin mt-2">
        <div className="control-stats cols-3">
          {measured.map((card) => {
            const shown = SHOWN[card.key];
            return (
              <StripStat
                key={card.key}
                label={shown.label}
                source={shown.source}
                hint={shown.hint}
                value={card.valueLabel}
                detail={card.coverage}
              />
            );
          })}
        </div>
      </div>
      {notYet.length > 0 && (
        <details className="mt-4 border-2 border-white bg-monke-bg p-3 text-xxs">
          <summary className="cursor-pointer text-xs font-bold lowercase text-gray-300">pending ({notYet.length})</summary>
          <table className="mt-2 w-full text-xxs">
            <thead className="text-gray-500">
              <tr><th className="py-1 text-left font-normal">measure</th><th className="py-1 text-left font-normal">what it counts</th><th className="py-1 text-left font-normal">waiting on</th></tr>
            </thead>
            <tbody>
              {notYet.map((card) => {
                const plain = PENDING_PLAIN[card.key];
                return (
                  <tr key={card.key} className="border-t border-white/10">
                    <td className="py-1 pr-3 text-gray-200">{card.name}</td>
                    <td className="py-1 pr-3 text-gray-400">{plain?.what ?? card.definition}</td>
                    <td className="py-1 text-amber-300/80">{plain?.waiting ?? "not connected yet"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}
