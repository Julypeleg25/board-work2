// The writer of the performance suite: an HTTP server that changes source rows on request, so a k6 scenario can
// time how long a change takes to reach a client.
//
// IT WRITES TO THE SOURCE TABLES. It refuses to start unless the database carries the comment named in
// PERFORMANCE_DATABASE_MARKER, so it cannot be pointed at a database that was not prepared for it.
//
//   PERFORMANCE_PRIMARY_URL=postgres://... node performance/writer/source-writer.mjs [--port 9500]
//
//   GET  /dataset                         -> row counts, for the result record
//   POST /touch?eagleId=E7                -> one UPDATE of one eagle; answers after the commit
//   POST /bulk?owlId=OWL1&eagles=5000     -> ONE UPDATE statement of that many eagles of one owl
//   POST /churn?perSecond=20&eagles=20000 -> keeps changing single eagles among the first N, until stopped
//   POST /churn/stop
//   GET  /churn                           -> { running, written, failed }
//
// Every write flips "huntStatus" between two values, so a board grouped by HUNT_STATUS changes its result.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../packages/service/package.json', import.meta.url));
const { Pool } = require('pg');

const HUNT_STATUSES = ['NOT', 'FULL'];
const portArgumentIndex = process.argv.indexOf('--port');
const port = Number(portArgumentIndex < 0 ? 9500 : process.argv[portArgumentIndex + 1]);
const primaryUrl = process.env.PERFORMANCE_PRIMARY_URL;
const expectedMarker = process.env.PERFORMANCE_DATABASE_MARKER ?? 'herd-disposable-test';

if (!primaryUrl) throw new Error('Set PERFORMANCE_PRIMARY_URL to the primary of the performance database');

const pool = new Pool({ connectionString: primaryUrl, max: 8, application_name: 'herd-performance-writer' });

const { rows: markerRows } = await pool.query(
  `SELECT shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname = current_database()`,
);
if (markerRows[0]?.marker !== expectedMarker) {
  await pool.end();
  throw new Error(
    `Refusing to write: the database comment is not "${expectedMarker}". Mark a database that may be written ` +
      `to with COMMENT ON DATABASE, and never mark one that holds real data.`,
  );
}

const FLIP_HUNT_STATUS = `CASE WHEN "huntStatus" = '${HUNT_STATUSES[0]}' THEN '${HUNT_STATUSES[1]}' ELSE '${HUNT_STATUSES[0]}' END`;

const touchEagle = async (eagleId) => {
  const startedAt = Date.now();
  const { rowCount } = await pool.query(
    `UPDATE herd.eagle SET "huntStatus" = ${FLIP_HUNT_STATUS}, "updatedAt" = now() WHERE id = $1`,
    [eagleId],
  );

  return { eagleId, changedRows: rowCount, statementMs: Date.now() - startedAt, committedAt: Date.now() };
};

const changeEaglesOfOwl = async (owlId, eagleCount) => {
  const startedAt = Date.now();
  const { rowCount } = await pool.query(
    `UPDATE herd.eagle SET "huntStatus" = ${FLIP_HUNT_STATUS}, "updatedAt" = now()
      WHERE id IN (SELECT source_row.id FROM herd.eagle source_row
                     JOIN herd.fox fox_row ON fox_row."denId" = source_row."foxId"
                    WHERE fox_row."owlId" = $1 ORDER BY source_row.id LIMIT $2)`,
    [owlId, eagleCount],
  );

  return { owlId, changedRows: rowCount, statementMs: Date.now() - startedAt, committedAt: Date.now() };
};

const churn = { timer: undefined, written: 0, failed: 0, nextEagleNumber: 1 };

const startChurn = (writesPerSecond, eagleCount) => {
  stopChurn();
  churn.written = 0;
  churn.failed = 0;
  churn.timer = setInterval(() => {
    const eagleId = 'E' + churn.nextEagleNumber;
    churn.nextEagleNumber = (churn.nextEagleNumber % eagleCount) + 1;
    touchEagle(eagleId).then(
      () => churn.written++,
      () => churn.failed++,
    );
  }, 1000 / writesPerSecond);
};

const stopChurn = () => {
  clearInterval(churn.timer);
  churn.timer = undefined;
};

const readDataset = async () => {
  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM herd.eagle)::int AS eagles,
            (SELECT count(*) FROM board.eagle_row)::int AS "flatRows",
            (SELECT count(*) FROM herd.wolf)::int AS wolves,
            (SELECT count(*) FROM board.eagle_sync_queue)::int AS "queuedRows",
            board.inline_limit() AS "inlineLimit",
            current_setting('server_version') AS "serverVersion"`,
  );

  return rows[0];
};

const positiveInteger = (text, name) => {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1) throw new RangeError(`${name} must be a whole number above 0`);

  return value;
};

const routes = {
  'GET /dataset': () => readDataset(),
  'GET /churn': () => ({ running: churn.timer !== undefined, written: churn.written, failed: churn.failed }),
  'POST /touch': (query) => {
    const eagleId = query.get('eagleId');
    if (!eagleId) throw new RangeError('eagleId is required');

    return touchEagle(eagleId);
  },
  'POST /bulk': (query) => {
    const owlId = query.get('owlId');
    if (!owlId) throw new RangeError('owlId is required');

    return changeEaglesOfOwl(owlId, positiveInteger(query.get('eagles'), 'eagles'));
  },
  'POST /churn': (query) => {
    const writesPerSecond = positiveInteger(query.get('perSecond'), 'perSecond');
    const eagleCount = positiveInteger(query.get('eagles'), 'eagles');
    startChurn(writesPerSecond, eagleCount);

    return { running: true, writesPerSecond, eagleCount };
  },
  'POST /churn/stop': () => {
    stopChurn();

    return { running: false, written: churn.written, failed: churn.failed };
  },
};

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const route = routes[`${request.method} ${url.pathname}`];
  const reply = (status, body) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };

  if (!route) return reply(404, { error: 'unknown route' });

  try {
    reply(200, await route(url.searchParams));
  } catch (error) {
    reply(error instanceof RangeError ? 400 : 500, { error: error.message });
  }
});

server.listen(port, () => console.log(`The performance writer listens on port ${port}`));

for (const signalName of ['SIGINT', 'SIGTERM']) {
  process.once(signalName, () => {
    stopChurn();
    server.close(() => pool.end());
  });
}
