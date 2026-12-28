import { Client } from 'pg';
import { getErrorInfo } from '../common/error-info.utils';
import { pause } from '../common/pause.utils';
import type { Stop } from '../common/stop.types';
import {
  LEADER_APPLICATION_NAME,
  LEADER_CHECK_INTERVAL_MS,
  LEADER_LOCK_CLASS,
  LEADER_LOCK_OBJECT,
} from './leader.constants';
import type { LeaderLockRow, LeaderOptions } from './leader.types';

const TRY_LOCK_SQL = 'SELECT pg_try_advisory_lock($1, $2) AS is_leader';
const CONNECTION_CHECK_SQL = 'SELECT 1';

export const runAsLeader = ({
  primaryUrl,
  startWork,
  log,
  checkIntervalMs = LEADER_CHECK_INTERVAL_MS,
}: LeaderOptions): Stop => {
  const stopController = new AbortController();
  const { signal } = stopController;

  const leadWhileConnected = async (): Promise<void> => {
    const client = new Client({ connectionString: primaryUrl, application_name: LEADER_APPLICATION_NAME });

    client.on('error', () => undefined);

    try {
      await client.connect();

      const lock = await client.query<LeaderLockRow>(TRY_LOCK_SQL, [LEADER_LOCK_CLASS, LEADER_LOCK_OBJECT]);

      if (!lock.rows[0].is_leader) return;

      log('info', 'This instance became the leader');

      const stopWork = startWork();

      try {
        while (!signal.aborted) {
          await pause(checkIntervalMs, signal);
          await client.query(CONNECTION_CHECK_SQL);
        }
      } finally {
        await stopWork();
        log('info', 'This instance is no longer the leader');
      }
    } finally {
      await client.end().catch(() => undefined);
    }
  };

  const runUntilStopped = async (): Promise<void> => {
    while (!signal.aborted) {
      try {
        await leadWhileConnected();
      } catch (error) {
        log('warn', 'The leader connection failed', { error: getErrorInfo(error) });
      }

      await pause(checkIntervalMs, signal);
    }
  };

  const stopped = runUntilStopped();

  return async () => {
    stopController.abort();
    await stopped;
  };
};
