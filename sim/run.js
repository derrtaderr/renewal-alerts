// Scores simulated renewals with the shipped code and reports who left. Run: npm run simulate (about 20 seconds)
//
// PASS MARKS. The first run (commit 4391fd2) failed its marks and led to three changes in the score: see docs/renewal-test.md.
// One mark, "ranking of 0.70", was above what any formula could reach from these fields, so ranking is now judged against
// the best formula fitted to the same fields. These marks and the new seeds were committed before the second run.
const { execFile } = require("node:child_process");
const base = require("../src/config.example.js");
const { planRun } = require("../src/renewal.js");
const { rng, WORLDS, makeCustomer, drawnWorld, hubspotRecord, DAY } = require("./world.js");

const PASS = {
  riskToHealthy: 3,         // typical: at-risk customers leave at 3 times the rate of healthy ones, or more
  shareOfBest: 0.95,        // every world: ranking at least 95% of the best formula fitted to the same fields
  randomBand: [0.47, 0.53], // random: no better than a coin flip, or the test itself is leaking
  drawnWorlds: 0.9,         // in 9 of 10 worlds drawn at random, at-risk customers leave at twice the rate of healthy ones, or more
};
const N = 10000;
const SEED = 20261223;      // customers the score was never adjusted on (the first run used seed 1)
const TERM = Date.UTC(2026, 0, 15, 18);
const config = { ...base, portalId: "1", fields: { ...base.fields, openTickets: "open_tickets" }, windows: [365] };
const USAGE = ["rs_seat_count", "rs_active_users_30d", "rs_usage_trend"];
const FIELDS = [...USAGE, "rs_billing_status", "open_tickets", "notes_last_contacted"];
const GAPS = { "nothing missing": () => new Set(), "3 in 10 fields blank": (r) => new Set(FIELDS.filter(() => r.chance(0.3))), "no usage data": () => new Set(USAGE), "no tickets or calls": () => new Set(["open_tickets", "notes_last_contacted"]), "billing only": () => new Set(FIELDS.filter((f) => f !== "rs_billing_status")) };

// Chance that a random leaver ranks as riskier than a random stayer. 0.5 is a coin flip.
function ranking(rows, risk) {
  const s = rows.map((r) => [risk(r), r.leaves]).sort((a, b) => a[0] - b[0]);
  let sum = 0; let n1 = 0;
  for (let i = 0; i < s.length;) { let j = i; while (j < s.length && s[j][0] === s[i][0]) j++; for (let k = i; k < j; k++) if (s[k][1]) { sum += (i + j + 1) / 2; n1++; } i = j; }
  const n0 = s.length - n1;
  return n1 && n0 ? (sum - (n1 * (n1 + 1)) / 2) / (n1 * n0) : null;
}
// Customers already set to cancel are left out: flagging them proves nothing.
function score(world, daysOut, { seed = SEED, blank = () => new Set(), n = N } = {}) {
  const r = rng(seed); const rows = []; const day = 365 - daysOut; const now = new Date(TERM + day * DAY);
  for (let i = 0; i < n; i++) {
    const c = makeCustomer(i, world, r);
    const gaps = blank(r);
    if (c.cancelsOn !== null && day >= c.cancelsOn) continue;
    const u = planRun([hubspotRecord(c, day, TERM, gaps)], config, now).updates[0].properties;
    rows.push({ leaves: c.leaves, status: u.ra_health, score: u.ra_health_score === "" ? null : Number(u.ra_health_score), p: hubspotRecord(c, day, TERM).properties, now });
  }
  return rows;
}
const rate = (xs) => (xs.length ? xs.filter((x) => x.leaves).length / xs.length : null);
function summary(rows) {
  const by = (s) => rows.filter((x) => x.status === s);
  const leavers = rows.filter((x) => x.leaves);
  const out = { n: rows.length, left: rate(rows), ranking: ranking(rows.filter((x) => x.score !== null), (x) => -x.score) };
  for (const s of ["at_risk", "watch", "healthy", "unclear"]) out[s] = { left: rate(by(s)), share: by(s).length / rows.length, leavers: leavers.filter((x) => x.status === s).length / leavers.length };
  return out;
}

// The best formula: logistic regression on the same fields, fitted on other customers from the same world.
const inputs = ({ p, now }) => {
  const seats = Number(p.rs_seat_count); const used = Number(p.rs_active_users_30d) / seats; const t = Number(p.open_tickets);
  const days = p.notes_last_contacted ? (now - Date.parse(p.notes_last_contacted)) / DAY : 60;
  return [1, used, used * used, p.rs_usage_trend === "down" ? 1 : 0, p.rs_usage_trend === "up" ? 1 : 0, p.rs_billing_status === "past_due" ? 1 : 0, Math.min(t, 5) / 5, t / Math.sqrt(seats), Math.min(days, 120) / 120, Math.log(seats) / 5];
};
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
function solve(A, b) {
  const n = b.length; const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let m = i; for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[m][i])) m = k;
    [M[i], M[m]] = [M[m], M[i]];
    for (let k = 0; k < n; k++) if (k !== i) { const f = M[k][i] / M[i][i]; for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
function fit(rows) {
  const X = rows.map(inputs); let w = X[0].map(() => 0);
  for (let it = 0; it < 12; it++) {
    const g = w.map((v) => -1e-3 * v); const H = w.map((_, i) => w.map((__, j) => (i === j ? 1e-3 : 0)));
    X.forEach((x, i) => { const q = 1 / (1 + Math.exp(-dot(x, w))); const v = q * (1 - q); const e = (rows[i].leaves ? 1 : 0) - q; for (let a = 0; a < x.length; a++) { g[a] += e * x[a]; for (let b = 0; b < x.length; b++) H[a][b] += v * x[a] * x[b]; } });
    const step = solve(H, g); w = w.map((v, i) => v + step[i]);
  }
  return w;
}

const TASKS = {
  ...Object.fromEntries(Object.keys(WORLDS).map((w) => [`world:${w}`, () => {
    const rows = score(w, 60); const best = fit(score(w, 60, { seed: SEED + 1 }));
    const alone = { "usage trend": (x) => (["down", "none"].includes(x.p.rs_usage_trend) ? 1 : 0), "seats used": (x) => -x.p.rs_active_users_30d / x.p.rs_seat_count, billing: (x) => (x.p.rs_billing_status === "past_due" ? 1 : 0), tickets: (x) => Number(x.p.open_tickets), "last call": (x) => -Date.parse(x.p.notes_last_contacted || 0) };
    return { ...summary(rows), best: ranking(rows, (x) => dot(inputs(x), best)), alone: Object.fromEntries(Object.entries(alone).map(([k, f]) => [k, ranking(rows, f)])) };
  }])),
  days: () => [90, 60, 30, 7].map((d) => [`${d} days`, summary(score("typical", d))]),
  gaps: () => Object.entries(GAPS).map(([k, blank]) => [k, summary(score("typical", 60, { blank }))]),
  ...Object.fromEntries([0, 1, 2, 3].map((k) => [`drawn:${k}`, () => Array.from({ length: 10 }, (_, i) => summary(score(drawnWorld(7000 + k * 10 + i), 60, { n: 5000, seed: SEED + 100 + k * 10 + i }))) ])),
};
const pct = (x) => (x === null ? "-" : `${Math.round(100 * x)}%`);
const HEAD = (first, extra = "") => `| ${first} | Customers | Left overall | At risk | Watch | Healthy | Unclear | Leavers marked at risk or watch |${extra}\n|---|---|---|---|---|---|---|---|${extra ? "---|---|" : ""}`;
const cell = (s) => (s.share ? `${pct(s.left)} left (${pct(s.share)} of accounts)` : "none");
const line = (name, s) => `| ${name} | ${s.n} | ${pct(s.left)} | ${cell(s.at_risk)} | ${cell(s.watch)} | ${cell(s.healthy)} | ${cell(s.unclear)} | ${pct(s.at_risk.leavers + s.watch.leavers)} |`;

async function main() {
  const names = Object.keys(TASKS); const got = {}; const queue = [...names];
  const one = (n) => new Promise((ok, no) => execFile(process.execPath, [__filename, "--task", n], { maxBuffer: 1e8 }, (e, out) => (e ? no(e) : ok(JSON.parse(out)))));
  await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) { const n = queue.shift(); got[n] = await one(n); } }));
  let failed = 0;
  const check = (what, ok) => { if (!ok) failed++; console.log(`${ok ? "pass" : "FAIL"}  ${what}`); };
  console.log(`Worlds, 60 days before renewal\n\n${HEAD("World", " Ranking | Best possible |")}`);
  for (const w of Object.keys(WORLDS)) { const s = got[`world:${w}`]; console.log(`${line(WORLDS[w].about, s)} ${s.ranking.toFixed(2)} | ${s.best.toFixed(2)} |`); }
  console.log(`\nTypical world, by days before renewal\n\n${HEAD("When")}`); for (const [k, s] of got.days) console.log(line(k, s));
  console.log(`\nTypical world, 60 days before renewal, with data missing\n\n${HEAD("Data")}`); for (const [k, s] of got.gaps) console.log(line(k, s));
  const drawn = [0, 1, 2, 3].flatMap((k) => got[`drawn:${k}`]);
  const ratio = drawn.map((s) => s.at_risk.left / s.healthy.left).sort((a, b) => a - b);
  console.log(`\n${drawn.length} worlds drawn at random: at-risk customers left at ${ratio[0].toFixed(1)}x to ${ratio.at(-1).toFixed(1)}x the rate of healthy ones, middle ${ratio[ratio.length >> 1].toFixed(1)}x\n`);
  const t = got["world:typical"];
  check(`at risk leave ${(t.at_risk.left / t.healthy.left).toFixed(1)}x as often as healthy (need ${PASS.riskToHealthy}x)`, t.at_risk.left / t.healthy.left >= PASS.riskToHealthy);
  for (const w of Object.keys(WORLDS).filter((x) => x !== "random")) { const s = got[`world:${w}`]; check(`${w}: ranking ${s.ranking.toFixed(3)} is ${pct(s.ranking / s.best)} of the best possible ${s.best.toFixed(3)} (need ${pct(PASS.shareOfBest)})`, s.ranking / s.best >= PASS.shareOfBest); }
  const z = got["world:random"].ranking; check(`random: ranking ${z.toFixed(3)} (need ${PASS.randomBand.join(" to ")})`, z >= PASS.randomBand[0] && z <= PASS.randomBand[1]);
  for (const [k, v] of Object.entries(t.alone)) check(`better than ${k} alone (${v.toFixed(3)})`, t.ranking > v);
  const good = ratio.filter((x) => x >= 2).length / ratio.length; check(`at least twice the rate in ${pct(good)} of worlds drawn at random (need ${pct(PASS.drawnWorlds)})`, good >= PASS.drawnWorlds);
  process.exitCode = failed ? 1 : 0;
}
if (require.main === module) {
  const i = process.argv.indexOf("--task");
  if (i > 0) console.log(JSON.stringify(TASKS[process.argv[i + 1]]())); else main();
}
module.exports = { score, summary, ranking };
