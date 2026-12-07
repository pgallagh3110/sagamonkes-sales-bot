import { useEffect, useState, type ReactNode } from "react";
import { CrmPanel, Hint, StripStat } from "./CrmSource";

// monkemerits → community: how the holder community is doing on merits, from
// the summary merits-back saves after every update (the same numbers as the
// website's /stats and Mecha Monke). Headline numbers first; the merit table
// and daily history below, side by side.

interface Bucket { label: string; holders: number }
interface Current {
  asOf: string;
  rulesVersion: number;
  holders: number;
  earners: number;
  allListed: number;
  unscored: number;
  monkes: { held: number; unlisted: number; listed: number };
  score: { total: number; mean: number; median: number; p90: number; max: number; buckets: Bucket[] };
  meritsAvailable: number;
  categoryBreadth: { categories: number; holders: number }[];
  categories: { key: string; merits: number; holders: number; pct: number }[];
  rules: { id: string; label: string; category: string; points: number; holders: number; pct: number; counted?: boolean }[];
  coverage: { discordLinked: number; discordVerified: number; xLinked: number };
}
interface Day {
  day: string;
  rulesVersion: number;
  holders: number;
  earners: number;
  medianScore: number;
  meanScore: number;
  categories: { key: string; pct: number; holders: number }[];
}

const CATEGORY_NAMES: Record<string, string> = { collector: "collector", saga_family: "saga family", bounce: "bounce", signal: "signal", community: "community" };
const catName = (k: string) => CATEGORY_NAMES[k] ?? k.replace(/_/g, " ");
const n = (v: number) => v.toLocaleString("en-GB");
const share = (part: number, of: number) => (of ? Math.round((part / of) * 1000) / 10 : 0);
const pctText = (holders: number, pct: number) => (holders > 0 && pct < 0.1 ? "<0.1%" : `${pct}%`);

// The latest day at least `days` before the newest one, for "vs last week"
function before(history: Day[], days: number): Day | null {
  const last = history.at(-1);
  if (!last) return null;
  const cutoff = new Date(Date.parse(`${last.day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  return history.filter((d) => d.day <= cutoff).at(-1) ?? null;
}

const change = (now: number, then: number | undefined, unit = "") =>
  then === undefined ? "" : now === then ? "same as last week" : `${now > then ? "+" : ""}${n(now - then)}${unit} vs last week`;

export default function MeritsStatsPanel({ pin }: { pin: (children: ReactNode) => ReactNode }) {
  const [data, setData] = useState<{ current: Current | null; history: Day[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/admin/merits-stats")
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
        setData(body);
      })
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <>{pin(<p className="text-xs text-red-400">{error}</p>)}</>;
  if (!data) return <>{pin(<p className="text-xs">loading…</p>)}</>;
  const s = data.current;
  if (!s) {
    return <>{pin(<p className="text-xs text-gray-400">No stats yet: merits-back saves them after its next update (needs monkemeritsDataUpdate #18 deployed).</p>)}</>;
  }

  const week = before(data.history, 7);
  // Merits grouped by category, in the categories' order
  const catOrder = Object.keys(CATEGORY_NAMES);
  const rank = (k: string) => (catOrder.includes(k) ? catOrder.indexOf(k) : catOrder.length);
  const rules = [...s.rules].sort((a, b) => rank(a.category) - rank(b.category));
  const weekCat = (key: string) => week?.categories.find((c) => c.key === key);
  const asOf = new Date(s.asOf).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

  return (
    <div>
      {pin(
        <>
          <div className="control-stats cols-4">
            <StripStat label="holders" value={n(s.holders)} source="merits" detail={change(s.holders, week?.holders)}
              hint="Matrica profiles holding at least one Saga Monke, listed or not: everyone on the leaderboard." />
            <StripStat label="earning merits" value={`${share(s.earners, s.holders)}%`} source="merits"
              detail={change(s.earners, week?.earners, " holders")}
              hint={`${n(s.earners)} holders keep at least one Monke unlisted. ${n(s.allListed)} have every Monke listed and score 0.`} />
            <StripStat label="median score" value={n(s.score.median)} source="merits" detail={change(s.score.median, week?.medianScore)}
              hint={`Average ${n(s.score.mean)}, top 10% from ${n(s.score.p90)}, highest ${n(s.score.max)}. Zero scores included.`} />
            <StripStat label="monkes unlisted" value={`${share(s.monkes.unlisted, s.monkes.held)}%`} source="merits"
              detail={`${n(s.monkes.listed)} listed of ${n(s.monkes.held)}`}
              hint="Saga Monkes held by holders that are in a personal wallet, not on a marketplace, in a pool, on loan or locked up." />
          </div>
          <div className="control-stats cols-4 mt-3">
            <StripStat label="discord linked" value={n(s.coverage.discordLinked)} source="discord" detail={`${share(s.coverage.discordLinked, s.holders)}% of holders · ${n(s.coverage.discordVerified)} verified`}
              hint="Holders who linked Discord on the merits site, so /merits knows them. Not the same as having the Discord holder role." />
            <StripStat label="x linked" value={n(s.coverage.xLinked)} source="signal" detail={`${share(s.coverage.xLinked, s.holders)}% of holders`}
              hint="Holders who linked X on the merits site. Signal merits can only count posts from these accounts: not linked is not the same as not posting." />
            <StripStat label="3+ categories" value={n(s.categoryBreadth.filter((b) => b.categories >= 3).reduce((t, b) => t + b.holders, 0))} source="merits"
              detail={`of ${s.categories.length} categories`}
              hint="Holders earning merits in three or more categories: a measure of breadth across the ecosystem. Useful before setting thresholds for recognition roles." />
            <StripStat label="as of" value={asOf} source="merits" detail={`points table v${s.rulesVersion} · ${s.meritsAvailable} merits`}
              hint="When the update these numbers come from finished (UTC). They change after every update, every 6 hours." />
          </div>
        </>,
      )}

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <CrmPanel title="categories" icon="merits">
          <table className="w-full border-collapse text-xxs">
            <thead>
              <tr className="text-left text-gray-400"><th className="py-1">category</th><th className="py-1 text-right">merits</th><th className="py-1 text-right">holders</th><th className="py-1 text-right">share</th><th className="py-1 text-right">last week</th></tr>
            </thead>
            <tbody>
              {s.categories.map((c) => {
                const then = weekCat(c.key);
                return (
                  <tr key={c.key} className="border-t border-white/10">
                    <td className="py-1">{catName(c.key)}</td>
                    <td className="py-1 text-right">{c.merits}</td>
                    <td className="py-1 text-right">{n(c.holders)}</td>
                    <td className="py-1 text-right text-monke-green">{pctText(c.holders, c.pct)}</td>
                    <td className="py-1 text-right text-gray-500">{then ? `${Math.round(then.pct * 10) / 10}%` : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-xxs text-gray-500">holders with at least one merit in the category.</p>
          <h4 className="mt-3 text-xxs lowercase text-gray-400">daily (last 14 days)</h4>
          <table className="mt-1 w-full border-collapse text-xxs">
            <thead>
              <tr className="text-left text-gray-400"><th className="py-1">day</th><th className="py-1 text-right">holders</th><th className="py-1 text-right">earning</th><th className="py-1 text-right">median</th><th className="py-1 text-right">table</th></tr>
            </thead>
            <tbody>
              {data.history.slice(-14).reverse().map((d, i, rows) => (
                <tr key={d.day} className="border-t border-white/10">
                  <td className="py-1">{d.day}</td>
                  <td className="py-1 text-right">{n(d.holders)}</td>
                  <td className="py-1 text-right">{n(d.earners)}</td>
                  <td className="py-1 text-right">{n(d.medianScore)}</td>
                  <td className={`py-1 text-right ${rows[i + 1] && rows[i + 1].rulesVersion !== d.rulesVersion ? "text-amber-300" : "text-gray-500"}`}>
                    {rows[i + 1] && rows[i + 1].rulesVersion !== d.rulesVersion ? (
                      <Hint text="The points table changed this day: scores before and after aren't directly comparable." align="right">v{d.rulesVersion} ⓘ</Hint>
                    ) : `v${d.rulesVersion}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.history.length < 8 && <p className="mt-2 text-xxs text-gray-500">daily history started when the stats were added; week-on-week changes appear after 7 days.</p>}
        </CrmPanel>

        <CrmPanel title="every merit" icon="merits">
          <table className="w-full border-collapse text-xxs">
            <thead>
              <tr className="text-left text-gray-400"><th className="py-1">merit</th><th className="py-1 text-right">points</th><th className="py-1 text-right">holders</th><th className="py-1 text-right">share</th></tr>
            </thead>
            <tbody>
              {rules.map((r, i) => (
                <tr key={r.id} className={`border-t ${i && rules[i - 1].category !== r.category ? "border-white/40" : "border-white/10"}`}>
                  <td className="py-1"><span className="text-gray-500">{catName(r.category)} · </span>{r.label}</td>
                  <td className="py-1 text-right">{r.points}</td>
                  <td className="py-1 text-right">{r.counted === false ? "–" : n(r.holders)}</td>
                  <td className="py-1 text-right text-monke-green">{r.counted === false ? <span className="text-amber-300">next update</span> : pctText(r.holders, r.pct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xxs text-gray-500">holders the merit gave points to at the last update. &ldquo;next update&rdquo;: added since, nobody checked yet.</p>
        </CrmPanel>
      </div>
    </div>
  );
}
