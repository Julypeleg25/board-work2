import type { Knex } from 'knex';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../../src/migrate/migrate';
import {
  connectTestClient,
  createTestDatabase,
  installSeededSource,
  readMigration,
} from '../fixtures/database-fixture';

const BUILD_MIGRATION = '0005-board-initial-build.sql';
const MIGRATIONS_BEFORE_BUILD = [
  '0001-board-tables.sql',
  '0002-board-row-sync.sql',
  '0003-board-source-triggers.sql',
  '0004-board-maintenance.sql',
];
const LOCK_NOT_AVAILABLE_CODE = '55P03';

let client: Client;
let secondClient: Client;
let database: Knex;

const fetchValue = async <TValue>(sql: string): Promise<TValue> =>
  (await client.query<{ value: TValue }>(sql)).rows[0].value;

const installBoardWithoutBuild = async (): Promise<void> => {
  await client.query('CREATE SCHEMA board');

  for (const name of MIGRATIONS_BEFORE_BUILD) await client.query(readMigration(name));
};

describe('the initial build migration', () => {
  beforeAll(async () => {
    client = await connectTestClient();
    secondClient = await connectTestClient();
    database = createTestDatabase();
  });

  afterAll(async () => {
    await client.end();
    await secondClient.end();
    await database.destroy();
  });

  beforeEach(async () => {
    await installSeededSource(client);
  });

  it('fills a flat row for every eagle the source tables hold, equal to a fresh sync', async () => {
    await migrateDatabase(database);

    expect(await fetchValue('SELECT count(*)::int AS value FROM herd.eagle')).toBe(5);
    expect(await fetchValue('SELECT count(*)::int AS value FROM board.eagle_row')).toBe(5);
    expect((await client.query('CALL board.count_stale_rows(0)')).rows).toEqual([{ stale_rows: '0' }]);
    expect((await client.query('SELECT missing, extra FROM board.missing_and_leftover_rows()')).rows).toEqual(
      [{ missing: '0', extra: '0' }],
    );
  });

  it('leaves one change-log row that tells a polling service to fetch everything, and an empty queue', async () => {
    await migrateDatabase(database);

    expect((await client.query('SELECT kind, keys FROM board.change_log')).rows).toEqual([
      { kind: 2, keys: ['entities:*'] },
    ]);
    expect(await fetchValue('SELECT count(*)::int AS value FROM board.eagle_sync_queue')).toBe(0);
  });

  it('creates the indexes of the flat table after the build', async () => {
    await migrateDatabase(database);

    expect(
      await fetchValue(
        `SELECT count(*)::int AS value FROM pg_indexes
          WHERE schemaname = 'board' AND tablename = 'eagle_row' AND indexname <> 'eagle_row_pkey'`,
      ),
    ).toBe(10);
  });

  it('makes source writes wait until it ends, lets reads through and takes no lock for each eagle', async () => {
    await installBoardWithoutBuild();
    await client.query('BEGIN');

    try {
      await client.query(readMigration(BUILD_MIGRATION));
      await secondClient.query(`SET lock_timeout = '200ms'`);

      for (const write of [
        `UPDATE herd.eagle SET remark = 'during the build' WHERE id = '101'`,
        `UPDATE herd.otter SET name = name`,
        `UPDATE zoo.hornet_main SET id = id`,
      ]) {
        await expect(secondClient.query(write)).rejects.toMatchObject({ code: LOCK_NOT_AVAILABLE_CODE });
      }

      expect((await secondClient.query('SELECT count(*)::int AS value FROM herd.eagle')).rows[0].value).toBe(
        5,
      );
      expect(
        await fetchValue(
          `SELECT count(*)::int AS value FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()`,
        ),
      ).toBe(0);
      expect(await fetchValue('SELECT count(*)::int AS value FROM board.eagle_row')).toBe(5);
    } finally {
      await client.query('ROLLBACK');
      await secondClient.query('RESET lock_timeout');
    }

    expect(await fetchValue('SELECT count(*)::int AS value FROM board.eagle_row')).toBe(0);
  });

  it('fails as a whole when a source table is being written, and installs and builds on the next run', async () => {
    await secondClient.query('BEGIN');
    await secondClient.query(`UPDATE herd.otter SET name = name`);

    try {
      await expect(migrateDatabase(database)).rejects.toMatchObject({ code: LOCK_NOT_AVAILABLE_CODE });
    } finally {
      await secondClient.query('ROLLBACK');
    }

    expect(await fetchValue(`SELECT to_regclass('board.eagle_row') IS NULL AS value`)).toBe(true);
    expect(await fetchValue('SELECT count(*)::int AS value FROM board.schema_migration')).toBe(0);
    expect(
      await fetchValue(
        `SELECT count(*)::int AS value FROM pg_trigger WHERE tgname LIKE 'board\\_%' AND NOT tgisinternal`,
      ),
    ).toBe(0);

    await migrateDatabase(database);

    expect(await fetchValue('SELECT count(*)::int AS value FROM board.eagle_row')).toBe(5);
  });
});
