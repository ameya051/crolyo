// Single source for the pricing page, the homepage JSON-LD offers and llms.txt.
// TODO: once dodo-billing merges, import PLANS and PLAN_NAME from @/lib/billing/plans instead.

export const PLAN_NAME = "Crolyo";

export const PRICE_CURRENCY = "USD";

export type BillingInterval = "monthly" | "annual";

export type Plan = {
  label: string;
  /** Price in whole USD per period. */
  amount: number;
  period: "month" | "year";
  note?: string;
};

export const PLANS: Record<BillingInterval, Plan> = {
  monthly: { label: "Monthly", amount: 8, period: "month" },
  annual: { label: "Annual", amount: 80, period: "year", note: "2 months free" },
};

export const INTERVALS: BillingInterval[] = ["monthly", "annual"];

export function formatPrice(plan: Plan): string {
  return `$${plan.amount}`;
}

export const FEATURES = [
  "Up to 10 sites, sharing one Slack workspace or using several",
  "Unlimited conversations, replied to from Slack",
  "Real-time messages in your Slack channel",
  "Reply from Slack desktop or mobile",
  "One script tag, 2-minute setup",
  "~25KB widget, no Lighthouse hit",
  "Native Next.js support",
  "AI agent that answers from your knowledge base and hands off to Slack",
  "Knowledge base from URLs, files and text",
];

export type FaqItem = {
  q: string;
  a: string;
  link?: { href: string; label: string };
};

export const FAQ: FaqItem[] = [
  {
    q: "Do I need a card to start the trial?",
    a: "No. Every account gets 14 days of full access for free. You only enter payment details if you decide to subscribe.",
  },
  {
    q: "When am I charged?",
    a: "When you subscribe, you're charged for the first period straight away, then automatically at the start of each month or year until you cancel.",
  },
  {
    q: "Can I cancel any time?",
    a: "Yes, from Settings → Billing in your dashboard. You keep access until the end of the period you've paid for and won't be charged again.",
  },
  {
    q: "Do you offer refunds?",
    a: "Because the trial lets you try everything first, payments are non-refundable except for billing errors or where the law requires.",
    link: { href: "/refund", label: "Read the refund policy" },
  },
  {
    q: "Who processes payments?",
    a: "Dodo Payments is our Merchant of Record. They handle checkout, invoices, and any sales tax or VAT for your country.",
  },
];
