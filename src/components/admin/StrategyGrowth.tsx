import { useEffect, useState } from "react";
import {
  projectGrowthCards,
  type MeritsReading,
  type ReadingState,
  type SignalCountReading,
  type StoredSales,
} from "../../../utils/growthReadings";
import { StripStat, type Source } from "./CrmSource";

const SHOWN: Record<string, { label: string; source: Source; hint: string }> = {
  saga_sales: { label: "Saga Monke sales recorded", source: "saga", hint: "Every Saga Monke marketplace sale recorded by the sales bot, all time (dates below). Not Bounce shop purchases." },
  monkemerits_holders: { label: "holders in MonkeMerits", source: "merits", hint: "Wallets holding at least one Saga Monke, according to MonkeMerits' latest holder scores." },
  eligible_stored_events: { label: "X posts found by MonkeSignal", source: "signal", hint: "Eligible X posts about Saga Monkes that MonkeSignal has stored, all time. One person can make many posts, so this isn't a count of people. People are under audiences → X advocates." },
};


const PENDING: ReadingState<never> = { state: "pending" };

function readyNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function StrategyGrowth({ title }: { title: string }) {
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
      <div className="control-pin">
        <h2>{title}</h2>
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
          <summary className="cursor-pointer text-xs font-bold lowercase text-gray-300">{notYet.length} more measures planned, not connected yet</summary>
          <ul className="mt-2 grid gap-x-4 gap-y-0.5 md:grid-cols-2">
            {notYet.map((card) => (
              <li key={card.key} className="text-gray-500"><span className="text-gray-300">{card.name}</span>: {card.definition}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
