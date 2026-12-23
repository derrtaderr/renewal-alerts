const base = require("../src/config.example.js");
const { addDays, dayIn } = require("../src/renewal.js");
const NOW = new Date("2027-01-10T18:00:00Z");
const config = (o = {}) => ({ ...base, portalId: "12345678", slack: { webhookUrl: "https://slack.test/hook", mentions: { 77: "U77" } }, ...o, fields: { ...base.fields, openTickets: "open_tickets", ...(o.fields || {}) } });
const s = (v) => (v === null || v === undefined ? null : String(v));
// A sample customer in the shape HubSpot's search returns it.
function record(c, now = NOW, extra = {}) {
  const today = dayIn(now, base.timezone);
  return { id: c.id, properties: { name: c.name, hubspot_owner_id: "77", rs_renewal_date: c.days === null ? null : addDays(today, c.days), rs_mrr: s(c.mrr), rs_plan: "Team", rs_billing_status: s(c.billing), rs_outstanding_amount: null, rs_seat_count: s(c.seats), rs_active_users_30d: s(c.active), rs_usage_trend: s(c.trend), open_tickets: s(c.tickets),
    notes_last_contacted: c.contactDaysAgo === null ? null : new Date(now - c.contactDaysAgo * 864e5).toISOString(), ...extra } };
}
module.exports = { NOW, config, record, sample: require("../sample/customers.json").customers };
