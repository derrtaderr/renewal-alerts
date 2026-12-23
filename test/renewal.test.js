const test = require("node:test");
const assert = require("node:assert");
const { planRun, windowFor, readDate } = require("../src/renewal.js");
const { NOW, config, record, sample } = require("./helpers.js");
const one = (id, extra, cfg, now) => planRun([record(sample.find((c) => c.id === id), now || NOW, extra)], cfg || config(), now || NOW);

test("every sample customer gets the answer in the key", () => {
  const plan = planRun(sample.map((c) => record(c)), config(), NOW);
  for (const c of sample) {
    const a = plan.alerts.find((x) => x.companyId === c.id);
    assert.equal(Boolean(a), c.expect.alert, `${c.id} alert`);
    if (!a) continue;
    const u = plan.updates.find((x) => x.id === c.id).properties;
    assert.equal(a.status, c.expect.status, `${c.id} status`);
    assert.equal(u.ra_health_score, c.expect.score === null ? "" : String(c.expect.score), `${c.id} score`);
    assert.equal(a.key.split("#")[0].split("|").pop(), String(c.expect.slot), `${c.id} window`);
  }
});
test("the score never contradicts the label", () => {
  const unclear = one("C3").alerts[0];
  assert.match(unclear.text, /\*Unclear\* \(only 20% of the picture is known\)/);
  assert.doesNotMatch(unclear.text + unclear.brief, /out of 100/);
  for (const c of sample) for (const a of one(c.id).alerts) {
    const m = a.text.match(/(\d+) out of 100/);
    if (m) assert.equal(Number(m[1]) < 60, a.status === "at_risk", `${c.id}: ${a.status} ${m[1]}`);
  }
});
test("windows include their edge", () => {
  assert.deepEqual([91, 90, 61, 60, 30, 0].map((d) => windowFor(d, [90, 60, 30])), [null, 90, 90, 60, 30, 30]);
});
test("one alert per window, then again in the next", () => {
  const key = one("C1").alerts[0].key;
  assert.equal(one("C1", { ra_last_alert: key }).alerts.length, 0);
  assert.equal(one("C1", { ra_last_alert: key.replace("|90", "|60") }).alerts.length, 1);
});
test("an account that turns at risk inside a window alerts once more, and only once", () => {
  const key = one("C1").alerts[0].key;
  const worse = { ra_last_alert: key, rs_usage_trend: "down", rs_active_users_30d: "3", rs_billing_status: "past_due" };
  const again = one("C1", worse).alerts;
  assert.equal(again.length, 1);
  assert.equal(one("C1", { ...worse, ra_last_alert: again[0].key }).alerts.length, 0);
});
test("getting better does not alert again", () => {
  const key = one("C2").alerts[0].key;
  assert.equal(one("C2", { ra_last_alert: key, rs_usage_trend: "up", rs_active_users_30d: "50", open_tickets: "0", notes_last_contacted: NOW.toISOString() }).alerts.length, 0);
});
test("next year's renewal alerts again", () => {
  assert.equal(one("C1", { ra_last_alert: "2026-04-05|90#healthy" }).alerts.length, 1);
});
test("unchanged health is not written again", () => {
  const saved = one("C1").updates[0].properties;
  assert.equal(one("C1", saved).updates.length, 0);
});
test("a canceling customer is caught with no renewal date and never told it renews", () => {
  const a = one("C4").alerts[0];
  assert.match(a.text, /is set to cancel/);
  assert.doesNotMatch(a.text + a.brief + a.task.subject, /null|undefined|NaN|renews in/);
  assert.match(a.brief, /Ask what led them to cancel/);
  assert.match(one("C4", { rs_renewal_date: "2027-02-01" }).alerts[0].text, /is set to cancel \(2027-02-01\)/);
});
test("days are counted in the configured timezone", () => {
  const late = new Date("2027-01-11T05:00:00Z"); // still Jan 10 in Los Angeles
  assert.match(one("C1", { rs_renewal_date: "2027-01-11" }, config(), late).alerts[0].text, /renews in 1 day \(/);
  assert.match(one("C1", { rs_renewal_date: "2027-01-11" }, config({ timezone: "UTC" }), late).alerts[0].text, /renews today/);
});
test("filters: small accounts and monthly plans are left out, unknown revenue is not", () => {
  assert.equal(one("C7", {}, config({ minMrr: 1000 })).alerts.length, 0);
  assert.equal(one("C8", {}, config({ minMrr: 1000 })).alerts.length, 1);
  assert.equal(one("C1", { term: "month" }, config({ intervalField: "term" })).alerts.length, 0);
  assert.equal(one("C1", { term: "year" }, config({ intervalField: "term" })).alerts.length, 1);
});
test("names cannot break Slack or HubSpot formatting", () => {
  const a = one("C1", { name: "<!channel> *A&B* <script>x</script>" }).alerts[0];
  assert.ok(!a.text.includes("<!channel>"));
  assert.ok(!a.brief.includes("<script>"));
});
test("no owner: says so, and the task goes to the fallback", () => {
  const a = one("C1", { hubspot_owner_id: null }, config({ fallbackOwnerId: "99" })).alerts[0];
  assert.equal(a.ownerId, "99");
  assert.match(a.text, /nobody\. Assign one/);
  assert.match(one("C1").alerts[0].text, /<@U77>/);
});
test("missing data is named in the alert and the brief", () => {
  const a = one("C3").alerts[0];
  assert.match(a.text, /Can't tell: usage trend, seats used, open support tickets, last conversation/);
  assert.match(a.brief, /What we can't tell/);
  assert.match(one("C8").alerts[0].brief, /Pays: not known/);
});
test("the task is due before the renewal", () => {
  assert.equal(one("C7").alerts[0].task.due, "2027-01-10T17:00:00Z");
  assert.equal(one("C1").alerts[0].task.due, "2027-01-13T17:00:00Z");
});
test("dates read from both HubSpot field types", () => {
  assert.equal(readDate("2027-01-15"), "2027-01-15");
  assert.equal(readDate("2027-01-15T00:00:00Z"), "2027-01-15");
  for (const v of [null, "", "soon", "2027-13-40"]) assert.equal(readDate(v), null);
});
test("a company in both searches is handled once", () => {
  const r = record(sample[3]);
  assert.equal(planRun([r, r], config(), NOW).alerts.length, 1);
});
