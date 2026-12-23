const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { parseCsv, backtest, report } = require("../scripts/backtest.js");
const sample = fs.readFileSync(path.join(__dirname, "../sample/past-renewals.csv"), "utf8");
test("the sample file sorts into the right groups", () => {
  assert.deepEqual(backtest(parseCsv(sample)), { at_risk: { left: 2, renewed: 0 }, watch: { left: 0, renewed: 0 }, healthy: { left: 0, renewed: 2 }, unclear: { left: 0, renewed: 1 } });
  assert.match(report(backtest(parseCsv(sample))), /2 of the 2 customers who left[^]*Only 2 left/);
});
test("spreadsheet exports read cleanly: quotes, commas, Windows line ends, a byte order mark, spaced headers", () => {
  const rows = parseCsv('\uFEFFCustomer,Renewed,Billing Status\r\n"A, ""B"" Demo",Yes,Past Due\r\n\r\n');
  assert.deepEqual(rows, [{ customer: 'A, "B" Demo', renewed: "Yes", billing_status: "Past Due" }]);
  assert.equal(backtest(rows).at_risk.renewed, 1);
});
test("a bad outcome, an empty file and a file with no leavers say so", () => {
  assert.throws(() => backtest([{ renewed: "maybe" }]), /Row 2.*maybe/);
  assert.throws(() => backtest([]), /No renewals/);
  assert.match(report(backtest([{ renewed: "yes" }])), /cannot show/);
});
