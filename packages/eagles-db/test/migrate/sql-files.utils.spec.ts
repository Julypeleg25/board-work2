import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readSqlFiles } from '../../src/migrate/sql-files.utils';

let directory: string;

const write = (path: string, text: string): void => writeFileSync(join(directory, path), text);

describe('readSqlFiles', () => {
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'herd-eagles-db-files-'));
    mkdirSync(join(directory, 'migrations'));
    write('bootstrap.sql', 'SELECT 0;');
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it('reads the migrations in name order and skips other files', () => {
    write('migrations/0002-b.sql', 'SELECT 2;');
    write('migrations/0001-a.sql', 'SELECT 1;');
    write('migrations/notes.md', 'not a migration');

    expect(readSqlFiles(directory)).toEqual({
      bootstrap: 'SELECT 0;',
      migrations: [
        { name: '0001-a.sql', sql: 'SELECT 1;' },
        { name: '0002-b.sql', sql: 'SELECT 2;' },
      ],
    });
  });

  it('refuses a directory with no migration', () => {
    expect(() => readSqlFiles(directory)).toThrow('No migration found');
  });
});
