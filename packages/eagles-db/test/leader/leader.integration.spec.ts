import type { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Stop } from '../../src/common/stop.types';
import { LEADER_APPLICATION_NAME } from '../../src/leader/leader.constants';
import { runAsLeader } from '../../src/leader/leader';
import { connectTestClient, TEST_DATABASE_URL, waitUntil } from '../fixtures/database-fixture';

interface Contender {
  isWorking: boolean;
  startCount: number;
  stop: Stop;
}

let client: Client;
let contenders: Contender[];

const startContender = (): Contender => {
  const contender: Contender = { isWorking: false, startCount: 0, stop: async () => undefined };

  contender.stop = runAsLeader({
    primaryUrl: TEST_DATABASE_URL,
    checkIntervalMs: 30,
    log: vi.fn(),
    startWork: () => {
      contender.isWorking = true;
      contender.startCount++;

      return async () => {
        contender.isWorking = false;
      };
    },
  });
  contenders.push(contender);

  return contender;
};

const countWorking = (): number => contenders.filter((contender) => contender.isWorking).length;

describe('runAsLeader', () => {
  beforeAll(async () => {
    client = await connectTestClient();
  });

  afterAll(async () => {
    await client.end();
  });

  afterEach(async () => {
    await Promise.all(contenders.map((contender) => contender.stop()));
  });

  it('lets one of two instances work, and the other one when the first stops', async () => {
    contenders = [];

    const first = startContender();

    await waitUntil(async () => first.isWorking);

    const second = startContender();

    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(second.isWorking).toBe(false);

    await first.stop();

    expect(first.isWorking).toBe(false);

    await waitUntil(async () => second.isWorking);

    expect(countWorking()).toBe(1);
  });

  it('stops the work when the leader loses its connection, and one instance takes over', async () => {
    contenders = [];

    const first = startContender();

    await waitUntil(async () => first.isWorking);

    const second = startContender();

    await client.query(
      `SELECT pg_terminate_backend(activity.pid) FROM pg_stat_activity activity
        JOIN pg_locks held_lock ON held_lock.pid = activity.pid AND held_lock.locktype = 'advisory' AND held_lock.granted
       WHERE activity.application_name = $1`,
      [LEADER_APPLICATION_NAME],
    );

    await waitUntil(async () => first.startCount + second.startCount === 2);
    await waitUntil(async () => countWorking() === 1);

    expect(countWorking()).toBe(1);
  });

  it('releases the lock when it is stopped, so it is free for the next instance', async () => {
    contenders = [];

    const first = startContender();

    await waitUntil(async () => first.isWorking);
    await first.stop();

    const held = await client.query(
      `SELECT 1 FROM pg_locks held_lock JOIN pg_stat_activity activity ON activity.pid = held_lock.pid
        WHERE held_lock.locktype = 'advisory' AND activity.application_name = $1`,
      [LEADER_APPLICATION_NAME],
    );

    expect(held.rows).toEqual([]);
  });
});
