# Board system — documentation exam: questions

25 questions a developer who just joined would ask before or while changing this system.
Answer from the documentation only. For each answer say what happens, what else must change, and how one would notice.

Types: CHANGE (what happens if I change X) · WHY (why is it built this way) · BEHAVIOUR (how does it behave when...) · WHERE (where do I look / what do I run).

---

**Q1 (CHANGE)** — I want boards to update faster, so I plan to cut the pause between the read service's checks for database changes from a quarter of a second to 50 ms, and while I am there also shorten the delay it waits after a failure. What does each of those two numbers really control, what else is affected by them, and will I be able to see the improvement in the metrics?

**Q2 (CHANGE)** — A statement that affects many eagles is not synced into the flat table straight away. I want to raise that threshold to 2,000. Where is the threshold set, in whose database session does it take effect, what exactly does it count, and what do I trade by raising or lowering it?

**Q3 (CHANGE)** — The change log is kept for a day. Disk is tight: can I cut the retention to ten minutes? Where is the retention defined, what depends on it, and what goes wrong (and how visibly) if it is too short?

**Q4 (CHANGE)** — A new source table must start influencing the board (say its `name` should be shown for each eagle). What are all the things I have to add or change so that changes to that table reach the board, and what happens if I only add the trigger?

**Q5 (CHANGE)** — I want to rename one column of the flat table `board.eagle_row` (or drop one that is no longer needed). List everything that has to change with it, on the database side and in the read service. If I miss one place, does something fail loudly?

**Q6 (CHANGE)** — I would like to tidy the change log: change the text of the keys it stores (for example `fox:123` to `fox/123`), and renumber the `kind` and `impact` values. What reads those values, what breaks if the two sides disagree, and how would I notice?

**Q7 (CHANGE)** — For availability I want to run two instances of each of the two services (the one that owns the schema and the read-only GraphQL one). Is that safe for each? What is shared between instances, what is not, and what must the clients or the load balancer respect?

**Q8 (CHANGE)** — The application that writes the source tables is going to switch its transactions from the default isolation level to REPEATABLE READ. Does the board care? What happens to its writes and to the board, and how would we see it?

**Q9 (CHANGE)** — I need to add a parameter to one of the board's SQL functions that the maintenance service calls (for example the one that drains the queue). What has to change together with the function, and what happens at the next start if I only change the SQL?

**Q10 (WHY)** — When the flat row of an eagle is recomputed, a lock for that eagle is taken first, before any source data is read. Why is the lock needed at all, why must it be taken before reading rather than around the write, and why does the function insist on one particular transaction isolation level?

**Q11 (WHY)** — A change-log row for an eagle carries the keys of the eagle's row as it was before the change as well as the keys of the new row. Why both? What would go wrong with the new keys only?

**Q12 (WHY)** — The read service does not remember "the last sequence number I saw" in the change log; it reads by transaction id and re-reads rows it has already seen. Why? What exactly would be lost with a simple "sequence greater than the last one" query, and what does the chosen design cost?

**Q13 (WHY)** — If a change arrives while a live query is in the middle of fetching, the query is fetched once more after the running fetch ends. Why is the running fetch's result not good enough, and why is it not simply cancelled and restarted? Is there any other situation in which a query decides by itself that it must fetch again?

**Q14 (WHY)** — The triggers on the source tables fire once per statement, not once per row. What does the system gain from that, and what would it be unable to do with row-level triggers?

**Q15 (WHY)** — The triggers already bring the flat table up to date inside the writer's transaction. Why is there a queue as well? In which cases does work go to the queue, why is an error during the sync caught instead of raised, and is every error in a trigger caught?

**Q16 (WHY)** — A client that subscribes while the read service cannot read the change log receives nothing, not even a first result, until the polling works again; and a fetch that fails during that time is not retried on a timer. Why is fetching tied to change polling?

**Q17 (WHY)** — Running the migrations takes a database lock of its own on a dedicated connection, and on every run also releases the migration tool's own lock unconditionally. Why both, and why is the unconditional release safe?

**Q18 (BEHAVIOUR)** — The read service loses its database for two minutes and then gets it back. What do clients with open board subscriptions experience during the outage and after it? What do the health endpoints report, and do clients have to reconnect or resubscribe to get correct data again?

**Q19 (BEHAVIOUR)** — A client closes its board while the query for that board is still running in the database. What happens to the running query, to the database connection, and to other clients that have the very same board open?

**Q20 (BEHAVIOUR)** — One UPDATE statement changes 10,000 rows of the eagle source table. Walk through what happens: inside that statement, afterwards on the database, and for clients watching affected boards. What if one of those eagles is deleted before its turn comes, or cannot be synced?

**Q21 (BEHAVIOUR)** — One of the source tables is dropped and created again (for example by a reload of the source data). What happens to the board from that moment, does anything report it, and what has to be done to recover?

**Q22 (BEHAVIOUR)** — On a first install the migration run fails in the middle (for example the step that fills the flat table cannot get its locks, or the process is killed). In what state is the database left, what do the two services do in that state, and what happens on the next start?

**Q23 (WHERE)** — A user reports that a board shows an eagle with outdated data (or does not show an eagle it should). Where do I look, and what do I run, to find out which part of the chain is at fault? How do I repair the data once I know?

**Q24 (WHERE)** — The sync queue keeps growing. Where do I see that, how do I find out why the rows are there and why they are not going away, and does any health check turn red because of it?

**Q25 (WHERE)** — The readiness check of the read service is failing. What exactly does that check look at, where do I find the reason, and what are the likely causes? Is it the same thing as the health check of the service that owns the schema?
