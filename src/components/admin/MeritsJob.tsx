import { useEffect, useState } from "react";
import Link from "next/link";

// What a running MonkeMerits update reports (merits_status.running, written
// by merits-back as it goes)
export interface RunningJob {
  job: string;
  startedAt: string;
  progress?: {
    step?: string;
    lookups?: { done: number; total: number } | null;
    snapshot?: { phase: "mints" | "owners"; found?: number; done?: number; total?: number };
    at?: string;
  };
}

export const JOB_NAMES: Record<string, string> = { all: "full update", leaderboard: "score recalculation", "full-check": "full check", "seeker-snapshot": "seeker snapshot" };

// The steps each job goes through, in order, as merits-back names them
const STEPS: Record<string, string[]> = {
  all: ["control", "monkes", "squatchs", "genesis", "datcats", "listed", "discord", "seekers", "bounce", "bounceplay", "signal", "syncs", "scores"],
  "full-check": ["control", "monkes", "squatchs", "genesis", "datcats", "listed", "discord", "seekers", "bounce", "bounceplay", "signal", "syncs", "scores"],
  "seeker-snapshot": ["seekerSnapshot", "seekers", "scores"],
  leaderboard: ["scores"],
};
const STEP_NAMES: Record<string, string> = {
  monkes: "saga monkes", squatchs: "solsquatch", genesis: "genesis tokens", datcats: "datcats", listed: "listings", discord: "discord roles",
  control: "listed or not", seekerSnapshot: "reading the chain", seekers: "seeker wallets", bounce: "bounce merits", bounceplay: "bounce games", signal: "signal (x posts)", syncs: "wallet syncs", cleanup: "tidy up", scores: "scores",
};
// About how many activated Seekers there are, for the snapshot's first phase
// (the chain doesn't say until it has all been read); 121,927 on 5 Dec 2026
const SEEKERS_ABOUT = 122_000;
// No progress reported for this long: something is probably wrong
const STALE_MS = 10 * 60_000;

const n = (x: number) => x.toLocaleString("en-GB");
const dur = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

// How far the current step is: { done, total, text } where it can be counted
function measure(p: RunningJob["progress"]): { done: number; total: number; text: string } | null {
  if (!p?.step) return null;
  const s = p.snapshot;
  if (p.step === "seekerSnapshot" && s) {
    if (s.phase === "mints") return { done: s.found ?? 0, total: Math.max(SEEKERS_ABOUT, s.found ?? 0), text: `${n(s.found ?? 0)} seekers found of about ${n(SEEKERS_ABOUT)}` };
    return { done: s.done ?? 0, total: s.total ?? 0, text: `wallets for ${n(s.done ?? 0)} of ${n(s.total ?? 0)} seekers` };
  }
  const l = p.lookups;
  if (p.step === "control" && l && l.total) return { done: l.done, total: l.total, text: `${n(l.done)} of ${n(l.total)} listed monkes traced to who listed them` };
  if (l && l.total) return { done: l.done, total: l.total, text: `${n(l.done)} of ${n(l.total)} wallets asked on matrica` };
  return null;
}

// The full picture of a running job, for the updates page
export function JobProgress({ running, reachable = true }: { running: RunningJob; reachable?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(t);
  }, []);

  const steps = STEPS[running.job] ?? [];
  // "preorders" is a quick tidy-up at the start of the Seeker work: show it as that
  const step = running.progress?.step === "preorders" ? "seekers" : running.progress?.step;
  const at = steps.indexOf(step ?? "");
  const m = measure(running.progress);

  // Time left on the current step, from how fast it has gone since this
  // page started watching it (needs 20 seconds of readings)
  const key = `${running.startedAt}:${step}:${running.progress?.snapshot?.phase ?? ""}`;
  const [first, setFirst] = useState<{ key: string; done: number; at: number } | null>(null);
  const done = m?.done ?? null;
  useEffect(() => {
    if (done == null) return;
    setFirst((f) => (!f || f.key !== key || done < f.done ? { key, done, at: Date.now() } : f));
  }, [key, done]);
  const eta =
    m && first && first.key === key && m.done > first.done && now - first.at >= 20_000 ? (m.total - m.done) / ((m.done - first.done) / (now - first.at)) : null;
  const pct = m && m.total ? Math.min(100, Math.floor((m.done / m.total) * 100)) : null;
  const quietFor = now - new Date(running.progress?.at ?? running.startedAt).getTime();
  const stale = quietFor > STALE_MS;

  return (
    <div className="job-progress">
      <div className="job-progress__head">
        <span className="job-progress__pulse" aria-hidden />
        <b>{JOB_NAMES[running.job] ?? running.job} running</b>
        <span className="text-gray-400"> · {dur(now - new Date(running.startedAt).getTime())} so far</span>
      </div>

      {steps.length > 0 && (
        <ol className="job-progress__steps">
          {steps.map((s, i) => (
            <li key={s} className={i < at ? "is-done" : i === at ? "is-now" : undefined}>
              {i < at ? "✓ " : ""}
              {STEP_NAMES[s] ?? s}
            </li>
          ))}
          <li className={step && at === -1 ? "is-now" : undefined}>publish</li>
        </ol>
      )}

      <div className="job-progress__now">
        now: <b>{step ? STEP_NAMES[step] ?? step : "starting"}</b>
        {m ? ` · ${m.text}` : ""}
        {eta != null ? ` · about ${dur(eta)} left on this step` : ""}
      </div>
      <div className={`job-progress__bar${pct == null ? " is-busy" : ""}`} role="progressbar" aria-valuenow={pct ?? undefined} aria-valuemin={0} aria-valuemax={100}>
        <span style={pct == null ? undefined : { width: `${pct}%` }} />
      </div>

      {!reachable && <p className="job-progress__warn">Can&apos;t reach the status right now: the server or its database may be down. Check Coolify.</p>}
      {reachable && stale && (
        <p className="job-progress__warn">
          No progress reported for {dur(quietFor)}. If this stays, the server may have stopped: check merits-back in Coolify (a restart ends the job, and it can be run again).
        </p>
      )}
    </div>
  );
}

// A small "running" pill for the header, on every Control page
export function JobPill() {
  const [running, setRunning] = useState<RunningJob | null>(null);
  useEffect(() => {
    let stop = false;
    const load = () =>
      fetch("/api/admin/merits")
        .then((r) => (r.ok ? r.json() : null))
        .then((b) => !stop && b && setRunning(b.running ?? null))
        .catch(() => {});
    load();
    const t = setInterval(load, 30_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);
  if (!running) return null;
  const m = measure(running.progress);
  const step = running.progress?.step === "preorders" ? "seekers" : running.progress?.step;
  return (
    <Link href="/admin?tab=updates" className="job-pill" title="see the update">
      <span className="job-progress__pulse" aria-hidden />
      {JOB_NAMES[running.job] ?? running.job}
      {step ? ` · ${STEP_NAMES[step] ?? step}` : ""}
      {m && m.total ? ` · ${Math.min(100, Math.floor((m.done / m.total) * 100))}%` : ""}
    </Link>
  );
}

// Plain words for a failed request to start a job
export function startError(status: number, fallback: string): string {
  if (status === 409) return "An update is already running. It's shown above; start this when it has finished.";
  if (status === 502 || status === 503 || status === 504) return "Couldn't reach merits-back (the update server). It may be down or restarting: check it in Coolify, then try again.";
  return fallback;
}
