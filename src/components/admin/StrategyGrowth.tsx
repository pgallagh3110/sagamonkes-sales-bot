import { GROWTH_KPIS, GROWTH_UNAVAILABLE } from "../../../utils/strategyGrowth";

export function StrategyGrowth() {
  return (
    <section aria-label="Strategy growth">
      <p className="max-w-2xl text-sm text-gray-400">
        None of these readings are connected. This page does not call MonkeSignal,
        MonkeVision, SocialData, or any other external service.
      </p>
      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {GROWTH_KPIS.map((kpi) => (
          <article key={kpi.key} className="border border-white/15 p-3">
            <div className="text-xxs lowercase text-gray-400">{kpi.name}</div>
            <div className="mt-2 text-base font-bold text-amber-300">{GROWTH_UNAVAILABLE}</div>
            <p className="mt-2 text-xxs leading-relaxed text-gray-500">{kpi.definition}</p>
            <p className="mt-2 text-xxs text-gray-600">{kpi.source}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
