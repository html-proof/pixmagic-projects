"use client";
import Link from "next/link";
import type { AdProvider } from "@app/shared/ads";
import { AdsDetail } from "@/components/dashboard/AdsPanel";
import { AdsenseDetail } from "@/components/dashboard/AdsensePanel";
import { Explained } from "@/components/dashboard/Explain";
import { AccountGone, AccountSelect, AdvertisingBody, AdvertisingHeader, DownloadCsv, NotConnected, PLATFORM } from "./AdvertisingUi";
import { FromShopify } from "./FromShopify";
import { MarketingPlatformCard } from "./ShopifyMarketing";
import { fromShopifyOf } from "./sources";
import { useAccountChoices, useAdvertising } from "./useAdvertising";

// ---------------------------------------------------------------------------
// One platform's page in the Advertising area (Meta Ads, Google Ads, Google AdSense): the dashboard's
// details for that platform's accounts alone, or one of them. One platform's spend is never set
// against the store's whole sales here (the overview does that, for all of it); AdSense's earnings
// sit next to the store's sales as on the dashboard, except for one account picked. Meta Ads or
// Google Ads with no account connected shows what the store's Shopify orders record of it instead, and
// so does one whose access ended before the dates were read, under its accounts' own state; before them,
// what its app reports to Shopify when it reports its spend there.
// ---------------------------------------------------------------------------

const ABOUT: Record<AdProvider, string> = {
  meta: "What you spent on Facebook and Instagram ads, and the sales Meta says they brought. Sales here are Meta's own count, not your Shopify orders.",
  google: "What you spent on Google ads, and the sales Google says they brought, plus other results Google counts (leads, sign-ups, calls) shown separately.",
  adsense:
    "What the ads on your own site earned you, kept separate from what you spend on ads. AdSense confirms each month's earnings in the first days of the next month: until then they show as Estimated, then Final.",
};

export function PlatformPage({ platform }: { platform: AdProvider }) {
  const s = useAdvertising(platform);
  const accounts = useAccountChoices([platform]);
  const P = PLATFORM[platform];
  return (
    <>
      <AdvertisingHeader
        title={P.name}
        icon={<P.Icon size={20} />}
        sub={ABOUT[platform]}
        r={s.dates}
        shown={s.shown}
        actions={
          <>
            <AccountSelect accounts={accounts} value={s.account} onChange={s.setAccount} all={`All ${P.name} accounts`} />
            <DownloadCsv section={platform === "adsense" ? "adsense_daily" : "ads_daily"} query={s.query} label="Download by day" />
          </>
        }
      />
      {platform === "google" && (
        <div className="card flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="google-analytics-link">
          <span>
            <span className="font-medium">Account analytics</span>
            <span className="text-muted"> · one Google Ads account in detail: campaigns, sales and sign-ups, devices, audience and Google&apos;s suggestions (the demo too)</span>
          </span>
          <Link className="text-xs text-accent underline" href="/advertising/google/analytics">
            Open account analytics
          </Link>
        </div>
      )}
      <AdvertisingBody s={s} what={`your ${P.name} figures`}>
        {(ov) =>
          s.account && !(platform === "adsense" ? ov.modules.adsense : ov.modules.ads) ? (
            <AccountGone onClear={() => s.setAccount(null)} />
          ) : platform === "adsense" ? (
            ov.modules.adsense ? (
              <>
                <AdsenseDetail ov={ov} />
                <Explained topic="adsense" ov={ov} currency={ov.modules.adsense.currency} />
              </>
            ) : (
              <NotConnected ov={ov} platform={platform} />
            )
          ) : ov.modules.ads ? (
            <>
              <AdsDetail ov={ov} />
              <Explained topic="ads" ov={ov} currency={ov.modules.ads.currency} />
              {/* Its access ended before these dates were read: what its app reports to Shopify, and the store's own orders, meanwhile. */}
              {!s.account && <MarketingPlatformCard ov={ov} provider={platform} />}
              {!s.account && <FromShopify ov={ov} platforms={fromShopifyOf(ov, platform)} />}
            </>
          ) : (
            <div className="space-y-4">
              <NotConnected ov={ov} platform={platform} compact={!!ov.modules.ads_from_shopify || !!ov.modules.shopify_marketing} />
              <MarketingPlatformCard ov={ov} provider={platform} />
              <FromShopify ov={ov} platforms={[platform]} />
            </div>
          )
        }
      </AdvertisingBody>
    </>
  );
}
