# nb200 vs nc200

Every cell is `nb200 / nc200`.

## Client-visible results

| run | status | boards painted | first paint ms (median) | first paint ms (p95) | change-to-board ms (median) | (p95) | (max) | probes | missed | stale events |
|---|---|---|---|---|---|---|---|---|---|---|
| normal/s03-users200 | FAILED / FAILED | 1694 / 1711 | 25418 / 34796 | 56613 / 91955 | 0 / 1042 | 0 / 1042 | 0 / 1042 | 0 / 1 | 74 / 73 | 0 / 0 |

## Database and pods

| run | primary CPU % (mean) | pods CPU % (mean, per pod) | WAL MB per minute | item feed ms (median) | (p95) |
|---|---|---|---|---|---|
| normal/s03-users200 | 11.2 / 5.7 | 6.8 / 71.9 | 69.0 / 12.8 | - / - | - / - |

## Source write transactions (replicator, BEGIN to COMMIT, ms)

| mode | stream | transactions | median | p95 | p99 | max |
|---|---|---|---|---|---|---|
| normal | (all) | 0 / 0 | - / - | - / - | - / - | - / - |
| x10 | (all) | 0 / 0 | - / - | - / - | - / - | - / - |
| bulk | (all) | 0 / 0 | - / - | - / - | - / - | - / - |
