// The MonkeMerits API guide shown on the dashboard's "api docs" tab.
// Keep in step with monkemerits-front (src/app/api/v1, docs/API.md).

export const API_BASE = "https://merits.sagamonkes.com/api/v1";

export interface Param {
  name: string;
  in: "path" | "query";
  required?: boolean;
  description: string;
}

export interface Endpoint {
  method: "GET";
  path: string;
  summary: string;
  scope: "public" | "discord";
  params: Param[];
  example: string; // path + query to show in the curl example
  response: string;
  errors: string[];
  notes?: string[];
}

export const USER_SHAPE = `{
  "matricaId": "96f2ce26-45ab-413d-a50b-2179bef254c0",
  "username": "Reijo",            // can be null: many holders never set one
  "score": 755,
  "rank": 47,                     // users with the same score share a rank
  "monkes": { "total": 1, "unlisted": 1 },
  "hasDiscord": true,
  "hasWaveDrop": true,
  "movement": {                   // null until there's history
    "rank": 3,                    // places climbed since "since" (negative = fell)
    "score": 25,                  // merits gained since then
    "since": "2026-11-22"         // normally a week ago
  },
  "bonuses": {
    "head": 0, "fur": 0, "clothing": 0, "mouth": 0, "eyes": 0, "wave": 0,
    "unlisted": 150, "genesis": 50, "squatch": 25, "datCats": 25,
    "seekers": 100, "trifecta": 200, "discord": 200
  }
}`;

export const MONKE_SHAPE = `{
  "mint": "Gxt7KaJJxC5uoX1D3TUFxZa8zynFPmaD5HZ4jmcrabS6",
  "number": 5545,
  "listed": false,
  "image": "https://arweave.net/…/5545.png",
  "traits": {
    "background": "Saga", "clothing": "Event Fleece", "eyes": "SolShades",
    "fur": "Cherry Blossom", "head": "Trainer Cap", "mouth": "None",
    "wave": null
  }
}`;

export const ENDPOINTS: Endpoint[] = [
  {
    method: "GET",
    path: "/status",
    summary: "When the scores were last recalculated, and whether an update is running now. Cheap: use it to decide when to refresh a cache.",
    scope: "public",
    params: [],
    example: "/status",
    response: `{ "lastUpdated": "2026-11-29T18:31:16.427Z", "updating": false }`,
    errors: [],
    notes: ["Scores are recalculated about once a day; an update takes about 30 minutes, with updating: true meanwhile."],
  },
  {
    method: "GET",
    path: "/leaderboard",
    summary: "Users by score, highest first, a page at a time.",
    scope: "public",
    params: [
      { name: "page", in: "query", description: "Page number, from 1. Default 1." },
      { name: "limit", in: "query", description: "Users per page, 1 to 100. Default 25." },
      { name: "search", in: "query", description: "Part of a username, any case, up to 50 characters. Matched as plain text." },
    ],
    example: "/leaderboard?page=1&limit=10",
    response: `{
  "page": 1,
  "limit": 10,
  "total": 65699,                 // users matching (all of them without search)
  "lastUpdated": "2026-11-29T18:31:16.427Z",
  "users": [ <user>, … ]
}`,
    errors: [],
  },
  {
    method: "GET",
    path: "/users/{matricaId}",
    summary: "One user's score, rank and bonuses, by Matrica user id (the matricaId in leaderboard results).",
    scope: "public",
    params: [
      { name: "matricaId", in: "path", required: true, description: "The user's Matrica id." },
      { name: "include", in: "query", description: "monkes: also list the Monkes they hold (traits, image, listed)." },
    ],
    example: "/users/96f2ce26-45ab-413d-a50b-2179bef254c0?include=monkes",
    response: `{
  "user": <user>,
  "monkes": [ <monke>, … ],       // only with include=monkes
  "lastUpdated": "2026-11-29T18:31:16.427Z"
}`,
    errors: ["400 bad_request: not a valid id", "404 not_found: no MonkeMerits record for this user"],
  },
  {
    method: "GET",
    path: "/climbers",
    summary: "Holders who climbed the most places over the last week, biggest climb first.",
    scope: "public",
    params: [{ name: "limit", in: "query", description: "How many, 1 to 50. Default 10." }],
    example: "/climbers?limit=5",
    response: `{
  "lastUpdated": "2026-11-29T18:31:16.427Z",
  "users": [ <user>, … ]          // each with movement
}`,
    errors: [],
    notes: ["Rank history started on 2026-11-29, so for the first week \"since\" is the first day recorded."],
  },
  {
    method: "GET",
    path: "/discord/{discordId}",
    summary: "The user who linked this Discord account on the MonkeMerits site. Used by MechaMonke.",
    scope: "discord",
    params: [
      { name: "discordId", in: "path", required: true, description: "Discord user id (the long number)." },
      { name: "include", in: "query", description: "monkes: also list their Monkes." },
    ],
    example: "/discord/123456789012345678",
    response: `{
  "user": <user>,
  "lastUpdated": "2026-11-29T18:31:16.427Z",
  "discordVerified": true
}`,
    errors: [
      "403 forbidden: the key doesn't have the discord scope",
      "404 not_linked: nobody linked this Discord account",
      "409 ambiguous: linked to more than one user (from before the login fix)",
    ],
    notes: [
      "Never give a third party a key with the discord scope: it tells them who owns which Discord account.",
      "discordVerified is false for links made before the 2026-11-29 login fix, when the site didn't check who was linking. Fine for showing a score; require true for anything with a reward.",
    ],
  },
];

export const COMMON_ERRORS: [string, string, string][] = [
  ["400", "bad_request", "A malformed id"],
  ["401", "missing_key", "No Authorization header"],
  ["401", "invalid_key", "Unknown or revoked key"],
  ["403", "forbidden", "The key can't use this endpoint"],
  ["404", "not_found / not_linked", "Nothing for that id"],
  ["429", "rate_limited", "Over the key's per-minute limit: wait Retry-After seconds"],
  ["500", "server_error", "Something broke on our side"],
];

export const RATE_HEADERS: [string, string][] = [
  ["X-RateLimit-Limit", "Requests allowed per minute"],
  ["X-RateLimit-Remaining", "Requests left this minute"],
  ["X-RateLimit-Reset", "When the minute ends (Unix seconds)"],
  ["Retry-After", "Only on 429: seconds to wait"],
];
