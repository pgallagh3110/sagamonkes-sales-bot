// A copy of MonkeSignal's src/server/domain/discoveryTerms.ts, so Control can
// check search terms as they're typed. MonkeSignal checks them again on save;
// keep the two in step.

export interface DiscoveryTerms {
  phrases: string[];
  accounts: string[];
}

export const DEFAULT_DISCOVERY: DiscoveryTerms = {
  phrases: ["Saga Monkes", "Saga Monke", "sagamonkes"],
  accounts: ["sagamonkes"],
};

export const DISCOVERY_LIMITS = { phrases: 25, accounts: 10, phraseLength: 40, queryLength: 480 };
// Too general on their own: they'd find (and pay for) posts about other things
export const BLOCKED_PHRASES = ["bounce", "saga", "monke", "monkes", "monk", "monkey", "monkeys", "nft", "nfts", "solana", "seeker", "phone", "game"];

const PHRASE = /^[A-Za-z0-9]+( [A-Za-z0-9]+)*$/;
const HANDLE = /^[A-Za-z0-9_]{1,15}$/;

// "a, b ,, c" -> ["a", "b", "c"]; accounts lose a leading @; spaces tidied
export function parseList(input: string, kind: "phrases" | "accounts"): string[] {
  return input
    .split(",")
    .map((s) => s.trim().replace(/\s+/g, " "))
    .map((s) => (kind === "accounts" ? s.replace(/^@/, "") : s))
    .filter(Boolean);
}

const quote = (p: string) => (p.includes(" ") ? `"${p}"` : p);

// The two searches, with stable stream ids so their checkpoints carry on
export function discoveryStreams(d: DiscoveryTerms) {
  const notFrom = d.accounts.map((a) => `-from:${a}`).join(" ");
  return [
    { streamId: "saga-phrase", query: `(${d.phrases.map(quote).join(" OR ")}) ${notFrom}` },
    { streamId: "saga-mention", query: `(${d.accounts.map((a) => `@${a}`).join(" OR ")}) ${notFrom}` },
  ];
}

// What's wrong with a pair of lists ([] = fine)
export function discoveryProblems(d: DiscoveryTerms): string[] {
  const problems: string[] = [];
  const check = (list: string[], kind: "phrases" | "accounts") => {
    const max = DISCOVERY_LIMITS[kind];
    if (!Array.isArray(list) || list.length === 0) problems.push(`Add at least one ${kind === "phrases" ? "phrase" : "account"}`);
    else if (list.length > max) problems.push(`At most ${max} ${kind}`);
    const seen = new Set<string>();
    for (const item of list ?? []) {
      const key = String(item).toLowerCase();
      if (seen.has(key)) problems.push(`"${item}" is listed twice`);
      seen.add(key);
      if (kind === "phrases") {
        if (!PHRASE.test(item) || item.length < 4 || item.length > DISCOVERY_LIMITS.phraseLength) problems.push(`"${item}": a phrase is 4 to ${DISCOVERY_LIMITS.phraseLength} letters, numbers and single spaces`);
        else if (BLOCKED_PHRASES.includes(key)) problems.push(`"${item}" is too general on its own`);
      } else if (!HANDLE.test(item)) problems.push(`"${item}": an account is an X handle (letters, numbers, _; up to 15)`);
    }
  };
  check(d.phrases, "phrases");
  check(d.accounts, "accounts");
  if (!problems.length) {
    for (const s of discoveryStreams(d)) if (s.query.length > DISCOVERY_LIMITS.queryLength) problems.push(`The ${s.streamId === "saga-phrase" ? "phrase" : "account"} search is too long for X (${s.query.length} of ${DISCOVERY_LIMITS.queryLength} characters)`);
  }
  return problems;
}

// (lists are validated to letters, numbers, _ and spaces; anything else is escaped anyway)
const escape = (s: string) => s.replace(/[^A-Za-z0-9_ ]/g, (c) => `\\${c}`);

// Does a post's text say one of the phrases? (any case; spaces optional,
// so "Saga Monkes" also matches "SagaMonkes"; whole words only)
export function phraseMatcher(phrases: string[]): RegExp {
  const parts = phrases.map((p) => p.split(" ").map(escape).join("\\s*"));
  return new RegExp(`(?<![A-Za-z0-9])(?:${parts.join("|")})(?![A-Za-z0-9])`, "i");
}

// Does it tag one of the accounts?
export function accountMatcher(accounts: string[]): RegExp {
  return new RegExp(`(?<![A-Za-z0-9_])@(?:${accounts.map(escape).join("|")})(?![A-Za-z0-9_])`, "i");
}
