import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { QueryRows } from '../../src/database/sql.types';
import { createTestKnex, loadHerdFixture } from '../fixtures/herd-fixture';
import { COLUMN_CHANGES, NOTICE_CHANGES, ROW_CHANGES } from './source-changes';
import type {
  ExpectedEagleChanges,
  FlatRowColumn,
  FlatRowValues,
  LastSequence,
  LoggedEagleChange,
  Notice,
  SourceChange,
  TriggerSource,
} from './source-changes.types';

const COMPARED_COLUMN_PATTERN = /old_row\."?(\w+)"?\)? IS DISTINCT FROM/g;

const db = createTestKnex();

beforeAll(() => loadHerdFixture(db));

afterAll(() => db.destroy());

const readRows = async <TRow>(
  connection: Knex,
  statement: string,
  bindings: unknown[] = [],
): Promise<TRow[]> => (await connection.raw<QueryRows<TRow>>(statement, bindings as Knex.RawBinding[])).rows;

const runAndRollBack = async (
  { preparation, statement }: SourceChange,
  readResult: (transaction: Knex.Transaction, sequenceBefore: string) => Promise<void>,
): Promise<void> => {
  const transaction = await db.transaction();

  try {
    if (preparation) await transaction.raw(preparation);

    const [{ sequence }] = await readRows<LastSequence>(
      transaction,
      'SELECT coalesce(max(sequence), 0) AS sequence FROM board.change_log',
    );

    await transaction.raw(statement.text, [...statement.bindings] as Knex.RawBinding[]);
    await readResult(transaction, sequence);
  } finally {
    await transaction.rollback();
  }
};

const expectEagleChanges = async (
  change: SourceChange,
  { flatRows = {}, entityEagleIds = [] }: ExpectedEagleChanges,
): Promise<void> =>
  runAndRollBack(change, async (transaction, sequenceBefore) => {
    const loggedChanges = await readRows<LoggedEagleChange>(
      transaction,
      `SELECT eagle_id AS "eagleId", impact, changed_fields AS "changedFields"
         FROM board.change_log WHERE kind = 0 AND sequence > ? ORDER BY impact, eagle_id`,
      [sequenceBefore],
    );

    expect(
      loggedChanges.map(({ changedFields, ...loggedChange }) => ({
        ...loggedChange,
        changedFields: changedFields && [...changedFields].sort(),
      })),
    ).toEqual([
      ...entityEagleIds.map((eagleId) => ({ eagleId, impact: 2, changedFields: null })),
      ...Object.entries(flatRows).map(([eagleId, flatRow]) => ({
        eagleId,
        impact: 3,
        changedFields: Object.keys(flatRow).sort(),
      })),
    ]);

    for (const [eagleId, flatRow] of Object.entries(flatRows)) {
      const [writtenRow] = await readRows<FlatRowValues>(
        transaction,
        `SELECT *, public.ST_AsText(moose_location) AS moose_location FROM board.eagle_row WHERE eagle_id = ?`,
        [eagleId],
      );

      expect(writtenRow).toMatchObject(flatRow);
    }
  });

describe('board triggers on the source tables', () => {
  it.each(COLUMN_CHANGES)('$name', async (change) => {
    await expectEagleChanges(change, change);
  });

  it.each(ROW_CHANGES)('$name', async (change) => {
    await expectEagleChanges(change, change);
  });

  it.each(NOTICE_CHANGES)('$name, and readers of names, options and presets are told', async (change) => {
    await runAndRollBack(change, async (transaction, sequenceBefore) => {
      const notices = await readRows<Notice>(
        transaction,
        `SELECT kind, eagle_id AS "changedId", operation, keys, impact, source_table AS "sourceTable"
           FROM board.change_log WHERE kind IN (1, 2) AND sequence > ? ORDER BY impact`,
        [sequenceBefore],
      );

      expect(notices).toEqual(change.notices);
    });
  });

  it('writes a flat row for an inserted eagle and removes it with the eagle', async () => {
    const insertion = {
      name: 'insert',
      statement: {
        text: `INSERT INTO herd.eagle (id, "featherCode", "isGrazing", "isTimeCritical", pelt, "reducedEntity")
               VALUES ('106', 'new', false, false, '{}', '{}')`,
        bindings: [],
      },
    };

    await runAndRollBack(insertion, async (transaction) => {
      expect(await transaction('board.eagle_row').where({ eagle_id: '106' })).toHaveLength(1);

      await transaction('herd.eagle').where({ id: '106' }).delete();

      expect(await transaction('board.eagle_row').where({ eagle_id: '106' })).toEqual([]);
      expect(
        await transaction('board.change_log')
          .where({ eagle_id: '106' })
          .orderBy('sequence')
          .pluck('operation'),
      ).toEqual(['U', 'D']);
    });
  });

  it('has a change in this list for every column of the flat table', async () => {
    const flatRowColumns = await readRows<FlatRowColumn>(
      db,
      `SELECT column_name AS name FROM information_schema.columns
        WHERE table_schema = 'board' AND table_name = 'eagle_row' AND column_name NOT IN ('eagle_id', 'updated_at')`,
    );
    const changedColumns = COLUMN_CHANGES.flatMap(({ flatRows = {} }) =>
      Object.values(flatRows).flatMap((flatRow) => Object.keys(flatRow)),
    );

    expect([...new Set(changedColumns)].sort()).toEqual(flatRowColumns.map(({ name }) => name).sort());
  });

  it('has a change in this list for every column that a trigger function compares', async () => {
    const triggerSources = await readRows<TriggerSource>(
      db,
      `SELECT format('%I.%I', expected.source_schema, expected.source_table) AS table, function.prosrc AS source
         FROM board.expected_source_triggers() expected
         JOIN pg_proc function ON function.oid = to_regproc('board.' || expected.function_name)
        WHERE expected.name_prefix = 'board' AND expected.source_table <> 'preset'`,
    );
    const comparedColumns = triggerSources.flatMap(({ table, source }) =>
      [...source.matchAll(COMPARED_COLUMN_PATTERN)].map(([, column]) => `${table}: ${column}`),
    );
    const changedColumns = new Set(COLUMN_CHANGES.map(({ table, column }) => `${table}: ${column}`));

    expect(comparedColumns.length).toBeGreaterThan(0);
    expect([...new Set(comparedColumns)].filter((column) => !changedColumns.has(column))).toEqual([]);
  });
});
