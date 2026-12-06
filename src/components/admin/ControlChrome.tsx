import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";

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
  const ref = useRef<HTMLDivElement>(null);
  useFitToWindow(ref);
  return (
    <div ref={ref} className={`control-scroll${tall ? " control-scroll--tall" : ""} ${className}`.trim()}>
      {children}
    </div>
  );
}

const MIN_TABLE_HEIGHT = 240;

/** Px of a CSS length variable on .control (e.g. --control-offset), or a fallback. */
function controlVar(name: string, fallback: number): number {
  const root = document.querySelector(".control");
  const value = root ? parseFloat(getComputedStyle(root).getPropertyValue(name)) : NaN;
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Sizes a scrolling table box so all of it can be on screen at once: the room
 * left below it when the page is at the top, or, if it sits too low for that,
 * the whole visible area between the pinned bars and the footer.
 */
function useFitToWindow(ref: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const fit = () => {
      const header = controlVar("--control-offset", 68);
      const footer = controlVar("--control-footer", 48);
      const pin = document.querySelector<HTMLElement>(".control-pin");
      const pinned = pin && getComputedStyle(pin).position === "sticky" ? pin.offsetHeight : 0;
      // Leave room for a pager or panel edge under the table
      const below = box.nextElementSibling?.classList.contains("control-pager") ? 64 : 28;
      const top = box.getBoundingClientRect().top + window.scrollY;
      const fromTop = window.innerHeight - footer - top - below;
      const visible = window.innerHeight - header - pinned - footer - below - 16;
      const height = fromTop >= MIN_TABLE_HEIGHT ? fromTop : Math.max(MIN_TABLE_HEIGHT, visible);
      box.style.maxHeight = `${Math.round(height)}px`;
    };
    // Scrolling over a box that's partly off screen moves the page first,
    // until the whole box is in view; then the rows scroll
    const wheel = (event: WheelEvent) => {
      if (event.deltaY === 0 || event.ctrlKey) return;
      const rect = box.getBoundingClientRect();
      const header = controlVar("--control-offset", 68);
      const footer = controlVar("--control-footer", 48);
      const pin = document.querySelector<HTMLElement>(".control-pin");
      const pinned = pin && getComputedStyle(pin).position === "sticky" ? pin.offsetHeight : 0;
      const hiddenBelow = rect.bottom - (window.innerHeight - footer);
      const hiddenAbove = header + pinned - rect.top;
      const step = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      if (step > 0 && hiddenBelow > 1) {
        event.preventDefault();
        window.scrollBy(0, Math.min(step, hiddenBelow));
      } else if (step < 0 && hiddenAbove > 1) {
        event.preventDefault();
        window.scrollBy(0, Math.max(step, -hiddenAbove));
      }
    };
    box.addEventListener("wheel", wheel, { passive: false });
    fit();
    window.addEventListener("resize", fit);
    // Content above can load later and push the box down
    const watch = new ResizeObserver(fit);
    const content = box.closest(".control-content") ?? document.body;
    watch.observe(content);
    return () => {
      box.removeEventListener("wheel", wheel);
      window.removeEventListener("resize", fit);
      watch.disconnect();
    };
  }, [ref]);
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
