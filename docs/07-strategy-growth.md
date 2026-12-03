# 07 Strategy growth

Started. The Monke Control screen lists the growth KPIs and shows
**data not available yet** for every one of them.

This page does not call MonkeSignal, MonkeVision, SocialData, or any other
external service. It does not spend credits. Wiring a real reading is a later
change and still needs the owner’s approval before any paid lookup.

## KPI list

Definitions match the MonkeSignal measurement contract. A null value is the
honest state until that source is connected.

| Key | What it will mean | Intended source |
| --- | --- | --- |
| unique_active_advocates | Distinct eligible participant IDs active in the selected UTC period | MonkeSignal measured events |
| new_advocates | Eligible participants not observed in the comparison history | MonkeSignal measured events |
| consistent_advocates | Eligible participants active on at least three distinct UTC days | MonkeSignal measured events |
| retained_advocates | Eligible participants also present in the comparison history | MonkeSignal measured events |
| saga_sales | Attributed Saga Monke sale events, not inferred from posts | An approved sales contract |
| website_referrals | Privacy-reviewed campaign referral sessions | An approved referral contract |
| bounce_plays | Attributed first-party Bounce play events | An approved Bounce contract |
| bounce_purchases | Attributed first-party Bounce purchase events | An approved Bounce contract |
| campaign_conversions | Conversions supported by an approved attribution contract | An approved attribution contract |

PFP observation summaries (recognised changes, observed retention days, and
coverage gaps) stay out of this screen. They are not a substitute for the
rows above, and this page does not invent them.

## Screen

Monke Control → strategy → growth.

Each card shows the KPI name, the sentence “data not available yet”, and the
definition. There is no number, chart, or refresh button, because a refresh
would imply a live call.
