// A live run against a HubSpot developer test account, with made-up customers and a local stand-in for Slack.
//   seed | build --out <file> | check <1-5> | worsen | resume | recancel | slack | clean
// Env: HUBSPOT_TOKEN, OWNER_ID, PORTAL_ID, N8N_CREDENTIAL_ID; SLACK_PORT (default 5999).
// It refuses any account HubSpot does not report as DEVELOPER_TEST.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { hs } from "../setup/client.mjs";
const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const base = require("../src/config.example.js");
const { addDays, dayIn } = require("../src/renewal.js");
const { buildWorkflow } = require("../src/build.js");
const { customers } = require("../sample/customers.json");
const [cmd, arg] = process.argv.slice(2);
const STATE = path.join(ROOT, ".smoke.local.json");
const SLACK = path.join(ROOT, ".slack.local.json");
const PORT = Number(process.env.SLACK_PORT || 5999);
const state = () => JSON.parse(fs.readFileSync(STATE, "utf8"));
const save = (s) => fs.writeFileSync(STATE, JSON.stringify(s, null, 1));
const heard = () => (fs.existsSync(SLACK) ? JSON.parse(fs.readFileSync(SLACK, "utf8")) : []);
const FIELDS = { rs_renewal_date: ["date", "date"], rs_mrr: ["number", "number"], rs_plan: ["string", "text"], rs_billing_status: ["string", "text"], rs_outstanding_amount: ["number", "number"], rs_seat_count: ["number", "number"], rs_active_users_30d: ["number", "number"], rs_usage_trend: ["string", "text"], open_tickets: ["number", "number"] };
if (cmd !== "slack") {
  const a = (await hs("GET", "/account-info/v3/details")).json;
  if (a.accountType !== "DEVELOPER_TEST") throw new Error(`Refusing: this is a ${a.accountType} account, not DEVELOPER_TEST.`);
}
const props = (c) => Object.fromEntries(Object.entries({ rs_renewal_date: c.days === null ? null : addDays(dayIn(new Date(), base.timezone), c.days), rs_mrr: c.mrr, rs_plan: "Team", rs_billing_status: c.billing, rs_seat_count: c.seats, rs_active_users_30d: c.active, rs_usage_trend: c.trend, open_tickets: c.tickets }).filter(([, v]) => v !== null).map(([k, v]) => [k, String(v)]));
const linked = async (id, type) => (await hs("GET", `/crm/v4/objects/companies/${id}/associations/${type}?limit=100`)).json.results.map((r) => String(r.toObjectId));

if (cmd === "seed") {
  const s = { fields: [], ids: {}, calls: [] };
  save(s);
  for (const [name, [type, fieldType]] of Object.entries(FIELDS)) {
    if ((await hs("GET", `/crm/v3/properties/companies/${name}`, null, [200, 404])).status === 200) continue;
    await hs("POST", "/crm/v3/properties/companies", { name, label: `Smoke test ${name}`, type, fieldType, groupName: "renewal_alerts" });
    s.fields.push(name); save(s);
  }
  for (const c of customers) {
    s.ids[c.id] = (await hs("POST", "/crm/v3/objects/companies", { properties: { name: c.name, hubspot_owner_id: process.env.OWNER_ID, ...props(c) } })).json.id; save(s);
    if (c.contactDaysAgo !== null) {
      s.calls.push((await hs("POST", "/crm/v3/objects/calls", { properties: { hs_timestamp: new Date(Date.now() - c.contactDaysAgo * 864e5).toISOString(), hs_call_title: "Smoke test call", hs_call_status: "COMPLETED", hs_call_direction: "OUTBOUND" }, associations: [{ to: { id: s.ids[c.id] }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 182 }] }] })).json.id); save(s);
    }
  }
  console.log(`seeded ${customers.length} companies, ${s.calls.length} calls, ${s.fields.length} fields`);
} else if (cmd === "build") {
  const wf = buildWorkflow({ ...base, portalId: process.env.PORTAL_ID, fields: { ...base.fields, openTickets: "open_tickets" }, slack: { webhookUrl: `http://127.0.0.1:${PORT}/hook`, mentions: {} } });
  for (const n of wf.nodes) if (n.parameters.nodeCredentialType) n.credentials = { hubspotAppToken: { id: process.env.N8N_CREDENTIAL_ID, name: "HubSpot App Token" } };
  fs.writeFileSync(process.argv[process.argv.indexOf("--out") + 1], JSON.stringify([{ id: "renewalalerts001", active: false, ...wf }], null, 1));
} else if (cmd === "slack") {
  fs.writeFileSync(SLACK, "[]");
  http.createServer((q, r) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { fs.writeFileSync(SLACK, JSON.stringify([...heard(), JSON.parse(b).text], null, 1)); r.end("ok"); }); }).listen(PORT, "127.0.0.1");
} else if (cmd === "worsen") {
  await hs("PATCH", `/crm/v3/objects/companies/${state().ids.C1}`, { properties: { rs_usage_trend: "down", rs_active_users_30d: "5", rs_billing_status: "past_due" } });
} else if (cmd === "resume") {
  await hs("PATCH", `/crm/v3/objects/companies/${state().ids.C4}`, { properties: { rs_billing_status: "active", rs_renewal_date: addDays(dayIn(new Date(), base.timezone), 200) } });
} else if (cmd === "recancel") {
  await hs("PATCH", `/crm/v3/objects/companies/${state().ids.C4}`, { properties: { rs_billing_status: "canceling", rs_renewal_date: "" } });
} else if (cmd === "check") {
  // Run 1: everyone who should hear does. Run 2: nothing new. Run 3: only C1, which got worse.
  // Run 4: C4 changed its mind about canceling, so its old alert is forgotten and it is healthy. Run 5: C4 cancels again and alerts again.
  const extra = Number(arg) >= 3 ? 1 : 0;
  let bad = 0;
  const ok = (name, got, want) => { const pass = JSON.stringify(got) === JSON.stringify(want); if (!pass) bad++; console.log(`${pass ? "pass" : "FAIL"} ${name}${pass ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`); };
  const s = state();
  const slack = heard();
  for (const c of customers) {
    const id = s.ids[c.id];
    const p = (await hs("GET", `/crm/v3/objects/companies/${id}?properties=ra_health,ra_health_score,ra_last_alert`)).json.properties;
    const n = c.expect.alert ? 1 + (c.id === "C1" ? extra : 0) + (c.id === "C4" && arg === "5" ? 1 : 0) : 0;
    const want = c.id === "C1" && extra ? { status: "at_risk", score: "35" } : c.id === "C4" && arg === "4" ? { status: "healthy", score: "100" } : { status: c.expect.status || null, score: c.expect.alert && c.expect.score !== null ? String(c.expect.score) : null };
    ok(`${c.name}: health, score, briefs, tasks, Slack`, [p.ra_health, p.ra_health_score || null, (await linked(id, "notes")).length, (await linked(id, "tasks")).length, slack.filter((t) => t.includes(c.name)).length], [want.status, want.score, n, n, n]);
  }
  console.log(bad ? `${bad} FAILED` : "all passed");
  process.exitCode = bad ? 1 : 0;
} else if (cmd === "clean") {
  const s = state();
  for (const id of Object.values(s.ids)) {
    for (const type of ["notes", "tasks"]) for (const x of await linked(id, type)) await hs("DELETE", `/crm/v3/objects/${type}/${x}`);
    await hs("DELETE", `/crm/v3/objects/companies/${id}`);
  }
  for (const x of s.calls) await hs("DELETE", `/crm/v3/objects/calls/${x}`);
  for (const f of s.fields) await hs("DELETE", `/crm/v3/properties/companies/${f}`);
  const left = [];
  for (const id of Object.values(s.ids)) if ((await hs("GET", `/crm/v3/objects/companies/${id}`, null, [200, 404])).status === 200) left.push(id);
  console.log(left.length ? `LEFT BEHIND: ${left}` : `clean: ${Object.keys(s.ids).length} companies, ${s.calls.length} calls and ${s.fields.length} fields removed`);
} else console.log("seed | build --out <file> | slack | check <1-5> | worsen | resume | recancel | clean");
