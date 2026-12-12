import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { command, docker, inspect, json, runLogged, waitHealthy } from './commands.mjs';
import { parseMetrics } from './results.mjs';
import { metricsUrl } from './sampling.mjs';
import { setTimeout as delay } from 'node:timers/promises';

export const failureCases = ['pod-restart', 'pg-restart', 'writer-burst', 'fanout', 'slow-db'];

const MAX_HEALTHY_QUEUED_AGE_SECONDS = 300;

async function isServiceHealthy(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} at /metrics`);
  const metrics = new Map(parseMetrics(await response.text()).map((row) => [row.name, row.value]));
  return (
    metrics.get('eagles_bff_database_change_polling_available') === 1 &&
    metrics.get('eagles_bff_eagle_row_sync_failed_rows') === 0 &&
    metrics.get('eagles_bff_eagle_row_sync_oldest_non_failed_row_age_seconds') < MAX_HEALTHY_QUEUED_AGE_SECONDS
  );
}

export async function recoverUnderLoad({ name, out, pods, pgContainer, replicatorUrl, injector, signal }) {
  if (!failureCases.includes(name)) throw new Error('Unknown failure case');
  const report = { name, status: 'RUNNING', events: [] };
  const ready = `${out}.client-ready.json`;
  const action = `${out}.action-complete.json`;
  const clientReport = `${out}.real-client.json`;
  const serviceMetricsUrl = metricsUrl(pods[0]);
  const probe = runLogged(
    process.execPath,
    ['--import', 'tsx', join(dirname(fileURLToPath(import.meta.url)), '../tools/real-client-probe.mjs')],
    `${out}.real-client.log`,
    {
      env: {
        ...process.env,
        FAILURE_CASE: name,
        PROBE_WS_URL: process.env.WS_URL ?? 'ws://127.0.0.1:8090/graphql',
        INJECTOR: injector,
        PROBE_READY_FILE: ready,
        PROBE_ACTION_FILE: action,
        PROBE_REPORT_FILE: clientReport,
      },
    },
  );
  let childExited = false;
  probe.done.then(
    () => {
      childExited = true;
    },
    () => {
      childExited = true;
    },
  );
  try {
    await until(
      async () => {
        if (childExited) throw new Error('Real-client probe exited before readiness');
        try {
          return !!(await readFile(ready, 'utf8'));
        } catch {
          return false;
        }
      },
      120_000,
      signal,
    );
    await delay(Number(process.env.FAILURE_DELAY_S ?? 60) * 1000, undefined, { signal });
    report.events.push({ at: new Date().toISOString(), event: 'fault-start' });
    if (name === 'pod-restart') {
      const connected = JSON.parse(await readFile(ready, 'utf8'));
      const address = String(connected.upstream ?? '')
        .split(',')
        .at(-1)
        .trim()
        .replace(/:3000$/, '')
        .replace(/^\[|\]$/g, '');
      const target = pods.find((item) =>
        Object.values(item.networks ?? {}).some(
          (network) => network.IPAddress === address || network.GlobalIPv6Address === address,
        ),
      );
      if (!target) throw new Error('Cannot identify the connected backend from the WS X-Upstream header');
      const pod = target.name.replace(/^\//, '');
      const live = (await inspect([pod]))[0];
      if (
        !live.state.Running ||
        live.restarts !== target.restarts ||
        live.state.StartedAt !== target.state.StartedAt
      )
        throw new Error('Target pod was already unstable before the intended failure');
      await docker('kill', pod);
      await docker('start', pod);
      await waitHealthy([pod]);
      report.intentionalPodState = (await inspect([pod]))[0];
    } else if (name === 'pg-restart') {
      await command('docker', ['restart', pgContainer], { timeout: 120_000 });
      await waitHealthy([pgContainer]);
    } else if (name === 'writer-burst') {
      const original = await json(`${replicatorUrl}/status`);
      try {
        for (const [stream, rate] of Object.entries(original.rates))
          if (rate > 0)
            await json(`${replicatorUrl}/rate?stream=${encodeURIComponent(stream)}&value=${rate * 10}`, {
              method: 'POST',
            });
        await delay(30_000, undefined, { signal });
      } finally {
        for (const [stream, rate] of Object.entries(original.rates))
          await json(`${replicatorUrl}/rate?stream=${encodeURIComponent(stream)}&value=${rate}`, {
            method: 'POST',
          });
      }
    } else {
      let operationDone = false;
      let operationError;
      const operation = json(`${injector}/${name === 'fanout' ? 'fanout' : 'slow-db?seconds=5'}`, {
        method: 'POST',
        timeoutMs: 30_000,
      })
        .catch((error) => {
          operationError = error;
        })
        .finally(() => {
          operationDone = true;
        });
      let observedUnhealthy = false;
      await until(
        async () => {
          if (operationError) throw operationError;
          const isHealthy = await isServiceHealthy(serviceMetricsUrl);
          if (!isHealthy) observedUnhealthy = true;
          return operationDone && isHealthy && (name !== 'fanout' || observedUnhealthy);
        },
        90_000,
        signal,
      );
      report.operation = await operation;
      report.observedUnhealthy = observedUnhealthy;
      if (name === 'fanout' && !observedUnhealthy)
        throw new Error('No unhealthy-to-healthy repair transition measured');
    }
    report.events.push({ at: new Date().toISOString(), event: 'fault-ended' });
    await writeFile(action, JSON.stringify({ finishedAt: Date.now() }));
    const exit = await probe.done;
    report.client = JSON.parse(await readFile(clientReport, 'utf8'));
    if (exit.code !== 0 || report.client.status !== 'VERIFIED')
      throw new Error('Real client did not recover');
    report.status = 'VERIFIED';
  } catch (error) {
    report.status = 'FAILED';
    report.error = error.message;
  } finally {
    probe.child.kill();
    await writeFile(`${out}.failure.json`, JSON.stringify(report, null, 2));
  }
  return report;
}

async function until(check, ms, signal) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (signal?.aborted) throw new Error('Load stopped before failure-case completion');
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Failure-case observation deadline exceeded');
}
