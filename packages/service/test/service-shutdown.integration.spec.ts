import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';
import { startInProcessService, subscribeToAllEaglesCount } from './helpers/in-process-service';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const db = createTestKnex();

beforeAll(() => loadHerdFixture(db));

afterAll(() => db.destroy());

describe('service shutdown', () => {
  it(
    'finishes while a client still has an open subscription',
    async () => {
      const { app, client } = await startInProcessService();
      const boardCounts = subscribeToAllEaglesCount(client);

      try {
        await expect(boardCounts.next()).resolves.toMatchObject({ done: false });

        await app.close();
      } finally {
        await client.dispose();
      }
    },
    SHUTDOWN_TIMEOUT_MS,
  );
});
