// What happens to an open board when ONE statement changes many eagles?
//
// One client watches the board of an owl. The writer changes BULK_EAGLES eagles of that owl in one UPDATE. Above
// the inline limit (200) the trigger only queues them, and the database service's drain syncs them 500 at a time.
//
//   bulk_statement_ms      the UPDATE itself                                        (stage B1)
//   bulk_first_update_ms   from its end until the first new result
//   bulk_settled_ms        from its end until the last new result
//   bulk_updates           how many results the client was sent for that one statement
//
// The run ends when no result arrived for QUIET_S seconds. It needs the database service to be running.
import http from 'k6/http';
import { Counter, Trend } from 'k6/metrics';
import { setInterval, setTimeout } from 'k6/timers';
import { owlBoardQuery } from '../lib/boards.js';
import { CORRECTNESS_THRESHOLDS, openSocket, subscribeToBoard } from '../lib/client.js';
import { settings } from '../lib/settings.js';

const bulkEagles = Number(__ENV.BULK_EAGLES || 5000);
const quietMs = Number(__ENV.QUIET_S || 15) * 1000;
const maxWaitMs = Number(__ENV.MAX_WAIT_S || 600) * 1000;
const bulkStatementMs = new Trend('bulk_statement_ms', true);
const bulkFirstUpdateMs = new Trend('bulk_first_update_ms', true);
const bulkSettledMs = new Trend('bulk_settled_ms', true);
const bulkUpdates = new Counter('bulk_updates');
const bulkWithoutUpdate = new Counter('bulk_without_update');

export const options = {
  scenarios: {
    client: {
      executor: 'per-vu-iterations',
      vus: 1,
      iterations: 1,
      maxDuration: maxWaitMs / 1000 + 120 + 's',
    },
  },
  thresholds: { ...CORRECTNESS_THRESHOLDS, bulk_without_update: ['count==0'] },
};

export default function () {
  openSocket((socket) => {
    let statementEndedAt;
    let lastUpdateAt;
    let updateCount = 0;

    subscribeToBoard(socket, 'bulk', owlBoardQuery(1), (isFirst) => {
      if (isFirst) {
        const requestedAt = Date.now();

        http
          .asyncRequest('POST', `${settings.writerUrl}/bulk?owlId=OWL1&eagles=${bulkEagles}`)
          .then((response) => {
            if (response.status !== 200)
              throw new Error('The writer refused the bulk change: ' + response.body);
            bulkStatementMs.add(response.json('statementMs'));
            statementEndedAt = requestedAt + response.json('statementMs');
          });

        return;
      }
      updateCount++;
      lastUpdateAt = Date.now();
      bulkUpdates.add(1);
      if (updateCount === 1 && statementEndedAt)
        bulkFirstUpdateMs.add(Math.max(lastUpdateAt - statementEndedAt, 0));
    });

    const startedAt = Date.now();
    const quietTimer = setInterval(() => {
      const isQuiet = lastUpdateAt !== undefined && Date.now() - lastUpdateAt >= quietMs;
      const isOverdue = Date.now() - startedAt >= maxWaitMs;

      if (!isQuiet && !isOverdue) return;
      if (updateCount === 0) bulkWithoutUpdate.add(1);
      else bulkSettledMs.add(Math.max(lastUpdateAt - statementEndedAt, 0));
      clearInterval(quietTimer);
      socket.close();
    }, 500);
  });
}
