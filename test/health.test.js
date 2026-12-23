const test = require("node:test");
const assert = require("node:assert");
const { scoreHealth, num } = require("../src/health.js");
const { NOW, config } = require("./helpers.js");
const good = { usageTrend: "up", seats: "10", activeUsers: "9", billingStatus: "active", openTickets: "0", lastContacted: "2027-01-08T00:00:00Z" };
const of = (o) => scoreHealth({ ...good, ...o }, config(), NOW);
const level = (h, k) => h.signals.find((x) => x.key === k).level;

test("a blank value is unknown, never zero", () => {
  for (const v of [null, undefined, "", "  ", "abc"]) assert.equal(num(v), null);
  assert.equal(num("0"), 0);
  assert.equal(level(of({ openTickets: "" }), "tickets"), "unknown");
  assert.equal(level(of({ activeUsers: null }), "seats"), "unknown");
  assert.equal(level(of({ activeUsers: "0" }), "seats"), "risk");
});
test("nothing known is unclear with no score", () => {
  const h = scoreHealth({}, config(), NOW);
  assert.deepEqual([h.status, h.score, h.knownPercent], ["unclear", null, 0]);
});
test("good news on little data stays unclear; bad news on little data still counts", () => {
  const none = { usageTrend: null, seats: null, activeUsers: null, openTickets: null, lastContacted: null };
  assert.equal(of(none).status, "unclear");
  assert.equal(of({ ...none, billingStatus: "past_due" }).status, "at_risk");
});
test("canceling, unpaid and canceled are at risk whatever else is good", () => {
  for (const billingStatus of ["canceling", "unpaid", "canceled", "Canceling"]) assert.equal(of({ billingStatus }).status, "at_risk", billingStatus);
});
test("one seat says nothing about seats used", () => assert.equal(level(of({ seats: "1", activeUsers: "5" }), "seats"), "unknown"));
test("an unrecognised value is unknown, not good", () => {
  assert.equal(level(of({ billingStatus: "wat" }), "billing"), "unknown");
  assert.equal(level(of({ usageTrend: "sideways" }), "usage"), "unknown");
});
test("thresholds land on the right side", () => {
  assert.equal(level(of({ activeUsers: "7" }), "seats"), "good");
  assert.equal(level(of({ activeUsers: "4" }), "seats"), "watch");
  assert.equal(level(of({ activeUsers: "3" }), "seats"), "risk");
  assert.equal(level(of({ openTickets: "2" }), "tickets"), "watch");
  assert.equal(level(of({ openTickets: "3" }), "tickets"), "risk");
  const ago = (d) => new Date(NOW - d * 864e5).toISOString();
  assert.equal(level(of({ lastContacted: ago(30) }), "contact"), "good");
  assert.equal(level(of({ lastContacted: ago(31) }), "contact"), "watch");
  assert.equal(level(of({ lastContacted: ago(61) }), "contact"), "risk");
});
