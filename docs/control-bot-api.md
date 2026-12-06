# Control bot API (Discord `/admin`)

New private API for Mecha Monke. **New files only** under `src/pages/api/bot/` and `utils/botApi*`.

## Env vars (names only)

| Name | Notes |
|---|---|
| `CONTROL_BOT_KEY` | 32+ random characters; same value as Mecha Monke |
| `OPERATOR_DISCORD_IDS` | Two partner Discord user IDs, comma-separated |

Everything else (MonkeSignal, MonkeVision, Bounce, Mongo) Control already has.

## Auth

- `Authorization: Bearer CONTROL_BOT_KEY`
- `x-operator-id: <Discord user id>` must be listed in `OPERATOR_DISCORD_IDS`

## Routes

- `GET /api/bot/summary/health`
- `GET /api/bot/summary/signal` — MonkeSignal `status` + `jobs` (`paused` = `emergencyPaused`; polls = `jobs[].type === "poll"`)
- `GET /api/bot/summary/credits` — spend from `status.usage`; caps from `settings.settings.*BudgetMicroUsd`
- `GET /api/bot/summary/approvals`
- `GET /api/bot/summary/merits`
- `GET /api/bot/summary/bounce`
- `POST /api/bot/pause/signal` `{ "reason": "..." }`

Resume is not offered here. Resume stays in Monke Control.
