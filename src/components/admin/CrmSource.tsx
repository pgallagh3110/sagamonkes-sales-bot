import type { ReactNode } from "react";

/** Where a number comes from. Each gets a small icon so the source is visible at a glance. */
export type Source = "bounce" | "saga" | "merits" | "signal" | "discord";

export const SOURCE_NAMES: Record<Source, string> = {
  bounce: "Bounce (game)",
  saga: "Saga Monkes sales (sales bot)",
  merits: "MonkeMerits (holder records)",
  signal: "MonkeSignal (X posts)",
  discord: "Discord (Mechamonke)",
};

export function SourceIcon({ source, className = "h-3 w-3" }: { source: Source; className?: string }) {
  const label = SOURCE_NAMES[source];
  switch (source) {
    case "saga":
      return (
        <svg viewBox="0 0 16 16" className={`${className} shrink-0`} aria-label={label}>
          <title>{label}</title>
          <circle cx="8" cy="8" r="7.5" fill="#00FFB2" />
          <text x="8" y="11.6" textAnchor="middle" fontSize="10.5" fontWeight="700" fontFamily="sans-serif" fill="#121212">S</text>
        </svg>
      );
    case "bounce":
      return (
        <svg viewBox="0 0 16 16" className={`${className} shrink-0`} aria-label={label}>
          <title>{label}</title>
          <circle cx="8" cy="5.5" r="4" fill="#f472b6" />
          <path d="M2 14.5h12" stroke="#f472b6" strokeWidth="1.5" strokeLinecap="round" />
          <path d="M5 11.5h6" stroke="#f472b6" strokeWidth="1" strokeLinecap="round" opacity="0.6" />
        </svg>
      );
    case "merits":
      return (
        <svg viewBox="0 0 16 16" className={`${className} shrink-0`} aria-label={label}>
          <title>{label}</title>
          <path d="M8 1l2.1 4.4 4.9.6-3.6 3.3.9 4.8L8 11.8 3.7 14.1l.9-4.8L1 6l4.9-.6z" fill="#fbbf24" />
        </svg>
      );
    case "signal":
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-label={label}>
          <title>{label}</title>
          <path fill="#e5e7eb" d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z" />
        </svg>
      );
    case "discord":
      return (
        <svg viewBox="0 0 16 16" className={`${className} shrink-0`} aria-label={label}>
          <title>{label}</title>
          <path d="M3 3.5C4.5 2.6 6 2.3 6.5 2.3l.4.8h2.2l.4-.8c.5 0 2 .3 3.5 1.2 1.2 2 1.8 4.3 1.7 7.2-1.2 1-2.6 1.6-3.7 1.9l-.8-1.2c.5-.2 1-.4 1.4-.7l-.3-.3c-2 1-4.6 1-6.6 0l-.3.3c.4.3.9.5 1.4.7l-.8 1.2c-1.1-.3-2.5-.9-3.7-1.9-.1-2.9.5-5.2 1.7-7.2z" fill="#818cf8" />
          <circle cx="6" cy="8" r="1.1" fill="#121212" />
          <circle cx="10" cy="8" r="1.1" fill="#121212" />
        </svg>
      );
  }
}

/** Hover (or keyboard focus) shows an explanation box. Plain CSS, no delay like the browser's title tooltip. */
export function Hint({ text, children, align = "left", className = "" }: { text: ReactNode; children: ReactNode; align?: "left" | "right"; className?: string }) {
  return (
    <span className={`group relative inline-flex min-w-0 cursor-help items-center ${className}`} tabIndex={0}>
      {children}
      <span
        role="tooltip"
        className={`pointer-events-none absolute top-full z-30 mt-1 hidden w-72 whitespace-normal border border-white/25 bg-[#121212] p-2 text-left text-xxs font-normal normal-case leading-relaxed tracking-normal text-gray-200 shadow-lg group-hover:block group-focus:block ${align === "right" ? "right-0" : "left-0"}`}
      >
        {text}
      </span>
    </span>
  );
}
