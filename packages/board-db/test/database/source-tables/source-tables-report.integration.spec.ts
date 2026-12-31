import { loadMigrationsConfig } from '@herd/sql-migrations';
import type { Knex } from 'knex';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { metricsRegistry } from '../../../src/common/metrics/metrics.registry';
import { BoardMigrations } from '../../../src/database/migrations/board-migrations';
import { BOARD_MIGRATIONS_LOCATION } from '../../../src/database/migrations/board-migrations.constants';
import { SourceTablesReport } from '../../../src/database/source-tables/source-tables-report';
import { TEST_BOARD_DB_CONFIG } from '../../fixtures/board-db-config';
import { createTestPool, loadSeededSource } from '../../fixtures/source-database';

let pool: Knex;
let sourceTablesReport: SourceTablesReport;

const fetchMetric = async (name: string): Promise<unknown> =>
  (await metricsRegistry.getSingleMetric(name)?.get())?.values;

describe('SourceTablesReport', () => {
  beforeAll(() => {
    pool = createTestPool();
  });

  afterAll(() => pool.destroy());

  beforeEach(async () => {
    await loadSeededSource(pool);
    await new BoardMigrations(
      [{ reality: 'opr', pool }],
      loadMigrationsConfig(BOARD_MIGRATIONS_LOCATION),
      TEST_BOARD_DB_CONFIG,
    ).onModuleInit();
    metricsRegistry.resetMetrics();
    sourceTablesReport = new SourceTablesReport([{ reality: 'opr', pool }]);
  });

  afterEach(() => sourceTablesReport.onApplicationShutdown());

  it('reports no missing trigger and no missing index on an installed board', async () => {
    sourceTablesReport.onApplicationBootstrap();

    await vi.waitFor(async () =>
      expect(await fetchMetric('board_db_missing_source_triggers')).toEqual([
        { value: 0, labels: { reality: 'opr' } },
      ]),
    );
    expect(await fetchMetric('board_db_missing_source_indexes')).toEqual([
      { value: 0, labels: { reality: 'opr' } },
    ]);
  });

  it('reports the triggers that went with a dropped trigger and the lookups whose index is gone', async () => {
    await pool.raw('DROP TRIGGER board_after_update ON herd.fox');
    await pool.raw('DROP TRIGGER board_after_delete ON herd.fox');
    await pool.raw(
      `DO $$ DECLARE fox_index regclass; BEGIN
         FOR fox_index IN SELECT indexrelid::regclass FROM pg_index
                           WHERE indrelid = 'herd.fox'::regclass AND NOT indisprimary LOOP
           EXECUTE format('DROP INDEX %s', fox_index);
         END LOOP;
       END $$`,
    );

    sourceTablesReport.onApplicationBootstrap();

    await vi.waitFor(async () =>
      expect(await fetchMetric('board_db_missing_source_triggers')).toEqual([
        { value: 2, labels: { reality: 'opr' } },
      ]),
    );
    expect(await fetchMetric('board_db_missing_source_indexes')).toEqual([
      { value: 3, labels: { reality: 'opr' } },
    ]);
  });

  it('reports a trigger that is on its table but does not fire always', async () => {
    await pool.raw('ALTER TABLE herd.fox DISABLE TRIGGER board_after_update');

    sourceTablesReport.onApplicationBootstrap();

    await vi.waitFor(async () =>
      expect(await fetchMetric('board_db_missing_source_triggers')).toEqual([
        { value: 1, labels: { reality: 'opr' } },
      ]),
    );
  });

  it('counts a failed run when the board is not installed', async () => {
    await pool.raw('DROP FUNCTION board.missing_source_triggers() CASCADE');

    sourceTablesReport.onApplicationBootstrap();

    await vi.waitFor(async () =>
      expect(await fetchMetric('board_db_job_failures_total')).toEqual([
        { value: 1, labels: { reality: 'opr', job: 'source tables report' } },
      ]),
    );
  });
});
