import { useEffect, useMemo, useState, type ReactNode } from "react";

/** Short relative/absolute timestamp for dense Control lists. */
export function formatWhen(iso?: string | null): string {
  if (!iso) return "—";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "—";
  const ms = Date.now() - at.getTime();
  const sec = Math.round(ms / 1000);
  if (sec < 0) {
    // Still to come, e.g. a retry: "in 9m"
    const ahead = -sec;
    if (ahead < 60) return "in under 1m";
    if (ahead < 3600) return `in ${Math.round(ahead / 60)}m`;
    if (ahead < 86400) return `in ${Math.round(ahead / 3600)}h`;
    return `in ${Math.round(ahead / 86400)}d`;
  }
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.round(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.round(sec / 3600)}h ago`;
  if (sec < 86400 * 7) return `${Math.round(sec / 86400)}d ago`;
  return at.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ControlScroll({
  children,
  tall = false,
  className = "",
}: {
  children: ReactNode;
  tall?: boolean;
  className?: string;
}) {
  return (
    <div className={`control-scroll${tall ? " control-scroll--tall" : ""} ${className}`.trim()}>
      {children}
    </div>
  );
}

export function ControlPager({
  page,
  pageCount,
  total,
  pageSize,
  onPage,
}: {
  page: number;
  pageCount: number;
  total: number;
  pageSize: number;
  onPage: (next: number) => void;
}) {
  if (total <= pageSize) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="control-pager">
      <span>
        {from}–{to} of {total}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="monke-button"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          prev
        </button>
        <span>
          {page}/{pageCount}
        </span>
        <button
          type="button"
          className="monke-button"
          disabled={page >= pageCount}
          onClick={() => onPage(page + 1)}
        >
          next
        </button>
      </div>
    </div>
  );
}

/** Client-side page slice with pager; clamps/resets when the list shrinks or is replaced. */
export function useClientPage<T>(items: T[], pageSize: number) {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));

  useEffect(() => {
    setPage(1);
  }, [items, pageSize]);

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  const slice = useMemo(() => {
    const start = (page - 1) * pageSize;
    return items.slice(start, start + pageSize);
  }, [items, pageSize, page]);

  return {
    page,
    pageCount,
    total: items.length,
    pageSize,
    slice,
    setPage,
  };
}

/** Narrow hover tip that stays on-screen (max ~12rem). Prefer over native title. */
export function ControlTip({
  tip,
  children,
}: {
  tip: string;
  children: ReactNode;
}) {
  return (
    <span className="control-tip">
      {children}
      <span className="control-tip__bubble" role="tooltip">
        {tip}
      </span>
    </span>
  );
}
