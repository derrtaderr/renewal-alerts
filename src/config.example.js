// CONFIG for the renewal alerts workflow. Edit the CONFIG block in the Code nodes after import, or edit here and run `npm run build`.
module.exports = {
  // Your HubSpot company fields. The defaults are the ones stripe-to-hubspot-sync writes; use your own names if you keep these elsewhere.
  // Set a field to null if you do not have it: that part of the score reads "can't tell", never "fine".
  fields: {
    renewalDate: "rs_renewal_date",
    mrr: "rs_mrr",
    plan: "rs_plan",
    billingStatus: "rs_billing_status",
    outstanding: "rs_outstanding_amount",
    seats: "rs_seat_count",
    activeUsers: "rs_active_users_30d",
    usageTrend: "rs_usage_trend",
    openTickets: null,
    lastContacted: "notes_last_contacted",
  },
  // Days before the renewal to alert. One alert per customer per window.
  windows: [90, 60, 30],
  // Skip customers paying less than this a month (0 keeps everyone). Unknown revenue is never skipped.
  minMrr: 0,
  // Monthly plans renew every month. Name the field that holds the billing interval, and the values to skip, to leave them out.
  intervalField: null,
  skipIntervals: ["month"],
  // What your billing field says when a customer has set their plan to cancel. They are found even with no renewal date.
  cancelingValues: ["canceling"],
  weights: { usage: 20, seats: 30, billing: 20, tickets: 15, contact: 15 },
  // Under this score an account is "at risk"; at or over it with something wrong is "watch". Under this much known data (percent of the weights) it is "unclear".
  atRiskBelow: 60,
  minKnownPercent: 60,
  // The highest score a customer who is canceling, canceled or unpaid can show.
  leavingScoreCap: 25,
  seatsUsed: { good: 0.7, watch: 0.4 },
  tickets: { watch: 1, risk: 3 },
  contactDays: { good: 30, watch: 60 },
  timezone: "America/Los_Angeles",
  currency: "USD",
  taskDueInDays: 3,
  // Gets the task when a company has no owner. A HubSpot owner id, or null.
  fallbackOwnerId: null,
  portalId: "YOUR_HUBSPOT_PORTAL_ID",
  maxCompanies: 1000,
  // mentions: { "HUBSPOT_OWNER_ID": "SLACK_USER_ID" }
  slack: { webhookUrl: "PASTE_YOUR_SLACK_WEBHOOK_URL", mentions: {} },
};
