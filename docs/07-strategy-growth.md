# 07 Strategy growth

Three cards read totals Monke Control already stores. Every other card says
**data not available yet**. This screen does not call MonkeVision or SocialData,
and it does not start a paid lookup.

## Measured now

| Card | Reading | Coverage |
| --- | --- | --- |
| Saga sales | Count of stored `sales` records with a signature | Oldest and newest stored `createdAt`, UTC |
| MonkeMerits holders | `GET /api/admin/merits` holders total | `scoresUpdatedAt`, UTC |
| Eligible stored events | MonkeSignal admin `status` `eligibleEvents` | `lastSuccessfulRun`, UTC. This is not unique advocates. |

A failed read stays “data not available yet” with coverage not available. A
zero is a real stored total.

## Still not available

Unique active advocates, new advocates, consistent advocates, retained
advocates, website referrals, Bounce plays, Bounce purchases, and campaign
conversions. MonkeSignal’s admin status does not return those advocate
counts, and this screen does not derive them.

PFP observation summaries stay off this screen.
