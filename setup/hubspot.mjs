// Creates the four company fields this workflow writes, in a "Renewal alerts" group. Safe to run again.
// Env: HUBSPOT_TOKEN (a private app token with crm.schemas.companies.read and crm.schemas.companies.write).
import { hs } from "./client.mjs";

const FIELDS = [
  { name: "ra_health", label: "Renewal health", type: "enumeration", fieldType: "select", options: [["healthy", "Healthy"], ["watch", "Watch"], ["at_risk", "At risk"], ["unclear", "Unclear"]].map(([value, label], i) => ({ value, label, displayOrder: i })) },
  { name: "ra_health_score", label: "Renewal health score", type: "number", fieldType: "number" },
  { name: "ra_health_reasons", label: "Renewal health reasons", type: "string", fieldType: "textarea" },
  { name: "ra_last_alert", label: "Last renewal alert (used by the workflow)", type: "string", fieldType: "text" },
];
const group = await hs("POST", "/crm/v3/properties/companies/groups", { name: "renewal_alerts", label: "Renewal alerts" }, [201, 409]);
console.log(group.status === 409 ? "exists   group" : "created  group");
for (const f of FIELDS) {
  const r = await hs("POST", "/crm/v3/properties/companies", { ...f, groupName: "renewal_alerts" }, [201, 409]);
  console.log(`${r.status === 409 ? "exists  " : "created "} ${f.name}`);
}
