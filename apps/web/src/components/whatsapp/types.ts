import type {
  WaAudience,
  WaAutomationState,
  WaCondition,
  WaConnectionStatus,
  WaMessageStatus,
  WaNumberState,
  WaOrderUpdateBasis,
  WaProvider,
  WaRecipient,
  WaSendWindow,
  WaSetupStep,
  WaTemplateCategory,
  WaTrigger,
  WaValues,
} from "@app/shared/whatsapp";
import type { UpcomingOccasion, WaAttribution, WaCampaignDisplay, WaCampaignObjective, WaTemplatePurpose } from "@app/shared/whatsappMarketing";

// What the WhatsApp Automation API answers (apps/api/src/routes/whatsapp.ts). Dates arrive as ISO strings.

export interface WaConnection {
  provider: WaProvider;
  status: WaConnectionStatus;
  statusLabel: string;
  /** Why it is in that state, in the merchant's words (null: nothing to say). */
  reason: string | null;
  pairingMethod: "qr" | "code" | null;
  phone: string | null;
  profileName: string | null;
  wabaId: string | null;
  phoneNumberId: string | null;
  qrCount: number;
  pairingStartedAt: string | null;
  connectedAt: string | null;
  disconnectedAt: string | null;
  downSince: string | null;
  lastEventAt: string | null;
  lastCheckedAt: string | null;
}

/** POST /connection and GET /connection/pairing: the provider's current code, or the state reached. */
export interface WaPairing {
  status: WaConnectionStatus;
  /** A PNG data URL of the QR code WhatsApp issued. */
  qr: string | null;
  pairingCode: string | null;
  qrCount: number;
  reason: string | null;
  phone: string | null;
  profileName: string | null;
}

export interface WaSettings {
  businessName: string | null;
  orderUpdates: WaOrderUpdateBasis;
  orderUpdatesSetAt: string | null;
  marketingEnabled: boolean;
  shopifySmsConsent: boolean;
  sendWindow: WaSendWindow;
  /** The zone the sending hours are in (the setting, or the store's). */
  timeZone: string;
  timeZoneSet: string | null;
  dailyLimit: number | null;
  perCustomerDailyLimit: number;
  retentionDays: number;
  configuredAt: string | null;
  testPhone: string | null;
  /** The verified test number is the linked phone's own: its tests land in that phone's chat with itself. */
  testIsLinkedNumber?: boolean;
  testVerifiedAt: string | null;
  testPassedAt: string | null;
  testCodeExpiresAt: string | null;
  automationPausedAt: string | null;
  /** Count clicks on checkout and campaign links (they go through bizinsights' own address). */
  trackLinks: boolean;
}

export interface WaStats {
  waiting: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  notSent: number;
  received: number;
  deliveryRate: number | null;
  readRate: number | null;
}

export interface WaMessage {
  id: string;
  direction: "out" | "in";
  source: string;
  category: WaTemplateCategory | null;
  type: string;
  status: WaMessageStatus;
  statusLabel: string;
  reason: string | null;
  reasonLabel: string | null;
  errorCode: string | null;
  errorDetail: string | null;
  providerMessageId: string | null;
  phone: string | null;
  contactId: string | null;
  /** The text (only for people who may see contact information; null after the store's retention). */
  preview: string | null;
  automationId: string | null;
  campaignId: string | null;
  templateId: string | null;
  attempts: number;
  createdAt: string;
  sendAfter: string;
  acceptedAt: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  failedAt: string | null;
  canRetry: boolean;
}

export interface WaMessageEvent {
  status: string;
  providerStatus: string | null;
  at: string;
}

export interface WaCan {
  /** Connect and disconnect the number (Manage integrations, signed in). */
  connect: boolean;
  /** Settings, templates, automations, campaigns, sends (owners and admins, signed in). */
  manage: boolean;
  /** Customers' numbers, names and texts (View contact information). */
  contacts: boolean;
}

export type WaTriggerAvailability = Record<WaTrigger, { available: boolean; reason: string | null }>;

export interface WaOverview {
  store: { id: string; name: string; timezone: string };
  platform: { evolution: boolean; cloudApi: { missing: string[] } };
  connection: WaConnection | null;
  settings: WaSettings;
  setup: { done: Record<WaSetupStep, boolean>; current: WaSetupStep | null };
  automation: { state: WaAutomationState; total: number; active: number; testMode: number; blocked: Array<{ id: string; name: string; problems: string[] }> };
  templates: { active: number };
  campaigns: Record<string, number>;
  stats: { week: WaStats; month: WaStats };
  limits: { dailyLimit: number; dailyMax: number; sentToday: number };
  queue: {
    waiting: number;
    held: Array<{ reason: string | null; label: string | null; count: number }>;
    failures: Array<{ reason: string | null; label: string | null; errorCode: string | null; count: number }>;
  };
  health: { lastWebhookAt: string | null; lastEventAt: string | null; lastCheckedAt: string | null };
  recent: WaMessage[];
  /** Evolution API's licence notice. */
  notice: string;
  can: WaCan;
  triggers: WaTriggerAvailability;
  /** The Meta app's public ids for Embedded Signup (only for people who may connect; null when it isn't set up). */
  cloudSignup: { appId: string; configId: string; version: string } | null;
  /** Whether this workspace may also connect with a token of bizinsights' own Meta app (bizinsights' own team only). */
  tokenConnect?: boolean;
}

export interface WaTemplate {
  id: string;
  name: string;
  category: WaTemplateCategory;
  body: string;
  active: boolean;
  variables: string[];
  usable: boolean;
  unusableReason: string | null;
  meta: { name: string; language: string | null; status: string | null; reason: string | null; checkedAt: string | null } | null;
  purpose: WaTemplatePurpose | null;
  purposeLabel: string | null;
  usedBy: { automations: number; campaigns: number } | null;
  updatedAt: string;
}

export interface WaTemplatesResponse {
  templates: WaTemplate[];
  samples: WaValues;
}

export interface WaAutomation {
  id: string;
  name: string;
  description: string | null;
  trigger: WaTrigger;
  conditions: WaCondition[];
  templateId: string;
  recipient: WaRecipient;
  delayMinutes: number;
  sendWindow: WaSendWindow | null;
  testMode: boolean;
  cooldownMinutes: number | null;
  status: "draft" | "active" | "paused";
  version: number;
  triggerLabel: string;
  conditionLabels: string[];
  /** Why it can't be switched on (null: not checked in this answer). */
  problems: string[] | null;
  /** The last 30 days' runs. */
  stats: { queued: number; skipped: number } | null;
  activatedAt: string | null;
  lastRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WaAutomationRun {
  id: string;
  subject: string | null;
  outcome: "queued" | "skipped";
  reason: string | null;
  reasonLabel: string | null;
  detail: string | null;
  testMode: boolean;
  messageId: string | null;
  messageStatus: WaMessageStatus | null;
  at: string;
}

export interface WaCampaignReport {
  total: number;
  waiting: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  notSent: number;
}

export interface WaCampaign {
  id: string;
  name: string;
  templateId: string;
  audience: WaAudience;
  audienceLabel: string;
  status: "draft" | "scheduled" | "sending" | "paused" | "completed" | "cancelled";
  /** The status as the merchant reads it (Pending approval, Failed... worked out from the records). */
  display: WaCampaignDisplay;
  displayLabel: string;
  objective: WaCampaignObjective;
  objectiveLabel: string;
  occasion: string | null;
  discountCode: string | null;
  linkUrl: string | null;
  cost: number | null;
  pausedAt: string | null;
  scheduledAt: string | null;
  confirmedRecipients: number | null;
  recipients: number;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  report: WaCampaignReport | null;
  createdAt: string;
}

export interface WaContact {
  id: string;
  /** The whole number ("+61 412345678"): the list is only for members who may see contact details. */
  phone: string;
  firstName: string | null;
  country: string | null;
  whatsapp: WaNumberState;
  onWhatsappAt: string | null;
  notOnWhatsappAt: string | null;
  optedOut: boolean;
  optedIn: boolean;
  marketing: "opted_in" | "opted_out" | "unknown";
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  ordersCount: number;
  history: Array<{ scope: string; status: string; source: string; sourceLabel: string; note: string | null; at: string }>;
}

export interface WaSuppression {
  id: string;
  phone: string;
  scope: "all" | "marketing";
  reason: string;
  note: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Marketing (apps/api/src/routes/whatsappMarketing.ts)
// ---------------------------------------------------------------------------

export interface WaMoneyCount {
  orders: number;
  revenue: number;
}

export interface WaConversionTotals {
  byAttribution: Record<WaAttribution, WaMoneyCount>;
  confident: WaMoneyCount;
  total: WaMoneyCount;
  recoveredCarts: WaMoneyCount;
}

export interface WaAnalytics {
  days: number;
  from: string;
  to: string;
  currency: string;
  messages: WaStats & { optOuts: number };
  daily: Array<{ day: string; sent: number; delivered: number; read: number; failed: number; replies: number }>;
  revenue: WaConversionTotals & {
    kinds: Array<{ attribution: WaAttribution; label: string; help: string; confident: boolean } & WaMoneyCount>;
    windowDays: number;
  };
  campaigns: Array<
    WaCampaignReport & {
      id: string;
      name: string;
      objective: WaCampaignObjective;
      objectiveLabel: string;
      occasion: string | null;
      display: WaCampaignDisplay;
      displayLabel: string;
      startedAt: string | null;
      recipients: number;
      readRate: number | null;
      revenue: WaConversionTotals;
      cost: number | null;
      returnOnSpend: number | null;
    }
  >;
  automations: Array<{
    id: string;
    name: string;
    trigger: WaTrigger;
    triggerLabel: string;
    status: string;
    testMode: boolean;
    runs: number;
    skipped: number;
    sent: number;
    delivered: number;
    read: number;
    failed: number;
    revenue: WaConversionTotals;
  }>;
}

export interface WaCartReminder {
  automationId: string;
  automation: string | null;
  delayMinutes: number | null;
  outcome: "queued" | "skipped";
  reason: string | null;
  reasonLabel: string | null;
  testMode: boolean;
  messageStatus: WaMessageStatus | null;
  messageStatusLabel: string | null;
  at: string;
}

export interface WaCart {
  id: string;
  status: "open" | "recovered" | "completed";
  phone: string | null;
  contactId: string | null;
  items: string | null;
  itemCount: number;
  total: number | null;
  currency: string;
  startedAt: string;
  lastActivityAt: string;
  linkClickedAt: string | null;
  completedAt: string | null;
  order: { name: string | null; total: number | null } | null;
  reminders: WaCartReminder[];
}

export interface WaCartsResponse {
  days: number;
  currency: string;
  recording: boolean;
  totals: {
    carts: number;
    open: number;
    openValue: number;
    recovered: number;
    completedWithoutReminder: number;
    linkClicks: number;
    recoveryRate: number | null;
    recoveredRevenue: number;
    recoveredOrders: number;
  };
  carts: WaCart[];
  nextCursor: string | null;
}

export interface WaVisitors {
  days: number;
  from: string;
  to: string;
  pixel: { installed: boolean; historyFrom: string | null };
  visits: number;
  visitors: number;
  returningVisitors: number;
  purchases: number;
  conversionRate: number | null;
  steps: Array<{ step: string; reached: number; shareOfVisits: number | null }>;
  byDay: Array<{ day: string; visits: number | null }>;
  checkouts: { started: number; completed: number; left: number; from: string | null } | null;
  cartProducts: Array<{ handle: string; viewed: number; added: number; checkout: number; bought: number }>;
  reachable: { checkoutsRecorded: number; withNumber: number; recording: boolean };
  note: string;
}

export interface WaCalendarCampaign {
  id: string;
  name: string;
  status: string;
  display: WaCampaignDisplay;
  displayLabel: string;
  occasion: string | null;
  day: string;
  scheduledAt: string | null;
}

export interface WaCalendar {
  today: string;
  from: string;
  to: string;
  timeZone: string;
  country: string | null;
  festivals: Array<UpcomingOccasion & { when: string; lunar: boolean; leadDays: number; template: { name: string; body: string }; campaigns: WaCalendarCampaign[] }>;
  events: Array<{ id: string; name: string; date: string; yearly: boolean; note: string | null; campaigns: WaCalendarCampaign[] }>;
  occasions: Array<{ id: string; name: string; date: string; yearly: boolean; note: string | null }>;
  scheduled: WaCalendarCampaign[];
  known: Array<{ key: string; label: string }>;
}

export interface WaSegment {
  id: string;
  name: string;
  description: string | null;
  audience: WaAudience;
  summary: string;
  size: number;
  updatedAt: string;
}

export interface WaSegmentsResponse {
  segments: WaSegment[];
  presets: Array<{ key: string; name: string; description: string; audience: WaAudience; summary: string; size: number }>;
}

export interface WaHistoryRun {
  id: string;
  automationId: string;
  automation: string;
  trigger: WaTrigger;
  triggerLabel: string;
  subject: string | null;
  outcome: "queued" | "skipped";
  reason: string | null;
  reasonLabel: string | null;
  detail: string | null;
  testMode: boolean;
  messageId: string | null;
  messageStatus: WaMessageStatus | null;
  messageStatusLabel: string | null;
  at: string;
}

export interface WaTimeline {
  contact: {
    id: string;
    phone: string;
    firstName: string | null;
    country: string | null;
    marketing: "opted_in" | "opted_out" | "unknown";
    optedIn: boolean;
    optedOut: boolean;
    notOnWhatsappAt: string | null;
    ordersCount: number;
    totalSpent: number | null;
    lastOrderAt: string | null;
    lastInboundAt: string | null;
    lastOutboundAt: string | null;
    createdAt: string;
    currency: string;
  };
  items: Array<{ at: string; kind: "message_out" | "message_in" | "consent" | "cart" | "cart_finished" | "order" | "link_click" | "not_sent"; title: string; detail: string | null; messageId?: string | null }>;
}

/** GET …/contacts/numbers: how many numbers are on WhatsApp, and whether more can be checked today. */
export interface WaNumbers {
  counts: Record<WaNumberState, number>;
  check: { available: boolean; unavailableReason: string | null; allowance: number; batch: number };
}

/** POST …/contacts/numbers/check. */
export interface WaNumberCheck {
  checked: number;
  onWhatsapp: number;
  notOnWhatsapp: number;
  left: number;
  allowance: number;
}
