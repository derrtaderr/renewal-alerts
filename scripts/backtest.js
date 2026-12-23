// Runs the score on renewals you already know the outcome of. Usage: npm run backtest -- your-renewals.csv
// One row per past renewal, with the values as they stood about 60 days before it. Leave a cell empty if you don't know it.
// Columns: customer, renewed (yes or no), billing_status, seats, active_users, usage_trend, open_tickets, days_since_contact
const fs = require("node:fs");
const { scoreHealth, num, word } = require("../src/health.js");
const config = require("../src/config.example.js");

function parseCsv(text) {
  const rows = [[""]]; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]; const row = rows[rows.length - 1];
    if (quoted) { if (ch !== '"') row[row.length - 1] += ch; else if (text[i + 1] === '"') { row[row.length - 1] += '"'; i++; } else quoted = false; }
    else if (ch === '"') quoted = true;
    else if (ch === ",") row.push("");
    else if (ch === "\n") rows.push([""]);
    else if (ch !== "\r" && ch !== "\uFEFF") row[row.length - 1] += ch;
  }
  const [head, ...body] = rows.filter((r) => r.some((x) => x.trim()));
  const names = (head || []).map(word);
  return body.map((r) => Object.fromEntries(names.map((n, i) => [n, (r[i] || "").trim()])));
}
function backtest(rows, now = new Date()) {
  if (!rows.length) throw new Error("No renewals in the file.");
  const out = { at_risk: { left: 0, renewed: 0 }, watch: { left: 0, renewed: 0 }, healthy: { left: 0, renewed: 0 }, unclear: { left: 0, renewed: 0 } };
  rows.forEach((r, i) => {
    const renewed = { yes: true, true: true, 1: true, no: false, false: false, 0: false }[word(r.renewed)];
    if (renewed === undefined) throw new Error(`Row ${i + 2}: "renewed" has to be yes or no, and it says "${r.renewed || ""}".`);
    const days = num(r.days_since_contact);
    const h = scoreHealth({ usageTrend: r.usage_trend, seats: r.seats, activeUsers: r.active_users, billingStatus: r.billing_status, openTickets: r.open_tickets, lastContacted: days === null ? null : new Date(now - days * 864e5).toISOString() }, config, now);
    out[h.status][renewed ? "renewed" : "left"]++;
  });
  return out;
}
function report(out) {
  const lines = Object.entries(out).map(([k, v]) => { const n = v.left + v.renewed; return `${k.replace("_", " ").padEnd(8)}  ${String(n).padStart(5)} customers  ${String(v.left).padStart(5)} left${n ? `  (${Math.round((100 * v.left) / n)}%)` : ""}`; });
  const left = Object.values(out).reduce((s, v) => s + v.left, 0);
  lines.push("", left ? `${out.at_risk.left + out.watch.left} of the ${left} customers who left were marked at risk or watch.` : "Nobody in this file left, so it cannot show whether the score spots leavers.");
  if (left && left < 20) lines.push(`Only ${left} left, so treat these percentages as a rough guide.`);
  return lines.join("\n");
}
if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error("Usage: npm run backtest -- your-renewals.csv"); process.exitCode = 1; }
  else try { console.log(report(backtest(parseCsv(fs.readFileSync(file, "utf8"))))); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
module.exports = { parseCsv, backtest, report };
