// HubSpot requests, as plain objects the HTTP nodes send, and checks on what comes back.
const { dayIn, addDays } = require("./renewal.js");

const RA_FIELDS = ["ra_health", "ra_health_score", "ra_health_reasons", "ra_last_alert"];
const HS_PAGE = 200;
const HS_BATCH = 100;

function searchRequests(config, now) {
  const today = dayIn(now, config.timezone);
  const f = config.fields;
  if (!f.renewalDate) throw new Error("CONFIG.fields.renewalDate is empty: name the HubSpot company field that holds the renewal date.");
  // HubSpot answers 400 to a BETWEEN on "2027-01-10": it wants milliseconds. The last day counts in full.
  const at = (ymd, plus = 0) => String(Date.parse(`${ymd}T00:00:00Z`) + plus);
  if (!config.windows.length) throw new Error("CONFIG.windows is empty: give at least one number of days.");
  const groups = [{ filters: [{ propertyName: f.renewalDate, operator: "BETWEEN", value: at(today), highValue: at(addDays(today, Math.max(...config.windows)), 864e5 - 1) }] }];
  if (f.billingStatus && config.cancelingValues.length) groups.push({ filters: [{ propertyName: f.billingStatus, operator: "IN", values: config.cancelingValues }] });
  // Customers alerted as canceling, so a change of mind is noticed.
  groups.push({ filters: [{ propertyName: "ra_last_alert", operator: "EQ", value: "canceling#at_risk" }] });
  const properties = [...new Set(["name", "domain", "hubspot_owner_id", config.intervalField, ...Object.values(f), ...RA_FIELDS].filter(Boolean))];
  const out = [];
  for (let after = 0; after < config.maxCompanies; after += HS_PAGE)
    out.push({ method: "POST", path: "/crm/v3/objects/companies/search", body: { filterGroups: groups, properties, sorts: [{ propertyName: "hs_object_id", direction: "ASCENDING" }], limit: HS_PAGE, after: String(after) } });
  return out;
}

function readSearch(pages, config) {
  const total = Math.max(0, ...pages.map((p) => Number(p.total) || 0));
  if (total > config.maxCompanies) throw new Error(`${total} customers match but CONFIG.maxCompanies is ${config.maxCompanies}. Raise it, so nobody is left out.`);
  const records = pages.flatMap((p) => p.results || []);
  if (new Set(records.map((r) => r.id)).size < total) throw new Error(`HubSpot said ${total} customers match but returned ${records.length}. Run it again.`);
  return records;
}

const chunk = (xs) => Array.from({ length: Math.ceil(xs.length / HS_BATCH) }, (_, i) => xs.slice(i * HS_BATCH, (i + 1) * HS_BATCH));
const batches = (path, inputs) => chunk(inputs).map((part) => ({ method: "POST", path, body: { inputs: part } }));
const toCompany = (id, typeId) => [{ to: { id }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: typeId }] }];

const healthRequests = (plan) => batches("/crm/v3/objects/companies/batch/update", plan.updates);
const noteRequests = (plan, now) => batches("/crm/v3/objects/notes/batch/create", plan.alerts.map((a) => ({
  properties: { hs_note_body: a.brief, hs_timestamp: now.toISOString(), ...(a.ownerId ? { hubspot_owner_id: a.ownerId } : {}) }, associations: toCompany(a.companyId, 190) })));
const taskRequests = (plan) => batches("/crm/v3/objects/tasks/batch/create", plan.alerts.map((a) => ({
  properties: { hs_task_subject: a.task.subject, hs_task_body: a.task.body, hs_timestamp: a.task.due, hs_task_status: "NOT_STARTED", hs_task_priority: a.status === "at_risk" ? "HIGH" : "MEDIUM", hs_task_type: "TODO", ...(a.ownerId ? { hubspot_owner_id: a.ownerId } : {}) }, associations: toCompany(a.companyId, 192) })));
const markRequests = (plan) => batches("/crm/v3/objects/companies/batch/update", plan.alerts.map((a) => ({ id: a.companyId, properties: { ra_last_alert: a.key } })));

// A HubSpot batch can answer 207: some saved, some not. That is a failure here, never a quiet partial save.
function checkBatches(responses, what) {
  for (const r of responses) if (r.numErrors || (r.errors && r.errors.length)) throw new Error(`HubSpot saved only some of the ${what}: ${JSON.stringify(r.errors || r.numErrors)}`);
}

module.exports = { searchRequests, readSearch, healthRequests, noteRequests, taskRequests, markRequests, checkBatches, RA_FIELDS };
