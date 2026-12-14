// Where a MonkeDance season stands on a given day. Shared by the dashboard and
// the tests; the site applies the same rule with the visitor's own date.
//   off        switched off
//   live       on, and today is within its dates (an empty date means no limit)
//   scheduled  on, but its start is still to come: it goes live by itself
//   ended      on, but its end has passed

export interface Season {
  on: boolean;
  from: string | null; // YYYY-MM-DD, inclusive
  to: string | null;
}
export type SeasonState = "off" | "live" | "scheduled" | "ended";

export function seasonState(s: Season | undefined, today: string): SeasonState {
  if (!s?.on) return "off";
  if (s.from && today < s.from) return "scheduled";
  if (s.to && today > s.to) return "ended";
  return "live";
}

// today's date as YYYY-MM-DD in the viewer's time zone
export const todayLocal = () => new Date().toLocaleDateString("en-CA");
