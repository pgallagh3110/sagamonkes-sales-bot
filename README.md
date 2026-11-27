# Saga Monkes Sales Bot

A Next.js app on Vercel that posts Saga Monke **sales** and **listings** to
Discord, and **Bounce** mints to Telegram and Discord.

Originally based on Helius's [discord-sales-bot](https://github.com/Tidelaw/discord-sales-bot).

## How it works

### Saga Monke sales and listings: `/api/activity`

Saga Monkes are compressed NFTs (cNFTs), and all of them live in one Merkle
tree: `2uH9TkmYkAKGrK7EPnd4Y7JVYswpQ2aED9deMn8QoYVy` (collection
`GokAiStXz2Kqbxwz2oqzfEXuUhE7aXySmBGEP7uejKXF`). Every sale or listing on any
marketplace updates that tree, so the bot reads the tree via Helius instead of
relying on a marketplace API.

Each run:

1. Takes a run lock in MongoDB, so overlapping triggers can't double-post.
2. Fetches tree transactions newer than the last one it handled (the cursor,
   stored in `monke_state`).
3. Has Helius parse them, keeping `NFT_SALE` and `NFT_LISTING` events (in
   practice, Tensor).
4. For each event: checks it's a Saga Monke, downloads the image, claims the
   record in MongoDB, then posts:
   - **Sales** go to `DISCORD_WEBHOOK` and are stored in `sales`.
   - **Listings** go to `DISCORD_WEBHOOK_2` with traits and trait-role pings,
     and are stored in `listings`.

Rules:

- **No post without an image.** Images are downloaded and uploaded as files,
  so embeds never break later. If an image isn't available yet, the item is
  retried on later runs (up to 12), then skipped.
- **Listing cooldown.** The same Monke isn't posted again within
  `LISTING_COOLDOWN_HOURS` (default 6) of its last posted listing.
- **First run** (no cursor yet) only posts the last hour, so it doesn't flood
  the channel.
- A run stops starting new items 35 seconds in. The next run continues from
  the cursor.

Dry run (posts and writes nothing):

```
/api/activity?dryRun=true&lookbackHours=72
```

`/api/listings` runs the same handler, kept so old callers still work.

### Other routes

| Route | What it does | Trigger |
|---|---|---|
| `/api/topsales` | Top 12 Saga Monke sales of the last 24h to `DISCORD_WEBHOOK` | Daily cron |
| `/api/bounce-webhook` | Bounce mints (MPL Core) to Telegram and `BOUNCE_DISCORD_WEBHOOK` | Helius raw webhook |
| `/api/bounce-report` | 12h summary of Bounce mints to Telegram | Cron (needs one set up) |

## Triggers

| Trigger | Target | Purpose |
|---|---|---|
| Helius **enhanced** webhook on the Saga Monke tree, types `NFT_SALE` and `NFT_LISTING` | `/api/activity` | Real-time posts |
| External cron (EasyCron), every 15 min | `/api/activity` | Backstop if a webhook delivery is missed |
| External cron, daily | `/api/topsales` | Daily top sales |
| Helius **raw** webhook | `/api/bounce-webhook` | Bounce mints |

The request body is ignored by `/api/activity`, so any trigger just tells it to
catch up. Vercel cron isn't used because it needs the Pro plan.

## Environment variables

| Variable | Used by | Notes |
|---|---|---|
| `HELIUS_KEY` | activity, bounce-webhook | Helius API key |
| `MONGODB_URI` | everything | |
| `DISCORD_WEBHOOK` | activity (sales), topsales | Sales channel |
| `DISCORD_WEBHOOK_2` | activity (listings) | Listings channel |
| `COLLECTION` | activity, topsales | Tag stored on sales; topsales filters on it, so keep it set |
| `LISTING_COOLDOWN_HOURS` | activity | Optional, default `6` |
| `LOGO_URL` | all Discord posts | Optional footer logo, default `https://sagamonkes-sales-bot.vercel.app/logo.png` |
| `BOUNCE_DISCORD_WEBHOOK` | bounce-webhook | |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | bounce-webhook, bounce-report | |

Trait-role pings for listings are set in `utils/traits.ts` (the `role` field
for each trait value).

## MongoDB collections

| Collection | Contents |
|---|---|
| `sales` | Posted Saga Monke sales (unique on `signature`). `status` is `claimed` until posted |
| `listings` | Posted Saga Monke listings (unique on `signature`) |
| `listing_cooldowns` | Per-Monke cooldown expiry |
| `sales_pending` | Image retry attempts for sales and listings |
| `monke_state` | Cursor (`saga-monke-sales-cursor`) and run lock (`saga-monke-run-lock`) |
| `bounce_mints` | Bounce mints, used for de-duplication and the 12h report |

A record stuck at `status: "claimed"` means a run died between claiming and
posting. It won't be posted automatically.

## Running locally

1. `npm install`
2. Create `.env.local` with the variables above (at least `HELIUS_KEY` and
   `MONGODB_URI`).
3. `npm run dev`, then try the dry run:
   `http://localhost:3000/api/activity?dryRun=true&lookbackHours=72`

A real (non-dry) run against your production database and webhooks will post to
the live channels.

Vercel's Node.js version must be one Vercel still supports (the code is tested locally on 24.x).
