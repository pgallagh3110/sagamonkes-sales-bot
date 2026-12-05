import { useEffect, useState } from "react";
import {
  projectGrowthCards,
  type MeritsReading,
  type ReadingState,
  type SignalCountReading,
  type StoredSales,
} from "../../../utils/growthReadings";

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
  const headline = cards.slice(0, 6).map((card) => ({
    key: card.key,
    name: card.name,
    value: card.valueLabel,
  }));

  return (
    <section aria-label="Strategy growth">
      <p className="control-pin__lede mt-1">
        Snapshot of measured growth inputs Monke Control already holds. Cards without a live source stay marked disconnected — this page does not invent week-over-week deltas.
      </p>
      <div className="mt-3 grid gap-3 md:grid-cols-3 xl:grid-cols-6">
        {headline.map((card) => (
          <article key={card.key} className="border border-white/15 p-3">
            <div className="text-xxs text-gray-400">{card.name}</div>
            <div className="mt-1 text-lg font-semibold text-white">{card.value}</div>
          </article>
        ))}
      </div>
      <details className="mt-3 border border-white/15 p-3">
        <summary className="cursor-pointer text-xxs text-gray-300">ⓘ about these numbers</summary>
        <p className="mt-2 max-w-2xl text-xxs text-gray-400">
          Saga sales, MonkeMerits holders, and eligible stored events are read from
          records Monke Control already has. Every other card stays disconnected.
          This page does not call MonkeVision or SocialData.
        </p>
      </details>
      <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {cards.map((card) => (
          <article key={card.key} className="border border-white/15 p-3">
            <div className="text-xxs lowercase text-gray-400">{card.name}</div>
            <div className={`mt-2 text-base font-bold ${card.measured ? "text-white" : "text-amber-300"}`}>
              {card.valueLabel}
            </div>
            <p className="mt-2 text-xxs leading-relaxed text-gray-500">{card.definition}</p>
            <p className="mt-2 text-xxs text-gray-600">{card.coverage}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
