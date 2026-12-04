/**
 * Parts of the app that are built but switched off for now. Flip one to `true` to bring it back;
 * the pages, API routes and Shopify webhooks behind it are all still in place.
 */

/**
 * Settings → Billing (plans charged through Shopify). Hidden 2026-10-15 until paid plans launch.
 * Turn it on together with the API's BILLING_ENABLED setting (apps/aws/src/settings.ts), which
 * lets merchants start a paid plan and applies each plan's store limit. Before launch:
 * docs/shopify-app-store-compliance.md, "Billing".
 */
export const BILLING_ENABLED: boolean = false;

/**
 * Whether Settings → Billing is shown: once billing is on, and in the e2e build before that
 * (apps/web/playwright.config.ts sets NEXT_PUBLIC_E2E_BILLING; next.config.ts refuses it in any
 * other build), so the page is tested before it launches.
 */
export const BILLING_PAGE: boolean = BILLING_ENABLED || process.env.NEXT_PUBLIC_E2E_BILLING === "1";

/**
 * Settings → API keys (read-only `sk_live_` keys for other tools). Hidden 2026-10-15; keys that
 * already exist keep working, since the API still accepts them.
 */
export const API_KEYS_ENABLED: boolean = false;

/**
 * The short menu (2026-11-11): the sidebar lists the everyday pages and folds the rest into groups
 * that open with a click (lib/menu.ts, components/AppShell.tsx). Every page keeps its name and its
 * address. "Show every page" at the foot of the menu brings back the whole list on that device, and
 * "Show fewer pages" returns. Flip to `false` to make the whole list everyone's menu again, with no
 * switch.
 */
export const SIMPLE_MENU: boolean = true;

/**
 * "More detail" folds (2026-11-11, docs/ux-redesign step B): a page shows its few numbers first and
 * keeps its other panels in one row that says what is inside and opens with a click
 * (components/MoreDetail.tsx). A device that opened a fold keeps it open, and a printout has every
 * panel. Flip to `false` to draw every panel on the page again, as before.
 */
export const FOLD_DETAIL: boolean = true;

/** The parts of the app beyond the Shopify dashboard, each built on another company's accounts. */
export type AppModule = "whatsapp" | "staff" | "ads" | "inventory";

/**
 * What a workspace whose stores came in through the App Store app offers (`MeWorkspace.appStore`,
 * packages/core/src/apps.ts `appStoreWorkspace`): only what the App Store listing describes
 * (shopify-app/listing/listing-copy.md). WhatsApp and advertising (Meta Ads, Google Ads, AdSense)
 * need the merchant's own Meta or Google accounts and approvals Shopify's reviewer can't
 * complete, and Staff (timesheets and payroll) is no part of a Shopify analytics listing, so they
 * are left out there: the menus, the pages, Team & Access's permissions for them and the
 * dashboard's Advertising section. Every other workspace keeps all of them, and the API routes and
 * data stay in place. Flip one to `true` to offer it to App Store merchants too (and describe it in
 * the listing).
 */
//
// Inventory (stock per location, stock changes) asks Shopify for scopes the App Store app's
// listing doesn't describe yet: on there once its toml declares them (shopify app deploy
// --config appstore) and the listing says so (docs/inventory.md, "Turning it on").
export const APP_STORE_MODULES: Record<AppModule, boolean> = { whatsapp: false, staff: false, ads: false, inventory: false };

/** Whether a workspace offers `part` of the app (`appStore`: it came in through the App Store app). */
export const offersModule = (appStore: boolean | undefined, part: AppModule): boolean => !appStore || APP_STORE_MODULES[part];
