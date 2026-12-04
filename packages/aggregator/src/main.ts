// Herd board aggregators. Commands:
//   run                 poll the source monitors and keep board.eagle_row / board.change_log current
//   build               initial build of the flat table (aggregators stopped)
//   reconcile [--dry-run]  recompute every row and write (or only count) the stale ones
//   verify              compare the flat table with a full recompute; exit code 1 on any difference
import http from 'node:http';
import { Pool } from 'pg';
import { AGGREGATORS } from './aggregators';
import { build, sweep } from './build';
import { Runner } from './runner';
import { verify } from './verify';

const number = (name: string, fallback: number) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid ${name}`);
  return value;
};

const config = {
  url: process.env.HERD_PG_PRIMARY_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres',
  poolMax: number('AGGREGATOR_PG_POOL_MAX', 8),
  port: number('AGGREGATOR_PORT', 9600),
  entities: (process.env.AGGREGATORS ?? '').split(',').filter(Boolean),
  pollIntervalMs: number('AGGREGATOR_POLL_MS', 200),
  fullCheckIntervalMs: number('AGGREGATOR_FULL_CHECK_MS', 5000),
  monitorBatchSize: number('AGGREGATOR_MONITOR_BATCH', 2000),
  eagleChunkSize: number('AGGREGATOR_EAGLE_CHUNK', 500),
  gapGraceMs: number('AGGREGATOR_GAP_GRACE_MS', 1000),
  gapMaxWaitMs: number('AGGREGATOR_GAP_MAX_WAIT_MS', 120_000),
  buildWorkers: number('AGGREGATOR_BUILD_WORKERS', 4),
};

const log = (message: string, data?: unknown) =>
  console.log(`${new Date().toISOString()} [aggregator] ${message}${data === undefined ? '' : ' ' + JSON.stringify(data)}`);

async function main() {
  const command = process.argv[2] ?? 'run';
  const defs = config.entities.length
    ? AGGREGATORS.filter((def) => config.entities.includes(def.entity))
    : AGGREGATORS;
  if (!defs.length) throw new Error('AGGREGATORS names no known entity');
  const pool = new Pool({
    connectionString: config.url,
    max: config.poolMax,
    application_name: 'herd-board-aggregator',
    // Timestamps are hashed in their JSON form, which depends on the session time zone.
    options: '-c timezone=UTC',
  });
  pool.on('error', (error) => log('idle connection failed', { error: error.message }));

  if (command === 'build') {
    await build(pool, defs, config.eagleChunkSize, config.buildWorkers);
  } else if (command === 'reconcile') {
    const dryRun = process.argv.includes('--dry-run');
    const result = await sweep(pool, { chunkSize: config.eagleChunkSize, workers: config.buildWorkers, log: true, dryRun });
    console.log(JSON.stringify({ dryRun, ...result }));
  } else if (command === 'verify') {
    const result = await verify(pool);
    console.log(JSON.stringify(result, null, 2));
    if (result.missing || result.extra || result.different) process.exitCode = 1;
  } else if (command === 'run') {
    // One running instance per entity type: session locks held on a dedicated connection for the process lifetime.
    const lock = await pool.connect();
    for (const def of defs) {
      for (;;) {
        const { rows } = await lock.query<{ locked: boolean }>(
          `SELECT pg_try_advisory_lock(hashtext('board.aggregator:' || $1)) AS locked`,
          [def.entity],
        );
        if (rows[0].locked) break;
        log('another instance runs this aggregator; waiting', { entity: def.entity });
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
    const runner = new Runner(pool, defs, config);
    await runner.start();
    const server = http.createServer(async (request, response) => {
      const send = (code: number, body: unknown) => {
        response.writeHead(code, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body, null, 2));
      };
      try {
        if (request.url === '/status') return send(200, { aggregators: runner.status(), lag: await runner.lag() });
        if (request.url === '/idle') return send(200, { idle: await runner.isIdle() });
        if (request.url === '/metrics') {
          const lag = await runner.lag();
          const lines = Object.entries(runner.status()).flatMap(([entity, stats]) => [
            `aggregator_batches_total{entity="${entity}"} ${stats.batches}`,
            `aggregator_monitor_rows_total{entity="${entity}"} ${stats.monitorRows}`,
            `aggregator_eagles_examined_total{entity="${entity}"} ${stats.eaglesExamined}`,
            `aggregator_flat_rows_written_total{entity="${entity}"} ${stats.flatRowsWritten}`,
            `aggregator_change_log_rows_total{entity="${entity}"} ${stats.changeLogRows}`,
            `aggregator_errors_total{entity="${entity}"} ${stats.errors}`,
            `aggregator_busy_seconds_total{entity="${entity}"} ${stats.busyMs / 1000}`,
            `aggregator_monitor_lag_rows{entity="${entity}"} ${lag[entity] ?? 0}`,
          ]);
          response.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
          return response.end(lines.join('\n') + '\n');
        }
        return send(404, { error: 'not found' });
      } catch (error) {
        return send(500, { error: String((error as Error).message) });
      }
    });
    server.listen(config.port, () => log('listening', { port: config.port }));
    const shutdown = async () => {
      log('stopping');
      server.close();
      await runner.stop();
      lock.release();
      await pool.end();
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
    return;
  } else throw new Error('Expected run, build, reconcile or verify');
  await pool.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
