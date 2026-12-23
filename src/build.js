// Writes workflow.json: the n8n template, with the tested modules and the config inlined into its Code nodes, so the shipped code is the tested code.
// Run: node src/build.js
const fs = require("node:fs");
const path = require("node:path");

const MODULES = ["health.js", "renewal.js", "hubspot.js"];
const source = (file) => fs.readFileSync(path.join(__dirname, file), "utf8").split("\n")
  .filter((l) => !/^const .* = require\(.*\);\s*$/.test(l) && !/^module\.exports\s*=/.test(l)).join("\n").trim();

// Only the first two Code nodes read CONFIG. The rest use what "Decide" worked out.
const code = (config, glue, needsConfig) => [
  ...(needsConfig ? ["// CONFIG: edit your fields, windows and Slack here. Keep it the same in \"Plan the search\" and \"Decide\".", `const CONFIG = ${JSON.stringify(config, null, 2)};`, ""] : []),
  MODULES.map((f) => `// ---- ${f} ----\n${source(f)}`).join("\n\n"), "", "// ---- this node ----", glue.trim()].join("\n");

const reqs = (expr) => `return ${expr}.map((req) => ({ json: { req } }));`;
const GLUE = {
  "Plan the search": reqs("searchRequests(CONFIG, new Date())"),
  "Decide": `
const now = new Date();
const plan = planRun(readSearch($input.all().map((i) => i.json), CONFIG), CONFIG, now);
return [{ json: { now: now.toISOString(), slackUrl: CONFIG.slack.webhookUrl, ...plan } }];`,
  "Health to save": reqs("healthRequests($json)"),
  "Briefs to write": reqs("noteRequests($json, new Date($json.now))"),
  "Tasks to create": `
checkBatches($input.all().map((i) => i.json), "briefs");
${reqs("taskRequests($('Decide').first().json)")}`,
  "Mark as alerted": `
checkBatches($input.all().map((i) => i.json), "tasks");
${reqs("markRequests($('Decide').first().json)")}`,
  "Slack messages": `
checkBatches($input.all().map((i) => i.json), "alert marks");
const plan = $('Decide').first().json;
return plan.alerts.map((a) => ({ json: { url: plan.slackUrl, text: a.text } }));`,
  "Check health saved": `
checkBatches($input.all().map((i) => i.json), "health scores");
return [];`,
};

const http = (name) => ({ name, type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, parameters: { method: "={{ $json.req.method }}", url: "=https://api.hubapi.com{{ $json.req.path }}",
  authentication: "predefinedCredentialType", nodeCredentialType: "hubspotAppToken", sendBody: true, specifyBody: "json", jsonBody: "={{ JSON.stringify($json.req.body) }}", options: { batching: { batch: { batchSize: 1, batchInterval: 300 } } } } });

function buildWorkflow(config) {
  const c = (name) => ({ name, type: "n8n-nodes-base.code", typeVersion: 2, parameters: { mode: "runOnceForAllItems", jsCode: code(config, GLUE[name], name === "Plan the search" || name === "Decide") } });
  const main = [
    { name: "Every morning", type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, parameters: { rule: { interval: [{ field: "days", daysInterval: 1, triggerAtHour: 8 }] } } },
    c("Plan the search"), http("HubSpot: find renewals"), c("Decide"), c("Briefs to write"), http("HubSpot: write briefs"), c("Tasks to create"), http("HubSpot: create tasks"),
    c("Mark as alerted"), http("HubSpot: mark alerted"), c("Slack messages"),
    { name: "Slack: alert owner", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, parameters: { method: "POST", url: "={{ $json.url }}", sendBody: true, specifyBody: "json", jsonBody: "={{ JSON.stringify({ text: $json.text }) }}", options: { batching: { batch: { batchSize: 1, batchInterval: 1100 } } } } },
  ];
  const button = { name: "Run now", type: "n8n-nodes-base.manualTrigger", typeVersion: 1, parameters: {}, position: [0, 200] };
  const side = [c("Health to save"), http("HubSpot: save health"), c("Check health saved")];
  main.forEach((n, i) => { n.position = [i * 220, 0]; });
  side.forEach((n, i) => { n.position = [(i + 4) * 220, -200]; });
  const connections = {};
  const link = (a, b) => { connections[a] = connections[a] || { main: [[]] }; connections[a].main[0].push({ node: b, type: "main", index: 0 }); };
  link(button.name, "Plan the search");
  link("Decide", side[0].name); link(side[0].name, side[1].name); link(side[1].name, side[2].name);
  for (let i = 0; i < main.length - 1; i++) link(main[i].name, main[i + 1].name);
  return { name: "Renewal alerts (HubSpot)", nodes: [...main, ...side, button], connections, settings: { executionOrder: "v1", timezone: config.timezone }, pinData: {} };
}

if (require.main === module) {
  fs.writeFileSync(path.join(__dirname, "..", "workflow.json"), JSON.stringify(buildWorkflow(require("./config.example.js")), null, 2) + "\n");
  console.log("wrote workflow.json");
}
module.exports = { buildWorkflow };
