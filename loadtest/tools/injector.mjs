// Change injector for the refresh-latency probe. Writes exactly like the lab replicator: one transaction that changes
// a probe eagle's huntStatus (and updatedAt), appends its herd.eagle_monitor row and bumps herd.eagle_sync.dataversion
// from the shared sequence.
// The k6 probe times from the moment this HTTP call returns (the commit) to the update reaching its client.
//
//   node loadtest/tools/injector.mjs [--port 9500]
//   GET  /probe        → { eagleId, huntStatus }   the probe eagle (chosen once: has a moose, deterministic)
//   POST /touch        → { eagleId, huntStatus, committedAt }
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../packages/service/package.json', import.meta.url));
const knex = require('knex');

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (pairs, arg, i, all) => (arg.startsWith('--') ? [...pairs, [arg.slice(2), all[i + 1]]] : pairs),
      [],
    ),
);
const port = Number(args.port ?? 9500);
const db = knex({
  client: 'pg',
  connection: {
    connectionString: process.env.HERD_PG_PRIMARY_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres',
    application_name: 'herd-loadtest-injector',
  },
  pool: { min: 1, max: 2 },
});

const marker = (await db.raw(`SELECT shobj_description(oid, 'pg_database') AS marker
  FROM pg_database WHERE datname=current_database()`)).rows[0]?.marker;
if (marker !== 'herd-disposable-test') throw new Error('Injector requires the marked disposable Herd database');

const STATES = ['NOT', 'ACTIVE'];
const probe = (
  await db.raw(`SELECT e.id, e."huntStatus" FROM herd.eagle e
    JOIN board.eagle_row r ON r.eagle_id=e.id
    JOIN herd.moose m ON m.id=e."mooseId" ORDER BY e.id LIMIT 1`)
).rows[0];

async function touch(value) {
  return db.transaction(async (trx) => {
    const current = (await trx.raw(`SELECT "huntStatus" FROM herd.eagle WHERE id = ? FOR UPDATE`, [probe.id]))
      .rows[0];
    const next = current.huntStatus === STATES[0] ? STATES[1] : STATES[0];
    await trx.raw(`UPDATE herd.eagle SET "huntStatus" = ?, clan = ?, "updatedAt" = now() WHERE id = ?`, [
      next,
      value,
      probe.id,
    ]);
    await trx.raw(`INSERT INTO herd.eagle_monitor ("rowId", op) VALUES (?, 'U')`, [probe.id]);
    await trx.raw(
      `UPDATE herd.eagle_sync SET dataversion = nextval('herd.dataversion_a'), "updatedAt" = now()`,
    );
    return next;
  });
}

const server = createServer(async (request, response) => {
  const reply = (status, body) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  try {
    const url = new URL(request.url, 'http://localhost');
    if (request.method === 'GET' && url.pathname === '/probe') {
      const row = (await db.raw(`SELECT "huntStatus" FROM herd.eagle WHERE id = ?`, [probe.id])).rows[0];
      return reply(200, { eagleId: probe.id, huntStatus: row.huntStatus });
    }
    if (request.method === 'POST' && url.pathname === '/touch') {
      const value = url.searchParams.get('value') ?? `probe-${Date.now()}`;
      if (!/^probe-[A-Za-z0-9-]{1,100}$/.test(value)) return reply(400, { error: 'invalid probe value' });
      const huntStatus = await touch(value);
      return reply(200, { eagleId: probe.id, huntStatus, probeValue: value, committedAt: Date.now() });
    }
    if (request.method === 'POST' && url.pathname === '/fanout') {
      const inlineLimit = Number((await db.raw('SELECT board.inline_limit() AS n')).rows[0].n);
      const requested = Math.max(400, inlineLimit + 1);
      if (requested > 10_000)
        return reply(400, { error: 'Configured inline limit exceeds the bounded fanout probe', inlineLimit });
      const lease = await db.transaction();
      let changed;
      try {
        // Give health observers a deterministic window, rather than racing a worker's next tick.
        await lease.raw('SELECT pg_advisory_xact_lock(?)', [0x6865726472]);
        changed = await db.transaction(async (trx) => {
          const result = await trx.raw(
            `UPDATE herd.eagle SET clan=?, "updatedAt"=now()
            WHERE id IN (SELECT id FROM herd.eagle ORDER BY id LIMIT ?) RETURNING id`,
            [`probe-fanout-${Date.now()}`, requested],
          );
          await trx.raw(`INSERT INTO herd.eagle_monitor ("rowId", op) SELECT unnest(?::varchar[]), 'U'`, [
            result.rows.map((row) => row.id),
          ]);
          await trx.raw(
            `UPDATE herd.eagle_sync SET dataversion=nextval('herd.dataversion_a'), "updatedAt"=now()`,
          );
          return result.rows.length;
        });
        await lease.raw('SELECT pg_sleep(3)');
      } finally {
        await lease.rollback();
      }
      return reply(200, { changed, inlineLimit, requested });
    }
    if (request.method === 'POST' && url.pathname === '/slow-db') {
      const seconds = Number(url.searchParams.get('seconds') ?? 5);
      if (!Number.isFinite(seconds) || seconds < 1 || seconds > 10)
        return reply(400, { error: 'seconds must be 1..10' });
      await db.transaction(async (trx) => {
        await trx.raw('LOCK TABLE board.eagle_row IN ACCESS EXCLUSIVE MODE');
        await trx.raw('SELECT pg_sleep(?)', [seconds]);
      });
      return reply(200, { seconds });
    }
    reply(404, { error: 'not found' });
  } catch (error) {
    reply(500, { error: String(error?.message ?? error) });
  }
});
server.listen(port, args.host ?? '127.0.0.1', () =>
  console.log(`injector on :${port}, probe eagle ${probe.id}`),
);
const stop = () => server.close(() => db.destroy().then(() => process.exit(0)));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
