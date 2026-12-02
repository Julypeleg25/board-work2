import { appendFile, writeFile } from 'node:fs/promises';
import { docker, inspect, json, pg } from './commands.mjs';

export const databaseSnapshotSql = `SELECT json_build_object(
  'observedAt', clock_timestamp(),
  'database', (SELECT row_to_json(d) FROM (SELECT xact_commit,xact_rollback,blks_read,blks_hit,temp_files,temp_bytes
    FROM pg_stat_database WHERE datname=current_database()) d),
  'wal', (SELECT row_to_json(w) FROM (SELECT wal_records,wal_fpi,wal_bytes FROM pg_stat_wal) w),
  'connections', (SELECT coalesce(json_agg(a),'[]') FROM (SELECT application_name,state,wait_event_type,count(*)
    FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() GROUP BY 1,2,3) a),
  'maxConnections', current_setting('max_connections')::int)`;

export const statementsSql = `SELECT coalesce(json_agg(s),'[]') FROM (SELECT queryid::text,calls,total_exec_time,
  mean_exec_time,rows,shared_blks_hit,shared_blks_read,temp_blks_written,wal_bytes,query
  FROM pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
  ORDER BY total_exec_time DESC LIMIT 30) s`;

export function memoryMiB(raw) {
  const match = /([\d.]+)\s*(GiB|MiB|KiB|B)/.exec(raw);
  if (!match) throw new Error(`Unrecognized docker memory format: ${raw}`);
  return Number(match[1]) * { GiB: 1024, MiB: 1, KiB: 1 / 1024, B: 1 / 1048576 }[match[2]];
}

export function metricsUrl(pod) {
  const published = pod.ports?.['3000/tcp']?.find((port) => port.HostIp === '127.0.0.1');
  if (!published)
    throw new Error(`No loopback metrics port for ${pod.name}; apply the campaign resource overlay`);
  return `http://127.0.0.1:${published.HostPort}/metrics`;
}

/** One awaited sample at a time. Scrapes use host ports rather than spawning extra Node processes in 200m pods. */
export function sampler({
  out,
  pods,
  pgContainer,
  replicatorUrl,
  onUnavailable,
  tolerateUnavailable = false,
}) {
  let stopping = false;
  let timer;
  let wake;
  let latestPods;
  let firstWriter;
  let firstSample;
  const started = new Promise((resolve) => {
    firstSample = resolve;
  });
  const errors = [];
  let unavailableSince;
  const ready = (async () => {
    await writeFile(`${out}.stats.csv`, 'ts,container,cpu_pct,mem_mib\n');
    await writeFile(`${out}.pg.csv`, 'ts,active,idle,idle_in_tx,total,waiting\n');
    while (!stopping) {
      const at = new Date().toISOString();
      try {
        latestPods = await inspect(pods);
        const running = latestPods
          .filter((pod) => pod.state.Running)
          .map((pod) => pod.name.replace(/^\//, ''));
        const stats = await docker('stats', '--no-stream', '--format', '{{json .}}', ...running, pgContainer);
        for (const line of stats.split(/\r?\n/)) {
          const row = JSON.parse(line);
          await appendFile(`${out}.docker-stats.ndjson`, JSON.stringify({ at, ...row }) + '\n');
          await appendFile(
            `${out}.stats.csv`,
            `${at},${row.Name},${parseFloat(row.CPUPerc)},${memoryMiB(row.MemUsage)}\n`,
          );
        }
        const database = JSON.parse(await pg(pgContainer, databaseSnapshotSql));
        const counts = { active: 0, idle: 0, idleInTx: 0, total: 0, waiting: 0 };
        for (const row of database.connections) {
          counts.total += Number(row.count);
          if (row.state === 'active') counts.active += Number(row.count);
          if (row.state === 'idle') counts.idle += Number(row.count);
          if (row.state?.startsWith('idle in transaction')) counts.idleInTx += Number(row.count);
          if (row.wait_event_type === 'Lock') counts.waiting += Number(row.count);
        }
        await appendFile(
          `${out}.pg.csv`,
          `${at},${counts.active},${counts.idle},${counts.idleInTx},${counts.total},${counts.waiting}\n`,
        );
        await appendFile(`${out}.pg.ndjson`, JSON.stringify({ at, ...database }) + '\n');
        const writerStatus = await json(`${replicatorUrl}/status`);
        firstWriter ??= writerStatus;
        await appendFile(`${out}.replicator.ndjson`, JSON.stringify({ at, ...writerStatus }) + '\n');
        const writerMetrics = await fetch(`${replicatorUrl}/metrics`, { signal: AbortSignal.timeout(5000) });
        if (!writerMetrics.ok) throw new Error('Replicator metrics unavailable');
        await appendFile(
          `${out}.replicator-metrics.ndjson`,
          JSON.stringify({ at, metrics: await writerMetrics.text() }) + '\n',
        );
        for (const pod of latestPods) {
          if (!pod.state.Running) continue;
          const name = pod.name.replace(/^\//, '');
          try {
            const response = await fetch(metricsUrl(pod), { signal: AbortSignal.timeout(5000) });
            if (response.ok) {
              const metrics = await response.text();
              await appendFile(
                `${out}.${name}.metrics.ndjson`,
                JSON.stringify({ at: new Date().toISOString(), metrics }) + '\n',
              );
              await writeFile(`${out}.${name}.metrics.txt`, metrics);
            } else if (response.status !== 404) throw new Error(`Pod metrics HTTP ${response.status}`);
          } catch (error) {
            // An overloaded pod is a measured failure, not evidence that the entire Docker VM died.
            errors.push({ at, pod: name, error: error.message });
            await appendFile(`${out}.sampling-errors.ndjson`, JSON.stringify(errors.at(-1)) + '\n');
          }
        }
        await appendFile(`${out}.pod-state.ndjson`, JSON.stringify({ at, pods: latestPods }) + '\n');
        firstSample();
        unavailableSince = undefined;
      } catch (error) {
        errors.push({ at, error: error.message });
        await appendFile(`${out}.sampling-errors.ndjson`, JSON.stringify(errors.at(-1)) + '\n');
        unavailableSince ??= Date.now();
        if (tolerateUnavailable && Date.now() - unavailableSince < 60_000 && !stopping) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          continue;
        }
        // A failed sampler must not leave an unobserved high-load process running after Docker/DB failure.
        onUnavailable(error);
        firstSample();
        break;
      }
      if (!stopping)
        await new Promise((resolve) => {
          wake = resolve;
          timer = setTimeout(resolve, 5000);
        });
    }
  })();
  ready.catch((error) => {
    onUnavailable(error);
    firstSample();
  });
  return {
    started,
    async stop() {
      stopping = true;
      clearTimeout(timer);
      wake?.();
      await ready;
      return { errors, latestPods, firstWriter };
    },
  };
}
