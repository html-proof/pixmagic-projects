# Product Analytics (/product-analytics)

How far each product reaches shoppers and what they do with it: seen in a list, opened, added to
cart, taken to checkout, bought; where those shoppers came from; and each product's sales beside
them. Built 2026-12-06 on the storefront pixel the Shopping Funnel already uses (docs/kpis.md
"Shopping Funnel page"), so it adds no tracking of its own beyond list impressions.

- Page: `apps/web/src/app/(app)/product-analytics/page.tsx`, components in
  `apps/web/src/components/productReach/`. Menu: under More reports, beside the Shopping Funnel, for
  whoever sees the funnel.
- API: `GET /workspaces/:ws/stores/:storeId/analytics/product-reach` (`apps/api/src/routes/productReach.ts`).
- Report: `packages/core/src/reports/productReach.ts`. Maths and words: `packages/shared/src/productReach.ts`.

## What is measured, and what isn't

Everything is measured; nothing is estimated, modelled or scaled up.

- **A visit** is one shopper's browser on one store-local day, with analytics consent (Shopify's
  customer privacy). Shoppers who decline aren't counted, so the real numbers are higher.
- **Shoppers reached** is distinct tracked *browsers* that saw the product in a list or opened its
  page in the dates. It is measured reach of tracked browsers, never called people: one person on two
  devices is two, and there is no cross-device identity.
- **Seen in lists (impressions)**: the pixel's `product_list_viewed`, sent for Shopify's
  `collection_viewed` and `search_submitted` with the products the list held (by handle). Counted as
  visits that saw it (`listed`) and lists in all (`impressions`). Home-page sections, recommendation
  blocks and theme sliders send no Shopify event, so they aren't impressions.
- **Page views**: each opening of the product page (`funnel_product_visits.views`), and visits that
  opened it (`viewed`). Before view counts were kept, only the visits are known.
- **Orders, items, sales** come from the store's Shopify orders (`order_sales`, as Top products:
  net sales after discounts and returns, before tax and shipping), every order whether tracked or
  not. They are shown beside visit figures and never divided by them.

| Figure | Formula |
| --- | --- |
| Opened from lists (click-through) | Visits that saw it in a list and opened it ÷ visits that saw it in a list |
| Conversion | Visits that bought it ÷ visits that opened it (tracked visits only) |
| View to cart | Visits that added it on its page ÷ visits that opened it |
| Left in cart (abandoned) | Visits that added it and didn't complete a checkout holding it |
| Engaged | Visits that opened it and added it, went to checkout, or went on to another page ÷ visits that opened it |
| Exit rate | Visits whose last page was its page, without buying ÷ visits that opened it |
| Bounce rate | Visits that landed on its page and left from it with no other page ÷ visits that landed on it |
| Came back | Browsers that opened it on two or more days in the dates |

## Recorded from when

Each figure is shown for dates that include a day it was recorded on, and the page says from which
day (`history`); for dates entirely before, it is null ("Not recorded", "—"), never 0.

- Visits: from the pixel's install (`visitsHistoryStart`).
- Quick adds, checkouts and purchases per product, traffic sources: `cartsFrom` (pixel v2, 2026-10-24).
- Page view counts and list impressions: `viewsFrom` / `listedFrom`, from this release's API, and
  for impressions only once the updated pixel is released to each app (`shopify app deploy`,
  docs/shopify-setup.md). Until then "Seen in lists" says so.
- Paid or not for visits: `mediumFrom` (`funnel_visits.medium`, this release). Before it, Google,
  Facebook and Instagram visits include their ad clicks; orders always had their medium.

## Sources

Visits and orders are grouped by one channel (`reachChannel`): the traffic source word with its
medium. Paid (a UTM medium such as cpc, a Google, TikTok or Microsoft click id): Google Ads (Google,
YouTube), Meta ads (Facebook, Instagram), Other ads. Unpaid: Google Search, Bing, Facebook,
Instagram, Other social media, Email campaigns, WhatsApp, Direct, Other websites; Not recorded.
Visits use the pixel's first arrival of the visit; orders, Shopify's record of the customer's last
visit before ordering (`orders.traffic_source/_medium`). Shopify gives no product-level attribution
beyond that, and no ad platform's figures are mixed in.

## Filters

Dates (every dashboard preset and custom dates), collection (`products.collections`, membership as
of the last catalog read), one product (`?product=<handle>`: its own page), traffic source, device,
new or returning, country (the Shopping Funnel's filter, narrowing visit figures), and UTM campaign
(narrowing orders only: visits carry no campaign). Sales need "View product performance", sources
"View traffic sources", campaigns "View conversion attribution" too; without them they are left out
of the answer and a source or campaign asked for isn't applied.

## Comparisons and insights

Nothing is compared with other dates (the owner's rule since 2026-11-13). Products are compared with
the store's other products in the same dates:

- **Trend in these dates** (`reachTrend`): viewing visits in the second half of the days against the
  first half; growing or falling only beyond chance (|z| ≥ 1.96, 30 visits, 6 days). Drawn for dates
  of up to 92 days.
- **Products compared** (`reachLeaders`): most reach, most viewed, best conversion (20+ viewing
  visits), most sales, viewed a lot but bought little, growing, falling, most left in carts.
- **What stands out** (`reachInsights`, at most 8): looks but few adds (z-test against the other
  products), added but rarely bought, shown often but opened rarely, growing or falling interest,
  sales mostly from ads (60%+) or mostly without (80%+). Suggestions are things to check, never
  claimed causes.
- **Side by side**: up to four products ticked in the table.

## Live updates

The page asks again every 30 seconds (and on the app's live events); the header says when the last
tracked visit and the last order sync were. Events are deduplicated by id (`pixel_events_seen`), so
a redelivered event counts once, and a late one (within the 48 hours the API accepts) lands on its
own store-local day.

## Storage

No new table. `funnel_product_visits` gained `views` and `listings` and step bit 32 (listed);
`funnel_visits` gained `medium` (migration `20261206150000_product_reach`, expand-only). Every row is
keyed and row-level-secured by workspace and store like the rest of the funnel.
