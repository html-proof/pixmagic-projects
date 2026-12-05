/** A pay run as the API returns it, and the wording its page uses: workflow steps, history, payment status, warnings. */
import type { PayCategory, PayCycle, PayrollStatus } from "@app/shared/staff";
import type { Tone } from "@/components/dashboard/Primitives";
import { fmtHoursDec } from "@/lib/staff";

type MoneyTotals = { gross: string; otherEarnings: string; deductions: string; net: string; paid: string; outstanding: string };

interface PayLine {
  category: PayCategory;
  hourlyRate: string;
  multiplier: string;
  seconds: number;
  amount: string;
}

type ItemPaymentStatus = "nothing_owed" | "paid" | "partially_paid" | "failed" | "unpaid";

export interface Item {
  id: string;
  employee: { id: string; fullName: string; employeeNumber: string; jobTitle: string; department: string | null };
  currency: string;
  regularSeconds: number;
  overtimeSeconds: number;
  doubleTimeSeconds: number;
  holidaySeconds: number;
  paidBreakSeconds: number;
  unpaidBreakSeconds: number;
  unpricedSeconds: number;
  gross: string;
  otherEarnings: string;
  deductions: string;
  net: string;
  paid: string;
  outstanding: string;
  paymentStatus: ItemPaymentStatus;
  lines: PayLine[];
  warnings: string[];
  shifts: number;
}

export interface Adjustment {
  id: string;
  employeeId: string;
  kind: "earning" | "deduction";
  label: string;
  amount: string;
  currency: string;
  reason: string | null;
  createdBy: string;
  createdAt: string;
}

export interface Issue {
  code: string;
  message: string;
  count: number;
  employees: string[];
}

export interface Period {
  id: string;
  startDate: string;
  endDate: string;
  payDate: string | null;
  payCycle: PayCycle;
  status: PayrollStatus;
  version: number;
  calculatedAt: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  locked: boolean;
  notes: string | null;
  employees: number;
  regularSeconds: number;
  overtimeSeconds: number;
  breakSeconds: number;
  totals: Record<string, MoneyTotals>;
  timezone: string;
  issues: Issue[];
  items: Item[];
  adjustments: Adjustment[];
  history: Array<{ id: string; action: string; version: number; by: string; comment: string | null; at: string }>;
  estimateNotice: string;
}

export type Flow = "submit" | "approve" | "reject" | "cancel" | "reverse";

export const FLOW: Record<Flow, { title: string; confirm: string; body: string; comment: string; required: boolean; danger: boolean; what: string; done: string }> = {
  submit: {
    title: "Send for approval?",
    confirm: "Send for approval",
    body: "We first redo the figures with the latest hours. Then someone allowed to approve pay checks and approves them.",
    comment: "Note for the approver (optional)",
    required: false,
    danger: false,
    what: "send the payroll for approval",
    done: "Sent for approval.",
  },
  approve: {
    title: "Approve this payroll?",
    confirm: "Approve payroll",
    body: "Approving locks this period: its shifts can't be edited and the amounts won't change. You can then note payments and download payslips. If anything changed since the figures were worked out, nothing is approved and the pay run goes back to be checked again.",
    comment: "Comment (optional)",
    required: false,
    danger: false,
    what: "approve the payroll",
    done: "Payroll approved. The hours and figures are now locked.",
  },
  reject: {
    title: "Send back for changes?",
    confirm: "Send back",
    body: "The pay run goes back to draft so the hours, bonuses or deductions can be fixed and the figures redone.",
    comment: "What needs to change",
    required: true,
    danger: true,
    what: "send the payroll back",
    done: "Sent back for changes.",
  },
  cancel: {
    title: "Cancel this pay run?",
    confirm: "Cancel pay run",
    body: "You can't pay anything from a cancelled pay run. Its days can go into a new one.",
    comment: "Reason (optional)",
    required: false,
    danger: true,
    what: "cancel the pay run",
    done: "Pay run cancelled.",
  },
  reverse: {
    title: "Undo the approval?",
    confirm: "Undo approval",
    body: "The figures unlock and the shifts can be edited again, so the days can go into a new pay run. You can only do this while no payments are noted against it.",
    comment: "Reason",
    required: true,
    danger: true,
    what: "reverse the approval",
    done: "Approval undone. The hours are unlocked.",
  },
};

export const HISTORY_LABEL: Record<string, string> = {
  calculated: "Calculated",
  submitted: "Sent for approval",
  approved: "Approved",
  rejected: "Sent back for changes",
  cancelled: "Cancelled",
  reversed: "Approval undone",
};
export const PAYMENT_STATUS: Record<ItemPaymentStatus, { tone: Tone; label: string }> = {
  nothing_owed: { tone: "neutral", label: "Nothing owed" },
  paid: { tone: "good", label: "Paid" },
  partially_paid: { tone: "warn", label: "Partly paid" },
  failed: { tone: "danger", label: "Payment failed" },
  unpaid: { tone: "neutral", label: "Not paid yet" },
};
export const WARNING_LABEL: Record<string, string> = {
  missing_rate: "No pay rate for some days",
  negative_net: "Deductions are more than the pay",
};

export const AMOUNT_RE = /^\d{1,12}(\.\d{1,3})?$/;
export const isZero = (amount: string) => /^0*(\.0*)?$/.test(amount);
export const hours = (seconds: number) => `${fmtHoursDec(seconds)} h`;
