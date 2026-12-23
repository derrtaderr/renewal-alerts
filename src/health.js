// The health score: five signals, each good, watch, risk or unknown, with the reason in words.

const HEALTH_POINTS = { good: 1, watch: 0.5, risk: 0 };

// HubSpot sends every value as text, and an empty one as null or "". Blank is unknown, never zero.
function num(v) {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
// "Past Due", "past-due" and "past_due" are the same status.
const word = (v) => String(v === null || v === undefined ? "" : v).trim().toLowerCase().replace(/[\s-]+/g, "_");
// Share of paid seats active. Unknown for one seat (usually a flat plan) and for numbers that cannot be right.
function seatsUsed(c) {
  const seats = num(c.seats);
  const active = num(c.activeUsers);
  return seats === null || active === null || seats < 2 || active < 0 ? null : active / seats;
}

function usageSignal(c, config) {
  const t = word(c.usageTrend);
  if (t === "up") return ["good", "Usage is up on the month before"];
  if (t === "flat") return ["good", "Usage is steady"];
  if (t === "new") return ["good", "They started using it in the last 30 days"];
  // A dip while most paid seats are still active is worth a look, not an alarm.
  const used = seatsUsed(c);
  if (t === "down") return used !== null && used >= config.seatsUsed.good ? ["watch", "Usage is down on the month before, but most seats are still active"] : ["risk", "Usage is down on the month before"];
  if (t === "none") return ["risk", "Nobody has used it in the last 60 days"];
  return ["unknown", "Usage trend"];
}

function seatSignal(c, config) {
  const used = seatsUsed(c);
  if (used === null) return ["unknown", "Seats used"];
  const text = `${num(c.activeUsers)} of ${num(c.seats)} paid seats active in 30 days`;
  return [used >= config.seatsUsed.good ? "good" : used >= config.seatsUsed.watch ? "watch" : "risk", text];
}

function billingSignal(c, config) {
  const s = word(c.billingStatus);
  if (config.cancelingValues.map(word).includes(s)) return ["risk", "Their plan is set to cancel", true];
  if (s === "active" || s === "trialing") return ["good", s === "active" ? "Billing is up to date" : "On a trial"];
  if (s === "past_due") return ["risk", "A payment is past due"];
  if (s === "unpaid") return ["risk", "Their invoices are unpaid", true];
  if (s === "canceled") return ["risk", "Their plan is canceled", true];
  if (s === "paused") return ["watch", "Billing is paused"];
  return ["unknown", "Billing status"];
}

function ticketSignal(c, config) {
  const n = num(c.openTickets);
  if (n === null || n < 0) return ["unknown", "Open support tickets"];
  const text = n === 0 ? "No open support tickets" : `${n} open support ticket${n === 1 ? "" : "s"}`;
  return [n >= config.tickets.risk ? "risk" : n >= config.tickets.watch ? "watch" : "good", text];
}

function contactSignal(c, config, now) {
  const t = c.lastContacted ? Date.parse(c.lastContacted) : NaN;
  // A date in the future cannot be a conversation that happened.
  if (Number.isNaN(t) || t > now.getTime() + 864e5) return ["unknown", "Last conversation"];
  const days = Math.max(0, Math.floor((now - t) / 864e5));
  const text = days === 0 ? "Last spoken to today" : `Last spoken to ${days} day${days === 1 ? "" : "s"} ago`;
  return [days <= config.contactDays.good ? "good" : days <= config.contactDays.watch ? "watch" : "risk", text];
}

// Known trouble always counts. Good news only counts when enough of the picture is known.
function scoreHealth(c, config, now) {
  const found = { usage: usageSignal(c, config), seats: seatSignal(c, config), billing: billingSignal(c, config), tickets: ticketSignal(c, config), contact: contactSignal(c, config, now) };
  const signals = Object.entries(found).map(([key, [level, text, hard]]) => ({ key, level, text, hard: Boolean(hard), weight: config.weights[key] || 0, points: HEALTH_POINTS[level] }));
  // Seats count by how many are used, so 65% and 45% do not score the same.
  const seat = signals.find((x) => x.key === "seats");
  if (seat.level !== "unknown") seat.points = Math.min(1, seatsUsed(c) / config.seatsUsed.good);
  const total = signals.reduce((s, x) => s + x.weight, 0);
  const known = signals.filter((x) => x.level !== "unknown");
  const knownWeight = known.reduce((s, x) => s + x.weight, 0);
  const score = knownWeight ? Math.round((100 * known.reduce((s, x) => s + x.weight * x.points, 0)) / knownWeight) : null;
  const knownPercent = total ? Math.round((100 * knownWeight) / total) : 0;
  const hard = known.some((x) => x.hard);
  const trouble = known.some((x) => x.level === "risk");
  let status = "healthy";
  if (hard || (trouble && score < config.atRiskBelow)) status = "at_risk";
  else if (knownPercent < config.minKnownPercent) status = "unclear";
  else if (score < config.atRiskBelow) status = "at_risk";
  else if (trouble) status = "watch"; // never "healthy" with a red reason on it
  // The number never argues with the label: no score when too little is known, and a low one when they are leaving or not paying.
  const shown = status === "unclear" ? null : hard ? Math.min(score, config.leavingScoreCap) : score;
  return { status, score: shown, knownPercent, signals };
}

module.exports = { scoreHealth, num, word };
