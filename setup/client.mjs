// One HubSpot call, retried when rate limited. The token is read from HUBSPOT_TOKEN and never printed.
export async function hs(method, path, body, ok = [200, 201, 204], tries = 5) {
  const token = process.env.HUBSPOT_TOKEN;
  if (!token) throw new Error("HUBSPOT_TOKEN is not set");
  const res = await fetch(`https://api.hubapi.com${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  if (res.status === 429 && tries > 1) { await new Promise((r) => setTimeout(r, 1100)); return hs(method, path, body, ok, tries - 1); }
  if (!ok.includes(res.status)) throw new Error(`HubSpot ${method} ${path} answered ${res.status}: ${text.slice(0, 400)}`);
  // A 404 can come back as an HTML page, so only a success is read as JSON.
  return { status: res.status, json: res.ok && text ? JSON.parse(text) : null };
}
