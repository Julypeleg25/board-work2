# Is the Board healthy?

Run `checks/02-after-install.sql` at any time. It only reads. It returns three results.

## Result 1: the install

| Row | Healthy |
|---|---|
| source triggers installed and ENABLE ALWAYS | `actual` equals `expected` (@@TRIGGERS@@) |
| flat rows equal source rows | `actual` equals `expected` |

The second row can differ by a few rows for a moment while source rows are being inserted or deleted and
their flat rows are still queued. It must be equal again once the queue is empty. A difference that stays
with an empty queue means flat rows are wrong: see `06-problems.md`.

## Result 2: the queue, by reason

A source change is normally written to the flat row inside the source transaction. It is queued when that
is not possible. The maintenance timer empties the queue every few seconds.

| `queue_reason` | Meaning | Is it a problem? |
|---|---|---|
| `large_statement` | One statement changed more rows than the inline limit (200) | No. Expected for large source pages. |
| `eagle_locked` | Another transaction was writing the same flat row at that moment | No. |
| `sync_failed` | Computing or writing the flat row raised an error. The database log holds a warning that begins with `board:` and gives the error. | Yes, if it keeps happening. See `06-problems.md`. |

Healthy: the queue is empty, or `oldest_queued_at` moves forward between two reads one minute apart.
`failing_rows` is 0.

Not healthy:

- `oldest_queued_at` does not move: nothing drains the queue. The maintenance timer is off or failing.
- `failing_rows` is above 0: the drain tried those rows and failed. They are retried with a growing delay,
  up to 5 minutes.

## Result 3: the change log

Healthy: `oldest_change_at` is not older than about one day. Older rows mean the cleanup is not running:
the maintenance timer is off or failing.

## Under heavy source updates

These three numbers tell how the Board keeps up:

1. The age of the oldest queue row (`now() - oldest_queued_at`): how far behind the flat rows are.
2. The count of `sync_failed` rows: any above 0 needs the warning text from the database log.
3. The row count of the change log: it grows with the source changes of one day.
