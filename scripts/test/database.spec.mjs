import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  assertLocalDatabase,
  check,
  install,
  main,
  root,
  runFile,
  sequence,
  sql,
  verifyCatalog,
} from '../database.mjs';
import { migrations } from '../hasura-migrations.mjs';

const runner = (command, ...flags) =>
  spawnSync(process.execPath, ['scripts/database.mjs', command, ...flags], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  });

describe('disposable Herd installation and verification', { concurrency: false }, () => {
  it('installs the real sequence into an empty owned database, seeds and initializes explicitly', async () => {
    assertLocalDatabase();
    await main(['reset', '--reset-local']);
    install([...sequence.source, ...sequence.board]);
    assert.equal(sql('SELECT count(*) FROM board.eagle_row'), '0');
    await main(['seed']);
    await main(['build']);
    // The flat-row indexes exist only after the build, so the catalog matches from here on.
    check(true);
    assert.equal(sql('SELECT count(*) FROM herd.eagle'), '5');
    assert.equal(sql('SELECT count(*) FROM board.eagle_row'), '5');
    assert.equal(runner('check').status, 0);
  });

  it('fails for a missing trigger, an unexpected trigger and a mismatched definition', () => {
    for (const mutation of [
      'DROP TRIGGER board_after_update ON herd.otter',
      'CREATE TRIGGER board_unexpected AFTER UPDATE ON herd.otter FOR EACH STATEMENT EXECUTE FUNCTION board.on_otter_change()',
      'ALTER TABLE herd.otter DISABLE TRIGGER board_after_update',
      'DROP TRIGGER board_after_update ON herd.otter; CREATE TRIGGER board_after_update AFTER INSERT ON herd.otter REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION board.on_otter_change()',
    ]) {
      sql(mutation);
      try {
        assert.equal(runner('check', '--catalog-only').status, 1);
      } finally {
        sql('DROP TRIGGER IF EXISTS board_unexpected ON herd.otter');
        runFile('db/board/12-board-source-triggers.sql');
      }
    }
    check(true);
  });

  it('fails for a missing required index and for a deliberate column type mismatch', () => {
    sql('DROP INDEX board.eagle_row_fox');
    try {
      assert.equal(runner('check', '--catalog-only').status, 1);
    } finally {
      runFile('db/board/22-board-row-indexes.sql');
    }
    sql('ALTER TABLE herd.otter ALTER COLUMN name TYPE varchar(128)');
    try {
      assert.equal(runner('schema-check').status, 1);
    } finally {
      sql('ALTER TABLE herd.otter ALTER COLUMN name TYPE varchar(255)');
    }
    verifyCatalog();
  });

  it('rejects invalid required indexes and propagates failed DDL status', () => {
    sql('DROP INDEX board.eagle_row_fox');
    try {
      assert.throws(() =>
        sql(
          'CREATE INDEX CONCURRENTLY eagle_row_fox ON board.eagle_row ((1 / CASE WHEN fox_id IS NOT NULL THEN 0 ELSE 1 END))',
        ),
      );
      assert.equal(
        sql("SELECT indisvalid FROM pg_index WHERE indexrelid = 'board.eagle_row_fox'::regclass"),
        'f',
      );
      // A failed concurrent build under a required name must not satisfy the installation gate.
      assert.equal(runner('check').status, 1);
    } finally {
      sql('DROP INDEX IF EXISTS board.eagle_row_fox');
      runFile('db/board/22-board-row-indexes.sql');
    }
  });

  it('fails readiness for stale copied values and pending work without rebuilding during the gate', async () => {
    sql("UPDATE board.eagle_row SET remark='stale fixture' WHERE eagle_id='101'");
    assert.equal(runner('check').status, 1);
    assert.equal(sql("SELECT remark FROM board.eagle_row WHERE eagle_id='101'"), 'stale fixture');
    await main(['build']);
    // A joined value: only the fresh-sync comparison sees it, and the check must not repair it.
    sql("UPDATE board.eagle_row SET fox_name='stale fixture' WHERE eagle_id='101'");
    const staleJoined = runner('check');
    assert.equal(staleJoined.status, 1);
    assert.match(staleJoined.stdout, /"G6[^}]*"passed":true/);
    assert.match(staleJoined.stdout, /"G8[^}]*"passed":false,"detail":"1 rows differ"/);
    assert.equal(sql("SELECT fox_name FROM board.eagle_row WHERE eagle_id='101'"), 'stale fixture');
    assert.equal(sql('SELECT count(*) FROM board.change_log'), '0');
    await main(['build']);
    sql("INSERT INTO board.eagle_sync_queue(eagle_id, queue_reason, failed_attempts) VALUES ('101', 'sync_failed', 1)");
    assert.equal(runner('check').status, 1);
    sql('TRUNCATE board.eagle_sync_queue');
    sql("INSERT INTO board.eagle_sync_queue(eagle_id, queue_reason) VALUES ('101', 'sync_failed')");
    assert.equal(runner('check').status, 1);
    sql('TRUNCATE board.eagle_sync_queue');
    check();
  });

  it('preserves unrelated source objects and data on uninstall, then installs over populated sources', async () => {
    const before = runFile('db/checks/catalog-manifest.sql');
    sql(
      'CREATE TABLE herd.fixture_sentinel(id int PRIMARY KEY); INSERT INTO herd.fixture_sentinel VALUES (1)',
    );
    const sourceBefore = sql(
      "\\set schemas 'herd,zoo,upstream'\n" +
        readFileSync(new URL('../../db/checks/catalog-manifest.sql', import.meta.url), 'utf8'),
    );
    await main(['uninstall']);
    assert.equal(sql("SELECT to_regnamespace('board') IS NULL"), 't');
    assert.equal(sql('SELECT count(*) FROM herd.eagle'), '5');
    assert.equal(sql('SELECT count(*) FROM herd.fixture_sentinel'), '1');
    const sourceAfter = sql(
      "\\set schemas 'herd,zoo,upstream'\n" +
        readFileSync(new URL('../../db/checks/catalog-manifest.sql', import.meta.url), 'utf8'),
    );
    // The board owns one source index and its triggers; all other source definitions must survive.
    const withoutBoardObjects = (text) =>
      text
        .split('\n')
        .filter((line) => !line.startsWith('trigger ') && !line.includes('eagle_elephant_ids_gin'))
        .join('\n');
    assert.equal(withoutBoardObjects(sourceAfter), withoutBoardObjects(sourceBefore));
    sql('DROP TABLE herd.fixture_sentinel');
    install(sequence.board);
    assert.equal(sql('SELECT count(*) FROM board.eagle_row'), '0');
    await main(['build']);
    check();
    assert.equal(runFile('db/checks/catalog-manifest.sql'), before);
  });

  it('supports board DDL reinstallation without an automatic rebuild or source data loss', () => {
    const before = sql('SELECT count(*) FROM board.eagle_row');
    install(sequence.board);
    assert.equal(sql('SELECT count(*) FROM board.eagle_row'), before);
    check();
  });

  it('reuses an equivalent source-owned index without renaming it or dropping it on uninstall', async () => {
    await main(['uninstall']);
    sql('CREATE INDEX fixture_elephant_gin ON herd.eagle USING gin ("elephantIds")');
    try {
      install(sequence.board);
      await main(['build']);
      check();
      assert.equal(sql("SELECT to_regclass('herd.eagle_elephant_ids_gin') IS NULL"), 't');
      assert.equal(
        sql("SELECT obj_description('herd.fixture_elephant_gin'::regclass,'pg_class') IS NULL"),
        't',
      );
      await main(['uninstall']);
      assert.equal(sql("SELECT to_regclass('herd.fixture_elephant_gin') IS NOT NULL"), 't');
    } finally {
      sql('DROP INDEX herd.fixture_elephant_gin');
      install(sequence.board);
      await main(['build']);
    }
    check();
  });

  it('applies the Hasura migrations in transactions to the same catalog and rolls them back', async () => {
    assert.equal(
      spawnSync(process.execPath, ['scripts/hasura-migrations.mjs', '--check'], { cwd: root }).status,
      0,
    );
    // Hasura sends each file to the server inside one transaction: no psql commands, nothing transaction-hostile.
    const apply = (file) => {
      const text = readFileSync(root + file, 'utf8');
      assert.doesNotMatch(text, /^\s*\\/m);
      sql('BEGIN;\n' + text + '\nCOMMIT;');
    };
    const expected = runFile('db/checks/catalog-manifest.sql');
    await main(['uninstall']);
    const sourceOnly = runFile('db/checks/catalog-manifest.sql');
    for (const migration of migrations) apply(migration + 'up.sql');
    assert.equal(runFile('db/checks/catalog-manifest.sql'), expected);
    for (const migration of migrations) apply(migration + 'up.sql'); // Reapplying changes nothing.
    await main(['build']);
    check();
    for (const migration of [...migrations].reverse()) apply(migration + 'down.sql');
    assert.equal(sql('SELECT count(*) FROM herd.eagle'), '5');
    assert.equal(runFile('db/checks/catalog-manifest.sql'), sourceOnly);
    install(sequence.board);
    await main(['build']);
    check();
  });

  it('refuses a reset without explicit local opt-in and does not pass missing external evidence', () => {
    assert.equal(runner('reset').status, 1);
    assert.equal(runner('install', '--source-only').status, 1);
    assert.equal(runner('source-fidelity').status, 2);
  });
});
