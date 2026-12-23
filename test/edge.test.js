const test = require("node:test");
const assert = require("node:assert");
const { planRun, addDays, dayIn } = require("../src/renewal.js");
const { scoreHealth } = require("../src/health.js");
const { searchRequests } = require("../src/hubspot.js");
const { NOW, config } = require("./helpers.js");
const { rng, WORLDS, makeCustomer, hubspotRecord, DAY } = require("../sim/world.js");
const cfg = config();
const ago = (d) => new Date(NOW.getTime() - d * DAY).toISOString();

// Best to worst for each input, so "worse" is well defined. null is missing.
const AXES = {
  usageTrend: ["up", "down", "none", null],
  activeUsers: ["20", "14", "13", "8", "7", "0", null],
  billingStatus: ["active", "paused", "past_due", "unpaid", "canceling", null],
  openTickets: ["0", "1", "2", "3", "40", null],
  lastContacted: [ago(0), ago(30), ago(31), ago(60), ago(61), ago(900), null],
};
const RANK = { healthy: 0, watch: 1, at_risk: 2 };
const all = Object.entries(AXES).reduce((acc, [k, vs]) => acc.flatMap((o) => vs.map((v) => ({ ...o, [k]: v }))), [{ seats: "20" }]);
const S = (c) => scoreHealth(c, cfg, NOW);

test(`every combination of signals (${all.length}) keeps the promises`, () => {
  for (const c of all) {
    const h = S(c); const say = JSON.stringify(c);
    const red = h.signals.some((s) => s.level === "risk");
    if (h.status === "healthy") { assert.ok(!red, `healthy with a red reason: ${say}`); assert.ok(h.score >= 60 && h.knownPercent >= 60, say); }
    if (h.status === "unclear") assert.equal(h.score, null, say); else assert.ok(h.score >= 0 && h.score <= 100, say);
    if (h.status === "at_risk") assert.ok(red || h.score < 60, `at risk for no reason: ${say}`);
    if (["canceling", "unpaid"].includes(c.billingStatus)) assert.ok(h.status === "at_risk" && h.score <= 25, say);
    for (const s of h.signals) assert.ok(s.text && !/null|undefined|NaN/.test(s.text), say);
  }
});
test("making any one signal worse never makes the account look better", () => {
  for (const c of all) for (const [k, vs] of Object.entries(AXES)) {
    const i = vs.indexOf(c[k]);
    if (c[k] === null || vs[i + 1] === null) continue;
    const a = S(c); const b = S({ ...c, [k]: vs[i + 1] });
    if (a.status !== "unclear" && b.status !== "unclear") assert.ok(RANK[b.status] >= RANK[a.status], `${k} ${c[k]} to ${vs[i + 1]}: ${a.status} to ${b.status} ${JSON.stringify(c)}`);
    if (a.status === "at_risk") assert.equal(b.status, "at_risk", JSON.stringify(c));
  }
});
test("losing a field never makes an unclear account healthy, only marks one at risk when what is left scores under 60, and the gap is always named", () => {
  for (const c of all) for (const k of Object.keys(AXES)) {
    if (c[k] === null) continue;
    const a = S(c); const b = S({ ...c, [k]: null });
    // Watch is allowed: with no seat numbers, "usage is down but most seats are active" can no longer be said.
    if (a.status === "healthy") assert.ok(b.status !== "at_risk" || b.score < 60, JSON.stringify(c));
    assert.ok(b.signals.some((s) => s.level === "unknown"), JSON.stringify(c));
    if (a.status === "unclear") assert.notEqual(b.status, "healthy", JSON.stringify(c));
  }
});
test("impossible or odd values are unknown, never good", () => {
  const lvl = (o, k) => S({ seats: "20", activeUsers: "18", ...o }).signals.find((s) => s.key === k).level;
  for (const o of [{ activeUsers: "-3" }, { seats: "0" }, { seats: "-5" }, { seats: "many" }, { seats: "1" }]) assert.equal(lvl(o, "seats"), "unknown", JSON.stringify(o));
  assert.equal(lvl({ activeUsers: "25" }, "seats"), "good"); // more users than seats: they need more seats
  assert.equal(lvl({ openTickets: "-1" }, "tickets"), "unknown");
  assert.equal(lvl({ lastContacted: ago(-10) }, "contact"), "unknown");
  assert.equal(lvl({ lastContacted: "not a date" }, "contact"), "unknown");
  for (const v of ["Past Due", "past-due", " PAST_DUE "]) assert.equal(lvl({ billingStatus: v }, "billing"), "risk", v);
});

const rec = (o = {}) => ({ id: "9", properties: { name: "Edge Demo", hubspot_owner_id: "77", rs_renewal_date: "2027-02-20", rs_mrr: "900", rs_billing_status: "active", rs_seat_count: "20", rs_active_users_30d: "18", rs_usage_trend: "flat", open_tickets: "0", notes_last_contacted: ago(3), ...o } });
const run = (o, now = NOW) => planRun([rec(o)], cfg, now);

test("a renewal date that moves a few days does not alert twice; a new year's date does", () => {
  const key = run().alerts[0].key;
  for (const d of ["2027-02-17", "2027-02-25"]) assert.equal(run({ rs_renewal_date: d, ra_last_alert: key }).alerts.length, 0, d);
  assert.equal(run({ rs_renewal_date: "2028-02-20", ra_last_alert: key }, new Date("2028-01-10T18:00:00Z")).alerts.length, 1);
});
test("cancel, change of mind, cancel again: both cancellations alert", () => {
  const cancel = { rs_billing_status: "canceling", rs_renewal_date: "" };
  const first = run(cancel).alerts[0].key;
  assert.equal(run({ ...cancel, ra_last_alert: first }).alerts.length, 0);
  const back = run({ rs_renewal_date: "2027-11-01", ra_last_alert: first });
  assert.equal(back.alerts.length, 0);
  assert.deepEqual([back.updates.length, back.updates[0].properties.ra_last_alert, back.updates[0].properties.ra_health], [1, "", "healthy"]);
  assert.equal(run({ ...cancel, ra_last_alert: "" }).alerts.length, 1);
  const asks = searchRequests(cfg, NOW)[0].body.filterGroups.flatMap((g) => g.filters);
  assert.ok(asks.some((f) => f.propertyName === "ra_last_alert" && f.value === first), "the search has to find them after they change their mind");
});
test("leap day, year end and clock changes count days correctly", () => {
  const days = (date, now) => run({ rs_renewal_date: date }, new Date(now)).alerts[0].text.match(/renews in (\d+) days/)[1];
  assert.equal(days("2028-03-01", "2028-02-01T18:00:00Z"), "29");
  assert.equal(days("2027-01-15", "2026-12-20T18:00:00Z"), "26");
  assert.equal(days("2027-04-01", "2027-03-01T18:00:00Z"), "31"); // US clocks go forward on March 14
});
test("a past renewal date is left alone, and empty windows stop the run", () => {
  assert.equal(run({ rs_renewal_date: "2027-01-09" }).alerts.length, 0);
  assert.throws(() => searchRequests({ ...cfg, windows: [] }, NOW), /windows is empty/);
});

test("a year of mornings for 300 customers: every alert that is due, none twice, even when the workflow is down for a week", () => {
  const r = rng(5); const term = Date.UTC(2026, 0, 15, 18); let alerts = 0;
  for (let i = 0; i < 300; i++) {
    const c = makeCustomer(i, Object.keys(WORLDS)[i % 6], r);
    const down = r.between(230, 350); const saved = {}; const sent = [];
    for (let day = 0; day <= 365; day++) {
      if (day >= down && day < down + 7) continue;
      const record = hubspotRecord(c, day, term); Object.assign(record.properties, saved);
      const plan = planRun([record], cfg, new Date(term + day * DAY));
      for (const u of plan.updates) Object.assign(saved, u.properties);
      for (const a of plan.alerts) { sent.push([day, a.key]); saved.ra_last_alert = a.key; }
    }
    alerts += sent.length;
    const keys = sent.map(([, k]) => k);
    assert.equal(new Set(keys).size, keys.length, `customer ${i} got the same alert twice: ${keys}`);
    const stops = c.cancelsOn === null ? 366 : c.cancelsOn;
    for (const [win, opens, closes] of [[90, 275, 305], [60, 305, 335], [30, 335, 366]]) {
      const firstDay = opens >= down && opens < down + 7 ? Math.ceil(down + 7) : opens;
      const due = firstDay < closes && firstDay < stops;
      const got = sent.filter(([, k]) => k.includes(`|${win}#`));
      if (due) assert.ok(got.length >= 1 && got[0][0] === firstDay, `customer ${i} window ${win}: ${JSON.stringify(sent)}`);
      assert.ok(got.length <= 2, `customer ${i} window ${win} alerted ${got.length} times`);
      if (got.length === 2) assert.match(got[1][1], /at_risk$/);
    }
    const canceled = sent.filter(([, k]) => k.startsWith("canceling"));
    assert.equal(canceled.length, c.cancelsOn === null || (c.cancelsOn >= 359 && down + 7 > 365) ? 0 : 1, `customer ${i} canceling`);
    if (canceled.length) assert.ok(canceled[0][0] - c.cancelsOn <= 8);
  }
  assert.ok(alerts > 800, `only ${alerts} alerts in the year`);
});
