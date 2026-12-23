# Renewal test: does the score spot the customers who leave?

`npm run simulate` builds made-up customers, scores them with the same code the workflow runs, then shows who left. Same seeds, same numbers, about 15 seconds.

## How it works

Each customer gets a 365-day term and a hidden story: a poor start, a champion who left, a budget cut, a rival, product trouble, or going out of business. Some get stories that look bad and mean nothing, such as a quiet month, an expired card, or a happy team that opens a lot of tickets. The story decides whether they renew. The score sees only the HubSpot fields the story leaves behind.

Customers already set to cancel are left out, because spotting them proves nothing. "Ranking" is the chance that a customer who left scored worse than one who stayed: 0.50 is a coin flip. "Best possible" is a formula fitted to the same fields on other customers from the same world.

## What the first version got wrong

The pass marks were committed before the first run (`4391fd2`), and it failed them.

- Paid seats in use ranked customers better on its own (0.68) than all five signals together (0.66).
- Accounts marked healthy with a red reason on them left at 18%. Clean ones left at 8%.
- At-risk customers left at 2.3 times the rate of healthy ones. The mark was 3.

What changed: a **Watch** status, so healthy means nothing is wrong. Seats now count by the share in use and weigh more than the trend. A dip in usage while most seats are active is a warning, not an alarm.

One mark was out of reach. It asked for a ranking of 0.70, and the best possible formula gets 0.69 at 60 days. Ranking is now judged against the best possible. The new marks were committed (`8c67323`) before the second run, which used customers the score had never been adjusted on.

## Results

### Worlds, 60 days before renewal

| World | Customers | Left overall | At risk | Watch | Healthy | Unclear | Leavers marked at risk or watch | Ranking | Best possible |
|---|---|---|---|---|---|---|---|---|---|
| A mix of reasons, some visible and some not | 9788 | 14% | 31% left (9% of accounts) | 19% left (29% of accounts) | 8% left (61% of accounts) | none | 63% | 0.67 | 0.69 |
| Customers leave because they stop using it | 9789 | 13% | 33% left (13% of accounts) | 18% left (33% of accounts) | 6% left (54% of accounts) | none | 77% | 0.72 | 0.75 |
| Most reasons show late or never | 9711 | 17% | 46% left (5% of accounts) | 23% left (24% of accounts) | 14% left (71% of accounts) | none | 44% | 0.61 | 0.61 |
| Many false alarms: quiet months, chatty users, expired cards | 9767 | 14% | 30% left (11% of accounts) | 16% left (34% of accounts) | 9% left (55% of accounts) | none | 65% | 0.66 | 0.68 |
| Small accounts of 2 to 6 seats, where one person is a big swing | 9755 | 13% | 29% left (10% of accounts) | 15% left (29% of accounts) | 9% left (61% of accounts) | none | 57% | 0.64 | 0.67 |
| Customers leave at random, whatever the signals say | 9781 | 13% | 14% left (10% of accounts) | 12% left (29% of accounts) | 13% left (61% of accounts) | none | 38% | 0.50 | 0.51 |

### Typical world, by days before renewal

| When | Customers | Left overall | At risk | Watch | Healthy | Unclear | Leavers marked at risk or watch |
|---|---|---|---|---|---|---|---|
| 90 days | 9976 | 15% | 33% left (8% of accounts) | 20% left (28% of accounts) | 11% left (64% of accounts) | none | 55% |
| 60 days | 9788 | 14% | 31% left (9% of accounts) | 19% left (29% of accounts) | 8% left (61% of accounts) | none | 63% |
| 30 days | 9590 | 12% | 32% left (11% of accounts) | 16% left (30% of accounts) | 6% left (59% of accounts) | none | 70% |
| 7 days | 9429 | 10% | 32% left (12% of accounts) | 12% left (31% of accounts) | 4% left (57% of accounts) | none | 77% |

### Typical world, 60 days before renewal, with data missing

| Data | Customers | Left overall | At risk | Watch | Healthy | Unclear | Leavers marked at risk or watch |
|---|---|---|---|---|---|---|---|
| nothing missing | 9788 | 14% | 31% left (9% of accounts) | 19% left (29% of accounts) | 8% left (61% of accounts) | none | 63% |
| 3 in 10 fields blank | 9786 | 14% | 26% left (11% of accounts) | 18% left (13% of accounts) | 9% left (38% of accounts) | 13% left (38% of accounts) | 40% |
| no usage data | 9788 | 14% | 34% left (2% of accounts) | none | none | 13% left (98% of accounts) | 6% |
| no tickets or calls | 9788 | 14% | 26% left (14% of accounts) | 22% left (18% of accounts) | 9% left (68% of accounts) | none | 57% |
| billing only | 9788 | 14% | 49% left (2% of accounts) | none | none | 13% left (98% of accounts) | 8% |

40 worlds drawn at random: at-risk customers left at 2.2x to 4.9x the rate of healthy ones, middle 3.3x

```
pass  at risk leave 3.7x as often as healthy (need 3x)
pass  typical: ranking 0.670 is 98% of the best possible 0.687 (need 95%)
pass  usage: ranking 0.720 is 95% of the best possible 0.754 (need 95%)
pass  sudden: ranking 0.609 is 101% of the best possible 0.606 (need 95%)
pass  noisy: ranking 0.657 is 97% of the best possible 0.680 (need 95%)
pass  tiny: ranking 0.636 is 95% of the best possible 0.667 (need 95%)
pass  random: ranking 0.500 (need 0.47 to 0.53)
pass  better than usage trend alone (0.559)
pass  better than seats used alone (0.669)
pass  better than billing alone (0.535)
pass  better than tickets alone (0.528)
pass  better than last call alone (0.550)
pass  at least twice the rate in 100% of worlds drawn at random (need 90%)
```

## How to read it

- **The random world is the control.** There, customers leave whatever the signals say, and the score does no better than a coin flip. If it had, the test would be leaking the answer.
- **Paid seats in use does most of the work** in the typical world. The other signals add the reasons, and catch late payers and accounts with no seat data.
- **Closer to the date is clearer.** At risk and Watch catch 55% of leavers at 90 days and 77% at 7 days.
- **Without usage data, nearly everyone reads Unclear.** That is on purpose.
- **The percentages belong to these simulated worlds.** For yours, run `npm run backtest` on your past renewals.

## Edge cases covered in `npm test`

- Every combination of good, bad and missing values: healthy never carries a red reason, and making a signal worse never makes an account look better
- A year of mornings for 300 customers, with the workflow down for one week: every alert due is sent, none twice
- Renewal dates that move by a few days, leap day, year end and clock changes
- Cancel, change of mind, cancel again
- Impossible values: negative users, zero seats, more users than seats, a last call in the future
- "Past Due", "past-due" and "past_due"
