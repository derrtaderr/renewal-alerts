// When a customer gets an alert, and what the alert, the brief and the task say.
const { scoreHealth, num, word } = require("./health.js");

const STATUS_LABEL = { healthy: "Healthy", watch: "Watch", at_risk: "At risk", unclear: "Unclear" };

function dayIn(date, timezone) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
const dayNumber = (ymd) => Math.round(Date.parse(`${ymd}T00:00:00Z`) / 864e5);
const addDays = (ymd, n) => new Date((dayNumber(ymd) + n) * 864e5).toISOString().slice(0, 10);

// A HubSpot date field reads "2027-01-15"; a date and time field reads as a full timestamp.
function readDate(v) {
  const m = String(v || "").match(/^(\d{4}-\d{2}-\d{2})/);
  return m && !Number.isNaN(Date.parse(`${m[1]}T00:00:00Z`)) ? m[1] : null;
}

function readCompany(rec, config) {
  const p = rec.properties || {};
  const c = { id: String(rec.id), name: p.name || p.domain || `Company ${rec.id}`, ownerId: p.hubspot_owner_id || null, lastAlert: p.ra_last_alert || "", interval: config.intervalField ? p[config.intervalField] : null,
    saved: { health: p.ra_health || "", score: p.ra_health_score || "", reasons: p.ra_health_reasons || "" } };
  for (const [key, field] of Object.entries(config.fields)) c[key] = field ? p[field] : null;
  c.renewalDate = readDate(c.renewalDate);
  return c;
}

// The smallest window the renewal has entered: 45 days out with 90/60/30 is the 60 window.
function windowFor(daysLeft, windows) {
  const open = windows.filter((w) => daysLeft <= w);
  return open.length ? Math.min(...open) : null;
}

// A renewal date that moves by a few days is the same renewal, not a new one.
function sameSlot(a, b) {
  if (a === b) return true;
  const [dayA, winA] = a.split("|");
  const [dayB, winB] = b.split("|");
  return Boolean(winA) && winA === winB && Math.abs(dayNumber(dayA) - dayNumber(dayB)) <= 20;
}

const plain = (s) => String(s === null || s === undefined ? "" : s).replace(/[\r\n\t]+/g, " ").trim();
const slackSafe = (s) => plain(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/[*_~`]/g, "");
const html = (s) => plain(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const money = (n, currency) => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(n);

const ASK = {
  usage: { risk: "What changed in the last month? Who stopped using it, and why?", watch: "Usage dipped. Ask whether it is a quiet month or something changed." },
  seats: { risk: "Which teams were meant to use the empty seats? Offer help getting them started before price comes up.", watch: "Who has a seat and has not started? Ask what would help." },
  billing: { risk: "Sort out billing with their finance contact before the renewal call.", watch: "Ask when they expect billing to restart." },
  tickets: { risk: "Read the open tickets first and bring an answer on each one.", watch: "Check the open ticket and know where it stands." },
  contact: { risk: "Open with a check-in, not the renewal. It has been a while.", watch: "Book the renewal call now." },
};

function questionsFor(health) {
  const asks = [];
  for (const level of ["risk", "watch"]) for (const s of health.signals.filter((x) => x.level === level)) {
    if (s.key === "billing" && s.hard && /cancel/.test(s.text)) asks.unshift("Ask what led them to cancel, and what would have to be true for them to stay.");
    else if (ASK[s.key] && ASK[s.key][level]) asks.push(ASK[s.key][level]);
  }
  if (!asks.length) asks.push("Ask what they want to get done next year, and whether the plan they have still fits.");
  return asks;
}

function whenText(c, daysLeft, canceling) {
  if (canceling) return c.renewalDate ? `is set to cancel (${c.renewalDate})` : "is set to cancel";
  if (daysLeft === 0) return `renews today (${c.renewalDate})`;
  return `renews in ${daysLeft} day${daysLeft === 1 ? "" : "s"} (${c.renewalDate})`;
}

function factLines(c, config) {
  const mrr = num(c.mrr);
  const owed = num(c.outstanding);
  const out = [mrr === null ? "Pays: not known" : `Pays: ${money(mrr, config.currency)} a month (${money(mrr * 12, config.currency)} a year)`];
  if (plain(c.plan)) out.push(`Plan: ${plain(c.plan)}`);
  if (owed) out.push(`Owes: ${money(owed, config.currency)}`);
  return out;
}

function buildAlert(c, health, when, today, daysLeft, key, config) {
  const reasons = health.signals.filter((s) => s.level !== "unknown").sort((a, b) => ["risk", "watch", "good"].indexOf(a.level) - ["risk", "watch", "good"].indexOf(b.level));
  const unknown = health.signals.filter((s) => s.level === "unknown").map((s) => s.text);
  const asks = questionsFor(health);
  const label = STATUS_LABEL[health.status];
  const scoreText = health.score === null ? `only ${health.knownPercent}% of the picture is known` : `${health.score} out of 100`;
  const ownerId = c.ownerId || config.fallbackOwnerId;
  const mention = ownerId && config.slack.mentions[ownerId];
  const mrr = num(c.mrr);
  const link = `https://app.hubspot.com/contacts/${config.portalId}/record/0-2/${c.id}`;
  const mark = { risk: "🔴", watch: "🟡", good: "🟢" };
  const text = [
    `*${slackSafe(c.name)}* ${when}`,
    `*${label}* (${scoreText})${mrr === null ? "" : ` · ${money(mrr, config.currency)} a month`}`,
    ...reasons.map((r) => `${mark[r.level]} ${slackSafe(r.text)}`),
    ...(unknown.length ? [`⚪ Can't tell: ${unknown.join(", ").toLowerCase()}`] : []),
    `Owner: ${mention ? `<@${mention}>` : c.ownerId ? "see HubSpot" : "nobody. Assign one."}`,
    `<${link}|Open the prep brief in HubSpot>`,
  ].join("\n");
  const list = (xs) => `<ul>${xs.map((x) => `<li>${html(x)}</li>`).join("")}</ul>`;
  const brief = [`<p><strong>Renewal brief: ${html(c.name)}</strong><br>Written ${today}. ${html(c.name)} ${html(when)}.</p>`,
    `<p><strong>${label}</strong>: ${scoreText}${health.score === null ? "" : `, from ${health.knownPercent}% of the picture`}.</p>`,
    `<p><strong>The account</strong></p>${list(factLines(c, config))}`,
    `<p><strong>What we know</strong></p>${list(reasons.length ? reasons.map((r) => r.text) : ["Nothing yet. None of the health fields are filled in."])}`,
    ...(unknown.length ? [`<p><strong>What we can't tell</strong></p>${list(unknown)}`] : []),
    `<p><strong>Bring to the call</strong></p>${list(asks)}`].join("");
  const due = daysLeft === null ? addDays(today, 1) : addDays(today, Math.max(0, Math.min(config.taskDueInDays, daysLeft)));
  return { companyId: c.id, name: c.name, key, ownerId, status: health.status, text, brief,
    task: { subject: `${plain(c.name)} ${when}: ${label.toLowerCase()}`, body: `The prep brief is in the notes on this company.<br>Start here: ${html(asks[0])}`, due: `${due}T17:00:00Z` } };
}

const healthFields = (health) => ({ ra_health: health.status, ra_health_score: health.score === null ? "" : String(health.score),
  ra_health_reasons: health.signals.map((s) => (s.level === "unknown" ? `Can't tell: ${s.text.toLowerCase()}` : s.text)).join("\n") });

// Returns the health to save on every company, and an alert for the ones that need one.
function planRun(records, config, now) {
  const today = dayIn(now, config.timezone);
  const plan = { updates: [], alerts: [], skipped: [] };
  const seen = new Set();
  for (const rec of records) {
    const c = readCompany(rec, config);
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    const skip = (why) => plan.skipped.push({ id: c.id, name: c.name, why });
    const canceling = config.cancelingValues.map(word).includes(word(c.billingStatus));
    const daysLeft = c.renewalDate ? dayNumber(c.renewalDate) - dayNumber(today) : null;
    const win = daysLeft !== null && daysLeft >= 0 ? windowFor(daysLeft, config.windows) : null;
    // They cancelled, then changed their mind. Forget the old alert so a second cancellation is not missed.
    const lastSlotOnFile = c.lastAlert.split("#")[0];
    if (win === null && !canceling && lastSlotOnFile === "canceling") plan.updates.push({ id: c.id, properties: { ...healthFields(scoreHealth(c, config, now)), ra_last_alert: "" } });
    if (win === null && !canceling) { skip("no renewal in the windows"); continue; }
    if (config.intervalField && config.skipIntervals.map(word).includes(word(c.interval)) && !canceling) { skip("billing interval"); continue; }
    const mrr = num(c.mrr);
    if (mrr !== null && mrr < config.minMrr) { skip("under minMrr"); continue; }
    const health = scoreHealth(c, config, now);
    const fields = healthFields(health);
    if (c.saved.health !== fields.ra_health || c.saved.score !== fields.ra_health_score || c.saved.reasons !== fields.ra_health_reasons) plan.updates.push({ id: c.id, properties: fields });
    // One alert per window, plus one more if the account turns at risk inside it.
    const slot = canceling ? "canceling" : `${c.renewalDate}|${win}`;
    const [lastSlot, lastStatus] = c.lastAlert.split("#");
    if (sameSlot(lastSlot, slot) && (lastStatus === "at_risk" || health.status !== "at_risk")) continue;
    const useDays = win === null ? null : daysLeft;
    const shown = useDays === null ? { ...c, renewalDate: null } : c;
    plan.alerts.push(buildAlert(shown, health, whenText(shown, useDays, canceling), today, useDays, `${slot}#${health.status}`, config));
  }
  return plan;
}

module.exports = { planRun, windowFor, readDate, dayIn, addDays, questionsFor };
