const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { buildWorkflow } = require("../src/build.js");
const { searchRequests, readSearch, checkBatches, noteRequests } = require("../src/hubspot.js");
const { config, record, sample } = require("./helpers.js");

const wf = JSON.parse(JSON.stringify(buildWorkflow(config())));
const node = (n) => wf.nodes.find((x) => x.name === n);
const next = (n) => wf.connections[n].main[0].map((c) => c.node);
// Runs a Code node the way n8n does.
function run(name, inputs = [{ json: {} }], nodes = {}) {
  return JSON.parse(JSON.stringify(vm.runInNewContext(`(function(){${node(name).parameters.jsCode}\n})()`, { $json: inputs[0] && inputs[0].json, $input: { all: () => inputs, first: () => inputs[0] }, $: (n) => ({ first: () => nodes[n][0], all: () => nodes[n] }), Intl, Date, console })));
}
const J = (json) => ({ json });

test("the shipped workflow.json is the built one, with placeholder settings", () => {
  const shipped = fs.readFileSync(path.join(__dirname, "../workflow.json"), "utf8");
  assert.equal(shipped, JSON.stringify(buildWorkflow(require("../src/config.example.js")), null, 2) + "\n");
  assert.match(shipped, /PASTE_YOUR_SLACK_WEBHOOK_URL/);
  assert.doesNotMatch(shipped, /require\(|hooks\.slack\.com|pat-na/);
});
test("health is saved first, then brief, task, mark, and Slack last", () => {
  assert.deepEqual(next("Decide"), ["Health to save", "Briefs to write"]);
  const order = ["Every morning", "Plan the search", "HubSpot: find renewals", "Decide"];
  for (let i = 0; i < 3; i++) assert.deepEqual(next(order[i]), [order[i + 1]]);
  assert.deepEqual(next("Run now"), ["Plan the search"]);
  const tail = ["Briefs to write", "HubSpot: write briefs", "Tasks to create", "HubSpot: create tasks", "Mark as alerted", "HubSpot: mark alerted", "Slack messages", "Slack: alert owner"];
  for (let i = 0; i < tail.length - 1; i++) assert.deepEqual(next(tail[i]), [tail[i + 1]]);
});
test("the code inside the template gives every sample customer the right answer, start to finish", () => {
  const now = new Date();
  const asked = run("Plan the search");
  assert.equal(asked.length, 5);
  const page = J({ total: sample.length, results: sample.map((c) => record(c, now)) });
  const empty = J({ total: sample.length, results: [] });
  const decide = run("Decide", [page, empty]);
  const want = sample.filter((c) => c.expect.alert);
  assert.deepEqual(decide[0].json.alerts.map((a) => [a.companyId, a.status]), want.map((c) => [c.id, c.expect.status]));
  assert.equal(run("Health to save", decide)[0].json.req.body.inputs.length, want.length);
  const notes = run("Briefs to write", decide)[0].json.req.body.inputs;
  assert.equal(notes.length, want.length);
  assert.equal(notes[0].associations[0].types[0].associationTypeId, 190);
  const nodes = { Decide: decide };
  const tasks = run("Tasks to create", [J({ status: "COMPLETE" })], nodes)[0].json.req.body.inputs;
  assert.equal(tasks[0].associations[0].types[0].associationTypeId, 192);
  assert.equal(run("Mark as alerted", [J({ status: "COMPLETE" })], nodes)[0].json.req.body.inputs[0].properties.ra_last_alert, decide[0].json.alerts[0].key);
  const slack = run("Slack messages", [J({ status: "COMPLETE" })], nodes);
  assert.equal(slack.length, want.length);
  assert.equal(slack[0].json.url, "https://slack.test/hook");
});
test("a quiet day writes nothing and sends nothing", () => {
  const decide = run("Decide", [J({ total: 0, results: [] })]);
  assert.deepEqual(run("Briefs to write", decide), []);
  assert.deepEqual(run("Health to save", decide), []);
});
test("a partial save stops the run", () => {
  assert.throws(() => checkBatches([{ status: "COMPLETE", numErrors: 1, errors: [{ message: "x" }] }], "briefs"), /only some of the briefs/);
  assert.throws(() => run("Slack messages", [J({ numErrors: 2, errors: [{}] })], { Decide: [J({ alerts: [] })] }), /only some/);
});
test("too many customers, or missing pages, stop the run instead of leaving people out", () => {
  assert.throws(() => readSearch([{ total: 1001, results: [] }], config()), /maxCompanies/);
  assert.throws(() => readSearch([{ total: 2, results: [{ id: "1" }] }], config()), /returned 1/);
});
test("the search asks for renewals in the widest window or a canceling plan", () => {
  const b = searchRequests(config(), new Date("2027-01-10T18:00:00Z"))[0].body;
  assert.deepEqual(b.filterGroups[0].filters[0], { propertyName: "rs_renewal_date", operator: "BETWEEN", value: String(Date.UTC(2027, 0, 10)), highValue: String(Date.UTC(2027, 3, 11) - 1) });
  assert.deepEqual(b.filterGroups[1].filters[0], { propertyName: "rs_billing_status", operator: "IN", values: ["canceling"] });
  assert.equal(searchRequests(config({ fields: { billingStatus: null } }), new Date())[0].body.filterGroups.length, 2);
  assert.throws(() => searchRequests(config({ fields: { renewalDate: null } }), new Date()), /renewal date/);
});
test("more than 100 alerts are split into batches", () => {
  const a = { companyId: "1", brief: "b", ownerId: null };
  assert.deepEqual(noteRequests({ alerts: Array(230).fill(a) }, new Date()).map((r) => r.body.inputs.length), [100, 100, 30]);
});
