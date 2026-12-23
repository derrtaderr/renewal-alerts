// Scores simulated renewals with the shipped code and reports who left. Run: npm run simulate
// PASS MARKS were written and committed before the first run.
const base = require("../src/config.example.js");
const { planRun } = require("../src/renewal.js");
const { rng, WORLDS, makeCustomer, hubspotRecord, DAY } = require("./world.js");

const PASS = {
  riskToHealthy: 3,        // typical: at-risk customers leave at 3 times the rate of healthy ones, or more
  ranking: 0.7,            // typical: a leaver scores below a stayer at least 70% of the time
  rankingElsewhere: 0.6,   // every other world where signals mean something
  randomBand: [0.47, 0.53],// random: no better than a coin flip, or the test itself is leaking
};
const PER_WORLD = Number(process.argv[2] || 10000);
const TERM = Date.UTC(2026, 0, 15, 18);
const config = { ...base, portalId: "1", fields: { ...base.fields, openTickets: "open_tickets" }, windows: [365] };
const USAGE = ["rs_seat_count", "rs_active_users_30d", "rs_usage_trend"];
const FIELDS = [...USAGE, "rs_billing_status", "open_tickets", "notes_last_contacted"];

// Chance that a random leaver ranks as riskier than a random stayer. 0.5 is a coin flip.
function ranking(rows, risk) {
  const s = rows.map((r) => [risk(r), r.leaves]).sort((a, b) => a[0] - b[0]);
  let sum = 0; let n1 = 0;
  for (let i = 0; i < s.length;) { let j = i; while (j < s.length && s[j][0] === s[i][0]) j++; for (let k = i; k < j; k++) if (s[k][1]) { sum += (i + j + 1) / 2; n1++; } i = j; }
  const n0 = s.length - n1;
  return n1 && n0 ? (sum - (n1 * (n1 + 1)) / 2) / (n1 * n0) : null;
}
function score(world, daysOut, { seed = 1, blank = () => new Set(), n = PER_WORLD, cfg = config } = {}) {
  const r = rng(seed); const rows = [];
  const day = 365 - daysOut; const now = new Date(TERM + day * DAY);
  for (let i = 0; i < n; i++) {
    const c = makeCustomer(i, world, r);
    const plan = planRun([hubspotRecord(c, day, TERM, blank(r))], cfg, now);
    const u = plan.updates[0].properties;
    rows.push({ leaves: c.leaves, canceling: c.cancelsOn !== null && day >= c.cancelsOn, status: u.ra_health, score: u.ra_health_score === "" ? null : Number(u.ra_health_score), rec: hubspotRecord(c, day, TERM) });
  }
  return rows;
}
const rate = (xs) => (xs.length ? xs.filter((x) => x.leaves).length / xs.length : null);
function summary(all) {
  // Customers already set to cancel are left out: flagging them proves nothing.
  const rows = all.filter((x) => !x.canceling);
  const by = (s) => rows.filter((x) => x.status === s);
  const leavers = rows.filter((x) => x.leaves);
  const share = (s) => by(s).length / rows.length;
  return { n: rows.length, left: rate(rows), atRisk: rate(by("at_risk")), healthy: rate(by("healthy")), unclear: rate(by("unclear")), flagged: share("at_risk"), unclearShare: share("unclear"), caught: leavers.filter((x) => x.status === "at_risk").length / leavers.length, ranking: ranking(rows.filter((x) => x.score !== null), (x) => -x.score) };
}
const pct = (x) => (x === null ? "-" : `${Math.round(100 * x)}%`);
const line = (name, s) => `| ${name} | ${s.n} | ${pct(s.left)} | ${pct(s.atRisk)} | ${pct(s.healthy)} | ${pct(s.flagged)} | ${pct(s.caught)} | ${s.ranking === null ? "-" : s.ranking.toFixed(2)} |`;
const HEAD = "| | Customers | Left | At risk: left | Healthy: left | Flagged at risk | Leavers flagged | Ranking |\n|---|---|---|---|---|---|---|---|";

function main() {
  const checks = [];
  const check = (what, ok) => { checks.push(ok); console.log(`${ok ? "pass" : "FAIL"}  ${what}`); };
  console.log(`\nBy world, 60 days out\n${HEAD}`);
  const res = {};
  for (const w of Object.keys(WORLDS)) { res[w] = summary(score(w, 60)); console.log(line(w, res[w])); }
  console.log(`\nTypical world, by days out\n${HEAD}`);
  for (const d of [90, 60, 30, 7]) console.log(line(`${d} days`, summary(score("typical", d))));
  console.log(`\nTypical world, 60 days out, with data missing\n${HEAD}`);
  const gaps = { "nothing missing": () => new Set(), "3 in 10 fields blank": (r) => new Set(FIELDS.filter(() => r.chance(0.3))), "no usage data": () => new Set(USAGE), "no tickets or calls": () => new Set(["open_tickets", "notes_last_contacted"]), "billing only": () => new Set(FIELDS.filter((f) => f !== "rs_billing_status")) };
  for (const [name, blank] of Object.entries(gaps)) { const s = summary(score("typical", 60, { blank })); console.log(`${line(name, s)} unclear ${pct(s.unclearShare)}`); }
  const rows = score("typical", 60).filter((x) => !x.canceling);
  const p = (x) => x.rec.properties;
  console.log("\nRanking from one signal alone, typical world, 60 days out");
  const single = { "usage trend": (x) => (["down", "none"].includes(p(x).rs_usage_trend) ? 1 : 0), "seats used": (x) => -p(x).rs_active_users_30d / p(x).rs_seat_count, billing: (x) => (p(x).rs_billing_status === "past_due" ? 1 : 0), tickets: (x) => Number(p(x).open_tickets), "last call": (x) => -Date.parse(p(x).notes_last_contacted || 0) };
  const singles = Object.entries(single).map(([k, f]) => [k, ranking(rows, f)]);
  for (const [k, v] of singles) console.log(`  ${k}: ${v.toFixed(2)}`);
  console.log("");
  const t = res.typical;
  check(`typical: at risk leave ${(t.atRisk / t.healthy).toFixed(1)}x as often as healthy (need ${PASS.riskToHealthy}x)`, t.atRisk / t.healthy >= PASS.riskToHealthy);
  check(`typical: ranking ${t.ranking.toFixed(3)} (need ${PASS.ranking})`, t.ranking >= PASS.ranking);
  for (const w of ["usage", "sudden", "noisy", "tiny"]) check(`${w}: ranking ${res[w].ranking.toFixed(3)} (need ${PASS.rankingElsewhere})`, res[w].ranking >= PASS.rankingElsewhere);
  check(`random: ranking ${res.random.ranking.toFixed(3)} (need ${PASS.randomBand.join(" to ")})`, res.random.ranking >= PASS.randomBand[0] && res.random.ranking <= PASS.randomBand[1]);
  for (const [k, v] of singles) check(`beats ${k} alone (${v.toFixed(3)})`, t.ranking > v);
  process.exitCode = checks.every(Boolean) ? 0 : 1;
}
if (require.main === module) main();
module.exports = { score, summary, ranking, config, TERM };
