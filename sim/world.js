// Simulated customers over a 365-day term. Each has a hidden story (a champion leaves, a budget is cut, a rival wins them over...).
// The story decides whether they renew. The score never sees it, only the noisy HubSpot fields it leaves behind.
// Nothing here reads the score's weights or cutoffs.
function rng(seed) {
  let a = seed >>> 0;
  const u = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  return { u, normal, chance: (p) => u() < p, between: (lo, hi) => lo + (hi - lo) * u() };
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const sigmoid = (x) => 1 / (1 + Math.exp(-x));

// Chance of each story, and how hard it pushes toward leaving (log odds).
const STORIES = {
  poorStart: { p: 0.12, push: 2.0 },      // never really got going
  championLeft: { p: 0.12, push: 1.8 },   // usage fades, calls stop
  budgetCut: { p: 0.08, push: 2.2 },      // no sign in usage; sometimes pays late
  rival: { p: 0.07, push: 2.6 },          // usage drops only near the end
  productTrouble: { p: 0.1, push: 1.4 },  // tickets pile up, then usage slips
  closing: { p: 0.02, push: 4.0 },        // going out of business
  // Harmless: these look bad and mean nothing.
  seasonal: { p: 0.12, push: 0 },         // a quiet month or two
  chatty: { p: 0.12, push: -0.4 },        // happy, heavy users who open many tickets
  quietOwner: { p: 0.2, push: 0.2 },      // nobody on our side has called
  cardExpired: { p: 0.05, push: 0 },      // a failed payment, soon fixed
};
const WORLDS = {
  typical: { about: "A mix of reasons, some visible and some not", base: -3.3, p: {} },
  usage: { about: "Customers leave because they stop using it", base: -3.5, p: { poorStart: 0.22, championLeft: 0.2, budgetCut: 0.02, rival: 0.03 } },
  sudden: { about: "Most reasons show late or never", base: -3.1, p: { poorStart: 0.04, championLeft: 0.04, productTrouble: 0.04, budgetCut: 0.18, rival: 0.18 } },
  noisy: { about: "Many false alarms: quiet months, chatty users, expired cards", base: -3.3, p: { seasonal: 0.35, chatty: 0.3, quietOwner: 0.45, cardExpired: 0.18 } },
  tiny: { about: "Small accounts of 2 to 6 seats, where one person is a big swing", base: -3.3, p: {}, seats: [2, 6] },
  random: { about: "Customers leave at random, whatever the signals say", base: null, p: {} },
};

// A world nobody chose: every story's frequency and strength is drawn at random, so the score cannot be tuned to it.
function drawnWorld(seed) {
  const r = rng(seed);
  const p = {}; const push = {};
  for (const [k, s] of Object.entries(STORIES)) { p[k] = clamp(s.p * r.between(0.3, 2.5), 0, 0.45); push[k] = s.push * r.between(0.4, 1.6); }
  return { about: `Drawn at random (${seed})`, base: r.between(-3.8, -2.6), p, push };
}

function makeCustomer(id, world, r) {
  const w = typeof world === "string" ? WORLDS[world] : world;
  const has = {};
  for (const [k, s] of Object.entries(STORIES)) has[k] = r.chance(w.p[k] === undefined ? s.p : w.p[k]);
  const seats = w.seats ? Math.round(r.between(...w.seats)) : Math.max(2, Math.round(Math.exp(2.9 + 0.95 * r.normal())));
  const c = { id: String(id), has, seats, start: clamp(has.poorStart ? r.between(0.1, 0.4) : 0.75 + 0.12 * r.normal(), 0.05, 1), at: {}, noise: [], tickets: [], calls: [], late: [] };
  // Day in the term each story begins. The renewal is day 365.
  c.at = { championLeft: r.between(120, 340), rival: r.between(290, 350), productTrouble: r.between(150, 320), closing: r.between(240, 340), seasonal: r.between(60, 350), budgetCut: r.between(200, 350), cardExpired: r.between(0, 360) };
  for (let i = 0; i < 40; i++) c.noise.push(r.normal());
  const rate = (d) => 0.004 + (has.chatty ? 0.05 : 0) + (has.productTrouble && d > c.at.productTrouble ? 0.07 : 0);
  for (let d = 0; d < 366; d++) if (r.chance(rate(d) * clamp(seats / 20, 0.5, 2.5))) c.tickets.push([d, d + r.between(1, has.productTrouble && d > c.at.productTrouble ? 45 : 14)]);
  let d = r.between(0, 20);
  while (d < 366) { c.calls.push(d); d += (has.quietOwner || (has.championLeft && d > c.at.championLeft) ? r.between(50, 130) : r.between(10, 45)); }
  if (has.cardExpired) c.late.push([c.at.cardExpired, c.at.cardExpired + r.between(3, 21)]);
  if (has.budgetCut && r.chance(0.35)) c.late.push([c.at.budgetCut + r.between(0, 60), 400]);
  if (has.closing) c.late.push([c.at.closing + 20, 400]);
  const push = Object.entries(STORIES).reduce((s, [k, v]) => s + (has[k] ? (w.push ? w.push[k] : v.push) : 0), 0);
  c.leaves = r.chance(w.base === null ? 0.15 : sigmoid(w.base + push));
  // Four in ten leavers switch off renewal ahead of time. The rest say nothing until the day.
  c.cancelsOn = c.leaves && r.chance(0.4) ? r.between(270, 364) : null;
  c.mrr = Math.round(seats * r.between(20, 90));
  return c;
}

function engagement(c, d) {
  const h = c.has;
  let e = c.start;
  const fade = (k, days, to) => { if (h[k] && d > c.at[k]) e *= 1 - (1 - to) * clamp((d - c.at[k]) / days, 0, 1); };
  fade("championLeft", 90, 0.35); fade("rival", 45, 0.3); fade("productTrouble", 120, 0.6); fade("closing", 60, 0.1);
  if (h.seasonal && d > c.at.seasonal && d < c.at.seasonal + 45) e *= 0.65;
  return e;
}
function activeUsers(c, d) {
  let e = 0;
  for (let i = 0; i < 30; i += 5) e += engagement(c, Math.max(0, d - i)) / 6;
  const i = clamp(Math.floor(d / 10), 0, 39);
  return clamp(Math.round(c.seats * e + 0.6 * Math.sqrt(c.seats * e * (1 - e)) * c.noise[i]), 0, c.seats);
}
// The same trend rule stripe-to-hubspot-sync writes: 10 percent either way, 30 days against the 30 before.
function trend(now, before) {
  if (!before) return now ? "new" : "none";
  return now >= before * 1.1 ? "up" : now <= before * 0.9 ? "down" : "flat";
}

// What HubSpot would show on a given day of the term. `missing` is the chance each field is blank for this customer.
const DAY = 864e5;
const iso = (ms) => new Date(ms).toISOString();
function hubspotRecord(c, day, termStart, blank = new Set()) {
  const now = activeUsers(c, day);
  const canceled = c.cancelsOn !== null && day >= c.cancelsOn;
  const late = c.late.some(([a, b]) => day >= a && day < b);
  const call = c.calls.filter((x) => x <= day).pop();
  const p = { name: `Customer ${c.id}`, hubspot_owner_id: "77", rs_renewal_date: canceled ? "" : iso(termStart + 365 * DAY).slice(0, 10), rs_mrr: String(c.mrr), rs_plan: "Team",
    rs_billing_status: canceled ? "canceling" : late ? "past_due" : "active", rs_seat_count: String(c.seats), rs_active_users_30d: String(now), rs_usage_trend: trend(now, activeUsers(c, day - 30)),
    open_tickets: String(c.tickets.filter(([a, b]) => day >= a && day < b).length), notes_last_contacted: call === undefined ? "" : iso(termStart + call * DAY) };
  for (const f of blank) p[f] = "";
  return { id: c.id, properties: p };
}
module.exports = { rng, WORLDS, STORIES, makeCustomer, drawnWorld, hubspotRecord, DAY };
