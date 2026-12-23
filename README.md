# Renewal alerts

A free n8n template that tells the account owner in Slack when a HubSpot customer's renewal is coming up, how healthy the account looks and why. The owner also gets a prep brief for the call and a task, both on the company in HubSpot.

```
*Birch Demo* renews in 58 days (2027-02-19)
*At risk* (20 out of 100) · $3,500 a month
🔴 Usage is down on the month before
🔴 12 of 50 paid seats active in 30 days
🔴 4 open support tickets
🔴 Last spoken to 75 days ago
🟢 Billing is up to date
```

Every morning it:

1. Finds customers renewing in the next 90 days, and customers whose plan is set to cancel.
2. Scores each account on five things and saves the health, the score and the reasons on the company.
3. For each account that needs an alert, writes the brief, creates the task and sends the Slack message.

The owner hears once at 90 days, once at 60 and once at 30, plus once more if the account turns at risk in between.

## The health score

| What it reads | Weight | Good | At risk |
|---|---|---|---|
| Usage trend | 30 | Up or steady | Down, or nobody using it |
| Paid seats in use | 20 | 70% or more | Under 40% |
| Billing | 20 | Up to date | Past due, unpaid, canceling |
| Open support tickets | 15 | None | 3 or more |
| Last conversation | 15 | Last 30 days | More than 60 days ago |

Under 60 is **At risk**. A customer who is canceling, canceled or unpaid is always at risk. Every weight and cutoff is in one settings block.

**Missing data is never counted as good.** The alert says what it can't tell, and an account with less than 60% of the picture filled in reads **Unclear** instead of Healthy.

The score is a set of rules you can read, for deciding who to call first. It has not been tested against real churn, so it does not predict who will leave.

## Set up

1. **Create the four HubSpot fields it writes:** `HUBSPOT_TOKEN=... node setup/hubspot.mjs`
2. **Import `workflow.json`** into n8n.
3. **Add a HubSpot App Token credential** to the five HubSpot nodes. The token needs to read and write companies, notes and tasks, plus company fields for step 1.
4. **Edit `CONFIG`** in the two nodes that have it, "Plan the search" and "Decide". Keep both the same. Add your field names, Slack webhook and HubSpot account number.
5. Click **Run now** to try it, then switch the workflow on. It runs at 8am in the workflow's timezone.

The first run alerts on every customer already inside 90 days. Start with `windows: [30]` if that is a lot.

## The fields it reads

The defaults are the fields [stripe-to-hubspot-sync](https://github.com/derrtaderr/stripe-to-hubspot-sync) writes, so the two work together. If you keep renewal dates and usage somewhere else in HubSpot, put your own field names in `CONFIG.fields`. Only the renewal date is required. Set any other field you don't have to `null`.

- **Support tickets** are off until you name a company field that holds the number of open tickets.
- **Monthly plans** renew every month, so they would alert every month. Name your billing interval field in `intervalField` to leave them out.

## If something fails

- The run stops if HubSpot saves only part of a batch, or if more customers match than `maxCompanies`.
- The task is created before Slack is called. If Slack is down, the owner still has the task and the brief, and that Slack message is not sent again.
- If it stops after writing briefs and before marking the alert, the next run writes those briefs again.

## Tests

`npm test` runs the scoring and the code inside the template against [eight made-up customers with an answer key](sample/customers.json). What was run live, and what was not, is in [docs/live-test-2026-12-23.md](docs/live-test-2026-12-23.md).

`src/` holds the readable code. `npm run build` writes it into `workflow.json`.

MIT license.
